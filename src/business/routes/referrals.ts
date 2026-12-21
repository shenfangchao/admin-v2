import type { FastifyInstance } from 'fastify'
import { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { serialize } from '../lib/serialize.js'
import { ensureInviteCode, rewardSettings } from '../services/rewards.js'

export default async function referralRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)

  app.get('/me', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const [inviteCode, settings, stats] = await Promise.all([
      ensureInviteCode(appId, userId, request.currentUser!.displayName),
      rewardSettings(appId),
      prisma.userReferral.aggregate({
        where: { appId, inviterId: userId, status: 'rewarded' },
        _count: { _all: true },
        _sum: { reward: true },
      }),
    ])
    return {
      data: serialize({
        inviteCode,
        inviteUrl: `${settings.inviteBaseUrl}/${inviteCode}`,
        reward: settings.referralReward,
        currency: settings.currency,
        successfulInvites: stats._count._all,
        totalReward: stats._sum.reward ?? new Prisma.Decimal(0),
      }),
      meta: {},
    }
  })
}
