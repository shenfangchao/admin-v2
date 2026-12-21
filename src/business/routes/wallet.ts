import type { FastifyInstance } from 'fastify'
import { grantApplePurchase } from '../services/apple-iap.js'
import { badRequest, notFound } from '../lib/errors.js'
import { pageMeta, pagination } from '../lib/http.js'
import { prisma } from '../lib/prisma.js'
import { serialize } from '../lib/serialize.js'
import { attachWalletTransactionTitles } from '../services/wallet-transactions.js'
import { dailyCheckInRewardForStreak, rewardSettings } from '../services/rewards.js'

export default async function walletRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)

  app.get('/', async (request) => {
    const wallets = await prisma.wallet.findMany({
      where: { appId: request.appContext.id, userId: request.currentUser!.id },
    })
    return { data: serialize(wallets), meta: {} }
  })

  app.get('/products', async (request) => ({
    data: serialize(
      await prisma.storeProduct.findMany({
        where: { appId: request.appContext.id, active: true, deletedAt: null },
        orderBy: { sortOrder: 'asc' },
      }),
    ),
    meta: {},
  }))

  app.get('/rewards/daily-check-in', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const now = new Date()
    const today = dailyRewardDate(now)
    const yesterday = addUtcDays(today, -1)
    const [settings, latestClaim] = await Promise.all([
      rewardSettings(appId),
      prisma.dailyRewardClaim.findFirst({
        where: { appId, userId, rewardDate: { gte: yesterday } },
        orderBy: { rewardDate: 'desc' },
      }),
    ])
    const claimedToday = latestClaim?.rewardDate.getTime() === today.getTime()
    const streak =
      latestClaim && (claimedToday || latestClaim.rewardDate.getTime() === yesterday.getTime())
        ? latestClaim.streak
        : 0
    const reward =
      claimedToday && latestClaim
        ? latestClaim.rewardAmount
        : dailyCheckInRewardForStreak(settings, streak + 1)
    return {
      data: serialize({
        claimedToday,
        streak,
        reward,
        rewards: settings.dailyCheckInRewards,
        currency: settings.currency,
        nextClaimAt: addUtcDays(today, 1),
      }),
      meta: {},
    }
  })

  app.post('/rewards/daily-check-in', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const today = dailyRewardDate(new Date())
    const yesterday = addUtcDays(today, -1)
    const settings = await rewardSettings(appId)
    let result
    try {
      result = await prisma.$transaction(async (tx) => {
        const existing = await tx.dailyRewardClaim.findUnique({
          where: { appId_userId_rewardDate: { appId, userId, rewardDate: today } },
        })
        if (existing) {
          const wallet = await tx.wallet.findUniqueOrThrow({
            where: { appId_userId_currency: { appId, userId, currency: existing.currency } },
          })
          return { claim: existing, wallet, idempotent: true }
        }
        const previous = await tx.dailyRewardClaim.findUnique({
          where: { appId_userId_rewardDate: { appId, userId, rewardDate: yesterday } },
        })
        const streak = nextDailyStreak(previous?.streak)
        const reward = dailyCheckInRewardForStreak(settings, streak)
        const claim = await tx.dailyRewardClaim.create({
          data: {
            appId,
            userId,
            rewardDate: today,
            rewardAmount: reward,
            currency: settings.currency,
            streak,
          },
        })
        const wallet = await tx.wallet.upsert({
          where: { appId_userId_currency: { appId, userId, currency: settings.currency } },
          create: { appId, userId, currency: settings.currency, balance: reward },
          update: { balance: { increment: reward } },
        })
        await tx.walletTransaction.create({
          data: {
            appId,
            userId,
            type: 'daily_check_in',
            amount: reward,
            balanceAfter: wallet.balance,
            currency: settings.currency,
            referenceType: 'daily_reward_claim',
            referenceId: claim.id,
            note: dailyCheckInNote(claim.streak),
            metadata: { rewardDate: today.toISOString().slice(0, 10), streak: claim.streak },
          },
        })
        return { claim, wallet, idempotent: false }
      })
    } catch (error) {
      if ((error as { code?: string }).code !== 'P2002') throw error
      const claim = await prisma.dailyRewardClaim.findUniqueOrThrow({
        where: { appId_userId_rewardDate: { appId, userId, rewardDate: today } },
      })
      const wallet = await prisma.wallet.findUniqueOrThrow({
        where: { appId_userId_currency: { appId, userId, currency: claim.currency } },
      })
      result = { claim, wallet, idempotent: true }
    }
    return {
      data: serialize({
        claimed: true,
        idempotent: result.idempotent,
        reward: result.claim.rewardAmount,
        currency: result.claim.currency,
        streak: result.claim.streak,
        balance: result.wallet.balance,
        nextClaimAt: addUtcDays(today, 1),
      }),
      meta: {},
    }
  })

  app.get<{ Querystring: Record<string, string | undefined> }>('/transactions', async (request) => {
    const { page, pageSize, skip } = pagination(request.query)
    const where = { appId: request.appContext.id, userId: request.currentUser!.id }
    const [items, total] = await prisma.$transaction([
      prisma.walletTransaction.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take: pageSize }),
      prisma.walletTransaction.count({ where }),
    ])
    return {
      data: serialize(await attachWalletTransactionTitles(request.appContext.id, items)),
      meta: pageMeta(page, pageSize, total),
    }
  })

  app.post<{ Body: { transactionId?: string; productId?: string; receiptData?: string; signedTransaction?: string } }>(
    '/apple/purchases',
    { bodyLimit: 750000, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const result = await grantApplePurchase(
        request.appContext.id,
        request.currentUser!.id,
        request.body || {},
      )
      return reply.code(result.idempotent ? 200 : 201).send({ data: serialize(result), meta: {} })
    },
  )

  app.post<{ Params: { contentId: string } }>('/unlock/:contentId', async (request) => {
    const content = await prisma.content.findFirst({
      where: {
        appId: request.appContext.id,
        id: request.params.contentId,
        deletedAt: null,
        status: 'published',
      },
    })
    if (!content || content.visibility !== 'public' || content.kind === 'geo_note') notFound('内容不存在')
    if (!content.isPaid || content.authorId === request.currentUser!.id)
      return { data: { unlocked: true, charged: false }, meta: {} }
    if (!content.price.isPositive() || content.currency !== 'COIN') badRequest('内容价格无效')
    const existing = await prisma.contentUnlock.findUnique({
      where: {
        appId_contentId_userId: {
          appId: request.appContext.id,
          contentId: content.id,
          userId: request.currentUser!.id,
        },
      },
    })
    if (existing) return { data: { unlocked: true, charged: false }, meta: {} }
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM User WHERE id=${request.currentUser!.id} AND appId=${request.appContext.id} FOR UPDATE`
      if (
        await tx.contentUnlock.findFirst({
          where: { appId: request.appContext.id, userId: request.currentUser!.id, contentId: content.id },
        })
      )
        return null
      const changed = await tx.wallet.updateMany({
        where: {
          appId: request.appContext.id,
          userId: request.currentUser!.id,
          currency: content.currency,
          balance: { gte: content.price },
        },
        data: { balance: { decrement: content.price } },
      })
      if (!changed.count) badRequest('余额不足')
      const wallet = await tx.wallet.findUniqueOrThrow({
        where: {
          appId_userId_currency: {
            appId: request.appContext.id,
            userId: request.currentUser!.id,
            currency: content.currency,
          },
        },
      })
      const unlock = await tx.contentUnlock.create({
        data: {
          appId: request.appContext.id,
          contentId: content.id,
          userId: request.currentUser!.id,
          amount: content.price,
        },
      })
      await tx.walletTransaction.create({
        data: {
          appId: request.appContext.id,
          userId: request.currentUser!.id,
          type: 'unlock',
          amount: content.price.negated(),
          balanceAfter: wallet.balance,
          currency: content.currency,
          referenceType: 'content',
          referenceId: content.id,
          metadata: {},
        },
      })
      return { wallet, unlock }
    })
    return { data: serialize({ ...result, unlocked: true, charged: !!result }), meta: {} }
  })
}

export function dailyRewardDate(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
}

export function dailyCheckInNote(streak: number): string {
  return `Daily Check-in, Day ${streak}`
}

export function addUtcDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * 86_400_000)
}

export function nextDailyStreak(previousStreak: number | undefined): number {
  return Math.max(0, previousStreak ?? 0) + 1
}
