import type { Prisma } from '@prisma/client'
import { sha256 } from '../lib/crypto.js'
import { AppError, badRequest } from '../lib/errors.js'

type Tx = Prisma.TransactionClient
export const listBusiness = 'create_place_list'
export const groupBusiness = 'create_group'
// 保留客户端功能标识，后台按业务类型合并管理。
export const feeItems = [
  { key: 'groupFee', type: groupBusiness, label: '创建群聊', name: '创建聊天群组' },
  { key: 'listFee', type: listBusiness, label: '创建地点清单', name: '创建地点清单' },
]
export const feeTypes = feeItems.map((item) => item.type)

export async function feeRule(tx: Tx, appId: string, businessType: string) {
  const item = feeItems.find((row) => row.type === businessType)
  if (!item) throw new AppError(404, 'NOT_FOUND', '业务未接入')
  const key = item.key
  const feature = await tx.appFeature.findFirst({ where: { appId, key, enabled: true } })
  const rule =
    feature && (await tx.businessFee.findUnique({ where: { appId_businessType: { appId, businessType } } }))
  if (rule && (feature?.config as { value?: string })?.value !== 'quota') rule.freeLimit = 0
  return (
    rule ?? {
      appId,
      businessType,
      enabled: false,
      name: item.name,
      description: '',
      price: 0,
      freeLimit: 0,
      period: 'lifetime',
      updatedAt: null,
    }
  )
}

// 免费周期按北京时间自然日或自然月重置，永久额度不随开关重置。
export function periodStart(period: string, now: Date) {
  if (period === 'lifetime') return undefined
  const offset = 8 * 3600000
  const local = new Date(now.getTime() + offset)
  const day = period === 'monthly' ? 1 : local.getUTCDate()
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), day) - offset)
}

export async function quoteFee(tx: Tx, rule: Awaited<ReturnType<typeof feeRule>>, userId: string, now: Date) {
  const { appId, businessType, enabled, price, freeLimit, period, name, description } = rule
  const start = periodStart(period, now)
  const used =
    enabled && freeLimit
      ? await tx.businessUsage.count({
          where: {
            appId,
            userId,
            businessType,
            outcome: 'free',
            createdAt: start ? { gte: start } : undefined,
          },
        })
      : 0
  const freeRemaining = enabled ? Math.max(0, freeLimit - used) : 0
  const actualPrice = enabled && !freeRemaining ? price : 0
  const wallet = await tx.wallet.findUnique({
    where: { appId_userId_currency: { appId, userId, currency: 'COIN' } },
  })
  return {
    businessType,
    enabled,
    price,
    name,
    description,
    freeLimit,
    freeRemaining,
    period,
    actualPrice,
    currency: 'COIN',
    balance: wallet?.balance.toString() ?? '0',
    canAfford: actualPrice === 0 || !!wallet?.balance.gte(actualPrice),
  }
}

type FeeRequest = {
  appId: string
  userId: string
  businessType: string
  requestId: unknown
  expectedPrice: unknown
  digest: string
  resultId: string
}

// 调用方先锁定用户。仅在同一事务内完成扣款和业务写入，失败时一起回滚。
export async function applyFee(tx: Tx, input: FeeRequest) {
  const { appId, userId, businessType, digest, resultId, expectedPrice } = input
  const rule = await feeRule(tx, appId, businessType)
  if (!rule.enabled && input.requestId === undefined) return { resultId, replay: false }
  if (typeof input.requestId !== 'string' || !input.requestId.trim() || input.requestId.length > 128) {
    badRequest('请提供 1 到 128 字的 requestId')
  }
  const requestId = input.requestId.trim()
  const successKey = sha256(JSON.stringify([appId, userId, businessType, requestId]))
  const previous = await tx.businessUsage.findUnique({ where: { successKey } })
  if (previous) {
    if (previous.digest !== digest || !previous.resultId)
      throw new AppError(409, 'REQUEST_REUSED', '请求编号已用于不同内容')
    return { resultId: previous.resultId, replay: true, charged: previous.price }
  }

  const now = new Date()
  const base = { appId, userId, businessType, requestId, digest, createdAt: now }
  const price = rule.enabled ? (await quoteFee(tx, rule, userId, now)).actualPrice : 0
  // 失败记录不占用唯一成功键，用户充值后可以用原编号重试。
  if ((rule.enabled || expectedPrice !== undefined) && expectedPrice !== price) {
    await tx.businessUsage.create({ data: { ...base, outcome: 'price_changed', price } })
    return { error: new AppError(409, 'PRICE_CHANGED', '请重新获取并确认本次价格') }
  }
  let transactionId: string | undefined
  if (price > 0) {
    const keys = { appId, userId, currency: 'COIN' }
    const changed = await tx.wallet.updateMany({
      where: { ...keys, balance: { gte: price } },
      data: { balance: { decrement: price } },
    })
    if (!changed.count) {
      await tx.businessUsage.create({ data: { ...base, outcome: 'insufficient', price } })
      return { error: new AppError(400, 'INSUFFICIENT_BALANCE', '余额不足') }
    }
    const wallet = await tx.wallet.findUniqueOrThrow({ where: { appId_userId_currency: keys } })
    const entry = await tx.walletTransaction.create({
      data: {
        ...keys,
        type: 'business_fee',
        amount: -price,
        balanceAfter: wallet.balance,
        referenceType: businessType,
        referenceId: resultId,
        note: rule.name,
        metadata: { requestId },
      },
    })
    transactionId = entry.id
  }
  let outcome = 'disabled'
  if (rule.enabled) outcome = price ? 'paid' : 'free'
  await tx.businessUsage.create({ data: { ...base, successKey, outcome, price, resultId, transactionId } })
  return { resultId, replay: false, charged: price }
}
