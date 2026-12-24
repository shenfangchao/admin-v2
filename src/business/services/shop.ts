import { shopTerms } from './shop-terms.js'
import { Prisma, type InventoryItem } from '@prisma/client'
import { virtualGoodPolicy } from './virtual-goods.js'
import { jsonObject } from '../lib/http.js'
import { prisma } from '../lib/prisma.js'
import { AppError, badRequest, insufficientBalance, notFound } from '../lib/errors.js'

export const avatarFrameType = 'avatar_frame'

export function inventoryIsValid(item: Pick<InventoryItem, 'expiresAt'>, now: Date): boolean {
  return item.expiresAt === null || item.expiresAt.getTime() > now.getTime()
}

// 用户行锁串行化同一用户的购买与佩戴，避免并发请求重复扣费或覆盖槽位。
export async function lockShopUser(tx: Prisma.TransactionClient, appId: string, userId: string) {
  const rows = await tx.$queryRaw<
    Array<{ id: string }>
  >`SELECT id FROM User WHERE id = ${userId} AND appId = ${appId} AND status = 'active' AND deleted_at IS NULL FOR UPDATE`
  if (!rows.length) notFound('用户不存在')
}

export async function purchaseProduct(
  appId: string,
  userId: string,
  productId: string,
  requestId: string,
  expectedPrice?: string,
  selectedDuration?: number,
  renew = false,
  termId?: string,
) {
  return prisma.$transaction(async (tx) => {
    await lockShopUser(tx, appId, userId)
    const existing = await tx.shopOrder.findUnique({
      where: { appId_userId_requestId: { appId, userId, requestId } },
    })
    if (existing) {
      if (termId !== undefined) {
        const ledger = await tx.walletTransaction.findFirst({
          where: { appId, userId, type: 'shop_purchase', referenceId: existing.id },
          select: { metadata: true },
        })
        const snapshot = ledger?.metadata as { termId?: string } | null
        if (termId !== (snapshot?.termId ?? 'legacy-' + existing.durationSeconds))
          throw new AppError(409, 'REQUEST_REUSED', '购买请求标识已用于其他规格')
      }
      if (existing.productId !== productId ||
          (selectedDuration !== undefined && selectedDuration !== existing.durationSeconds) ||
          (expectedPrice !== undefined && !existing.amount.equals(expectedPrice)))
        throw new AppError(409, 'REQUEST_REUSED', '购买请求标识已用于其他商品或规格')
      const item = await tx.inventoryItem.findUnique({
        where: { appId_userId_productId: { appId, userId, productId } },
      })
      if (!item) throw new AppError(409, 'PURCHASE_REVOKED', '该订单对应的背包物品已被删除，请刷新背包')
      const wallet = await tx.wallet.findUniqueOrThrow({
        where: { appId_userId_currency: { appId, userId, currency: existing.currency } },
      })
      return { order: existing, item, balance: wallet.balance, currency: wallet.currency, idempotent: true }
    }
    if (
      await tx.walletTransaction.findFirst({
        where: { appId, userId, type: 'shop_purchase', metadata: { path: '$.requestId', equals: requestId } },
      })
    )
      throw new AppError(409, 'REQUEST_ALREADY_PROCESSED', '该购买请求已处理，对应订单已被删除，请刷新背包')
    await tx.$queryRaw`SELECT id FROM catalog_products WHERE id = ${productId} AND app_id = ${appId} FOR UPDATE`
    const product = await tx.catalogProduct.findFirst({
      where: { id: productId, appId, active: true, deletedAt: null },
    })
    if (!product) notFound('商品不存在或已下架')
    const policy = virtualGoodPolicy(product.type, product.attributes)
    if (!policy.enabled) badRequest('此商品未启用背包购买，请使用对应业务入口')
    const { terms, renewable, autoEquip } = shopTerms(product.attributes)
    const matches = terms.filter(option => termId !== undefined
      ? option.termId === termId : option.durationSeconds === selectedDuration)
    const term = matches[0]
    if (matches.length > 1 || (termId !== undefined && !term) ||
        (term && selectedDuration !== undefined && term.durationSeconds !== selectedDuration))
      badRequest('请确认商品规格编号和时长')
    if (terms.length && (!term || expectedPrice === undefined)) badRequest('请选择有效规格并确认价格')
    if (!terms.length && selectedDuration !== undefined && selectedDuration !== product.durationSeconds)
      badRequest('商品规格无效')
    const price = term ? new Prisma.Decimal(term.price) : product.price
    const durationSeconds = term?.durationSeconds ?? product.durationSeconds
    if (expectedPrice !== undefined && !price.equals(expectedPrice))
      throw new AppError(409, 'PRICE_CHANGED', '商品价格已变化，请刷新后重试')
    if (price.isNegative() || (durationSeconds !== null && durationSeconds <= 0))
      badRequest('商品配置不正确')
    const owned = await tx.inventoryItem.findUnique({
      where: { appId_userId_productId: { appId, userId, productId } },
    })
    const now = new Date()
    const valid = owned && inventoryIsValid(owned, now)
    const canRenew = renewable && durationSeconds !== null && price.gt(0)
    if (renew && !canRenew) badRequest('该商品不支持续费')
    if (valid && (!renew || !owned.expiresAt))
      throw new AppError(409, 'ALREADY_OWNED', '该商品已拥有，请刷新背包')
    if (owned && !valid && product.type === avatarFrameType && !canRenew)
      throw new AppError(409, 'ALREADY_OWNED', '该商品暂不支持重复购买')
    if (renew && !owned) throw new AppError(409, 'NOT_OWNED', '尚未拥有该商品')
    const walletKey = { appId, userId, currency: product.currency }
    if (price.isZero()) {
      await tx.wallet.upsert({ where: { appId_userId_currency: walletKey }, create: walletKey, update: {} })
    } else {
      const changed = await tx.wallet.updateMany({
        where: { ...walletKey, balance: { gte: price } },
        data: { balance: { decrement: price } },
      })
      if (!changed.count) insufficientBalance()
    }
    const wallet = await tx.wallet.findUniqueOrThrow({ where: { appId_userId_currency: walletKey } })
    const start = valid && owned.expiresAt ? owned.expiresAt : now
    const order = await tx.shopOrder.create({
      data: {
        appId,
        userId,
        productId,
        requestId,
        productName: product.name,
        productType: product.type,
        imageUrl: product.imageUrl,
        amount: price,
        currency: product.currency,
        durationSeconds,
        createdAt: now,
      },
    })
    const itemData = {
      appId,
      userId,
      productId,
      orderId: order.id,
      type: product.type,
      attributes: jsonObject(product.attributes) as Prisma.InputJsonValue,
      name: product.name,
      imageUrl: product.imageUrl,
      acquiredAt: now,
      expiresAt:
        durationSeconds === null ? null : new Date(start.getTime() + durationSeconds * 1000),
    }
    if (owned && !valid)
      await tx.userEquipment.deleteMany({ where: { appId, userId, inventoryItemId: owned.id } })
    const item = await tx.inventoryItem.upsert({
      where: { appId_userId_productId: { appId, userId, productId } },
      create: itemData,
      update: itemData,
    })
    if (autoEquip && policy.slot) {
      const key = { appId, userId, slot: policy.slot }
      await tx.userEquipment.upsert({
        where: { appId_userId_slot: key },
        create: { ...key, inventoryItemId: item.id },
        update: { inventoryItemId: item.id },
      })
    }
    await tx.walletTransaction.create({
      data: {
        appId,
        userId,
        type: 'shop_purchase',
        amount: price.negated(),
        balanceAfter: wallet.balance,
        currency: product.currency,
        referenceType: 'shop_order',
        referenceId: order.id,
        note: product.name,
        metadata: { productId, inventoryItemId: item.id, requestId, renew, durationSeconds, termId: term?.termId ?? null },
      },
    })
    return { order, item, balance: wallet.balance, currency: wallet.currency, idempotent: false }
  })
}

export async function equipItem(appId: string, userId: string, slot: string, itemId: string | null) {
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(slot)) badRequest('使用槽位格式不正确')
  return prisma.$transaction(async (tx) => {
    await lockShopUser(tx, appId, userId)
    if (itemId === null) {
      await tx.userEquipment.deleteMany({ where: { appId, userId, slot } })
      return { equipped: false }
    }
    await tx.$queryRaw`SELECT id FROM inventory_items WHERE id = ${itemId} AND app_id = ${appId} FOR UPDATE`
    const item = await tx.inventoryItem.findFirst({ where: { id: itemId, appId, userId } })
    if (!item) notFound('背包中没有此商品')
    const policy = virtualGoodPolicy(item.type, item.attributes)
    if (!policy.enabled || policy.slot !== slot) badRequest('商品不能用于此槽位')
    if (!inventoryIsValid(item, new Date())) throw new AppError(409, 'ITEM_EXPIRED', '该商品已到期')
    await tx.userEquipment.upsert({
      where: { appId_userId_slot: { appId, userId, slot } },
      create: { appId, userId, slot, inventoryItemId: item.id },
      update: { inventoryItemId: item.id },
    })
    return { equipped: true }
  })
}

type AvatarFrame = Pick<InventoryItem, 'productId' | 'imageUrl' | 'expiresAt'> & {
  inventoryItemId: string
  serverTime: Date
}

export async function equippedAvatarFrames(appId: string, userIds: string[]) {
  const frames = new Map<string, AvatarFrame>()
  if (!userIds.length) return frames
  const rows = await prisma.userEquipment.findMany({
    where: {
      appId,
      userId: { in: userIds },
      slot: avatarFrameType,
      inventoryItemIdRelation: { appId, type: avatarFrameType },
    },
    select: {
      userId: true,
      inventoryItemIdRelation: {
        select: { id: true, userId: true, productId: true, imageUrl: true, expiresAt: true },
      },
    },
  })
  const serverTime = new Date()
  for (const { userId, inventoryItemIdRelation: item } of rows) {
    if (item.userId !== userId || !inventoryIsValid(item, serverTime)) continue
    frames.set(userId, {
      inventoryItemId: item.id,
      productId: item.productId,
      imageUrl: item.imageUrl,
      expiresAt: item.expiresAt,
      serverTime,
    })
  }
  return frames
}

export async function equippedAvatarFrame(appId: string, userId: string) {
  const frames = await equippedAvatarFrames(appId, [userId])
  return frames.get(userId) ?? null
}
