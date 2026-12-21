import { blockedUserIds } from '../services/user-blocks.js'
import { OCEAN_KEY, oceanReward } from '../services/ocean-rewards.js'
import { DETECTIVE_KEY, detectiveReward } from '../services/detective-rewards.js'
import { minePoints, MINE_PARTY_KEY } from '../services/mine-party-points.js'
import type { FastifyInstance } from 'fastify'
import { gameLeaderboard, readGameScore, saveGameScore } from '../services/game-scores.js'
import { leaderboardDefinitions, requireLeaderboard } from '../services/leaderboard-definitions.js'
import { prisma } from '../lib/prisma.js'
import { pageMeta } from '../lib/http.js'

const keySchema = { type: 'string', pattern: '^[a-z][a-z0-9_-]{0,63}$' }
const scoreSchema = { type: 'integer', minimum: 0, maximum: 2147483647 }
const pageProperties = {
  page: { type: 'integer', minimum: 1, maximum: 1000000, default: 1 },
  pageSize: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
}

async function entries(
  appId: string,
  userId: string,
  scores: unknown,
  key: string,
  page: number,
  pageSize: number,
) {
  const definition = await requireLeaderboard(appId, key)
  const result = await gameLeaderboard(appId, key, page, pageSize, await blockedUserIds(appId, userId))
  const wallet =
    definition.source === 'wallet'
      ? await prisma.wallet.findUnique({
          where: { appId_userId_currency: { appId, userId, currency: definition.currency! } },
          select: { balance: true },
        })
      : null
  const myValue =
    definition.source === 'wallet'
      ? Number(wallet?.balance ?? 0)
      : key === MINE_PARTY_KEY
        ? await minePoints(prisma, appId, userId)
        : readGameScore(scores, key)
  return { result, myValue, definition }
}

export default async function gameRoutes(app: FastifyInstance) {
  app.get('/leaderboards', { preHandler: app.requireUser }, async (request) => ({
    data: await leaderboardDefinitions(request.appContext.id),
    meta: {},
  }))
  app.get<{ Params: { key: string }; Querystring: { page?: number; pageSize?: number } }>(
    '/leaderboards/:key/entries',
    {
      preHandler: app.requireUser,
      schema: { querystring: { type: 'object', additionalProperties: false, properties: pageProperties } },
    },
    async (request) => {
      const { page = 1, pageSize = 50 } = request.query
      const { result, myValue, definition } = await entries(
        request.appContext.id,
        request.currentUser!.id,
        request.currentUser!.gameScores,
        request.params.key,
        page,
        pageSize,
      )
      return {
        data: {
          leaderboardKey: definition.key,
          source: definition.source,
          items: result.items,
          total: result.total,
          myValue,
          ...(definition.key === DETECTIVE_KEY
            ? { reward: await detectiveReward(prisma, request.appContext.id, request.currentUser!.id) }
            : definition.key === OCEAN_KEY
              ? { reward: await oceanReward(prisma, request.appContext.id, request.currentUser!.id) }
              : {}),
        },
        meta: pageMeta(page, pageSize, result.total),
      }
    },
  )
  app.put<{ Body: { leaderboardKey: string; score: number } }>(
    '/users/me/ranking-score',
    {
      preHandler: app.requireUser,
      schema: {
        body: {
          type: 'object',
          required: ['leaderboardKey', 'score'],
          additionalProperties: false,
          properties: { leaderboardKey: keySchema, score: scoreSchema },
        },
      },
    },
    async (request) => {
      const result = await saveGameScore(
        request.appContext.id,
        request.currentUser!.id,
        request.body.leaderboardKey,
        request.body.score,
      )
      return {
        data: {
          leaderboardKey: result.gameKey,
          bestScore: result.bestScore,
          ...(result.reward ? { reward: result.reward } : {}),
        },
        meta: {},
      }
    },
  )
  // 保留旧版客户端接口，榜单来源和可用性统一按后台配置校验。
  app.put<{ Body: { gameKey: string; score: number } }>(
    '/users/me/game-score',
    {
      preHandler: app.requireUser,
      schema: {
        body: {
          type: 'object',
          required: ['gameKey', 'score'],
          additionalProperties: false,
          properties: { gameKey: keySchema, score: scoreSchema },
        },
      },
    },
    async (request) => ({
      data: await saveGameScore(
        request.appContext.id,
        request.currentUser!.id,
        request.body.gameKey,
        request.body.score,
      ),
      meta: {},
    }),
  )
  app.get<{ Querystring: { gameKey: string; page?: number; pageSize?: number } }>(
    '/games/leaderboard',
    {
      preHandler: app.requireUser,
      schema: {
        querystring: {
          type: 'object',
          required: ['gameKey'],
          additionalProperties: false,
          properties: { gameKey: keySchema, ...pageProperties },
        },
      },
    },
    async (request) => {
      const { gameKey, page = 1, pageSize = 50 } = request.query
      const { result, myValue } = await entries(
        request.appContext.id,
        request.currentUser!.id,
        request.currentUser!.gameScores,
        gameKey,
        page,
        pageSize,
      )
      return {
        data: { gameKey, items: result.items, total: result.total, myBestScore: myValue },
        meta: pageMeta(page, pageSize, result.total),
      }
    },
  )
}
