import { OCEAN_KEY, grantOceanReward } from './ocean-rewards.js'
import { DETECTIVE_KEY, validDetectiveScore, grantDetectiveReward } from './detective-rewards.js'
import { lockShopUser } from './shop.js'
import { initializeMinePoints, MINE_PARTY_KEY } from './mine-party-points.js'
import { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { badRequest, notFound } from '../lib/errors.js'

import { requireLeaderboard } from './leaderboard-definitions.js'

export type GameKey = string

export function readGameScore(value: unknown, gameKey: string): number | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const score = (value as Record<string, unknown>)[gameKey]
  return typeof score === 'number' && Number.isInteger(score) && score >= 0 ? score : null
}

export function parseGameScoreEdits(
  value: unknown,
  definitions: Array<{ key: string; source: string }>,
): Array<[GameKey, number | null]> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) badRequest('排名数值必须为对象')
  return Object.entries(value).map(([key, score]) => {
    if (!definitions.some((board) => board.key === key && board.source === 'score'))
      badRequest('排行榜不存在或不是独立数值来源')
    if (
      score !== null &&
      (typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > 2147483647)
    ) {
      badRequest('排名数值必须为 0–2147483647 的整数，清空成绩请传 null')
    }
    return [key as GameKey, score as number | null]
  })
}

export async function saveGameScore(appId: string, userId: string, gameKey: GameKey, score: number) {
  const definition = await requireLeaderboard(appId, gameKey)
  if (definition.source !== 'score') badRequest('钱包余额榜不支持提交独立数值')
  if (gameKey === MINE_PARTY_KEY) badRequest('Mine Party 积分由服务端结算，不能直接提交分数')
  if (gameKey === DETECTIVE_KEY && !validDetectiveScore(score))
    badRequest('侦探游戏分数必须为 0–100 的 10 分整数倍')
  const jsonPath = `$."${gameKey}"`
  return prisma.$transaction(async (tx) => {
    if (gameKey === DETECTIVE_KEY || gameKey === OCEAN_KEY) await lockShopUser(tx, appId, userId)
    // 在数据库中比较并更新单个 JSON 键，避免并发低分覆盖高分或覆盖其他游戏。
    await tx.$executeRaw(Prisma.sql`
      UPDATE User
      SET game_scores = JSON_SET(COALESCE(game_scores, JSON_OBJECT()), ${jsonPath}, ${score}), updatedAt = NOW(3)
      WHERE id = ${userId} AND appId = ${appId} AND status = 'active' AND deleted_at IS NULL
        AND (JSON_EXTRACT(game_scores, ${jsonPath}) IS NULL
          OR CAST(JSON_UNQUOTE(JSON_EXTRACT(game_scores, ${jsonPath})) AS UNSIGNED) < ${score})
    `)
    const user = await tx.user.findFirst({
      where: { id: userId, appId, status: 'active', deletedAt: null },
      select: { gameScores: true },
    })
    if (!user) notFound('用户不存在')
    const bestScore = readGameScore(user.gameScores, gameKey) ?? 0
    const reward =
      gameKey === DETECTIVE_KEY
        ? await grantDetectiveReward(tx, appId, userId, bestScore)
        : gameKey === OCEAN_KEY
          ? await grantOceanReward(tx, appId, userId, bestScore)
          : undefined
    return { gameKey, bestScore, ...(reward ? { reward } : {}) }
  })
}

export async function gameLeaderboard(
  appId: string,
  gameKey: GameKey,
  page: number,
  pageSize: number,
  excludedIds: string[] = [],
) {
  const definition = await requireLeaderboard(appId, gameKey)
  if (definition.source === 'wallet')
    return balanceLeaderboard(appId, definition.currency!, page, pageSize, excludedIds)
  if (gameKey === MINE_PARTY_KEY) await initializeMinePoints(prisma, appId)
  const jsonPath = `$."${gameKey}"`
  const skip = (page - 1) * pageSize
  const scoreExpression = Prisma.sql`CAST(JSON_UNQUOTE(JSON_EXTRACT(game_scores, ${jsonPath})) AS UNSIGNED)`
  const filter = Prisma.sql`appId = ${appId} AND status = 'active' AND deleted_at IS NULL
    AND JSON_TYPE(JSON_EXTRACT(game_scores, ${jsonPath})) IN ('INTEGER', 'UNSIGNED INTEGER')
    ${excludedIds.length ? Prisma.sql`AND id NOT IN (${Prisma.join(excludedIds)})` : Prisma.empty}`
  const [rows, counts] = await prisma.$transaction([
    prisma.$queryRaw<
      Array<{ userId: string; displayName: string; avatarUrl: string | null; score: bigint }>
    >(Prisma.sql`
      SELECT id AS userId, displayName AS displayName, avatar_url AS avatarUrl, ${scoreExpression} AS score
      FROM User WHERE ${filter}
      ORDER BY ${scoreExpression} DESC, id ASC LIMIT ${pageSize} OFFSET ${skip}
    `),
    prisma.$queryRaw<Array<{ total: bigint }>>(
      Prisma.sql`SELECT COUNT(*) AS total FROM User WHERE ${filter}`,
    ),
  ])
  return {
    items: rows.map((row, index) => ({ ...row, score: Number(row.score), rank: skip + index + 1 })),
    total: Number(counts[0]?.total ?? 0),
  }
}

async function balanceLeaderboard(
  appId: string,
  currency: string,
  page: number,
  pageSize: number,
  excludedIds: string[],
) {
  const skip = (page - 1) * pageSize
  // 钱包来源按配置币种读取实时余额，未建钱包的有效用户按零余额参与排名。
  const [rows, counts] = await prisma.$transaction([
    prisma.$queryRaw<
      Array<{ userId: string; displayName: string; avatarUrl: string | null; score: Prisma.Decimal }>
    >(Prisma.sql`
      SELECT u.id AS userId, u.displayName AS displayName, u.avatar_url AS avatarUrl, COALESCE(w.balance, 0) AS score
      FROM User u LEFT JOIN wallets w ON w.app_id = u.appId AND w.user_id = u.id AND w.currency = ${currency}
      WHERE u.appId = ${appId} AND u.status = 'active' AND u.deleted_at IS NULL
      ${excludedIds.length ? Prisma.sql`AND u.id NOT IN (${Prisma.join(excludedIds)})` : Prisma.empty}
      ORDER BY COALESCE(w.balance, 0) DESC, u.id ASC LIMIT ${pageSize} OFFSET ${skip}
    `),
    prisma.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`
      SELECT COUNT(*) AS total FROM User WHERE appId = ${appId} AND status = 'active' AND deleted_at IS NULL
      ${excludedIds.length ? Prisma.sql`AND id NOT IN (${Prisma.join(excludedIds)})` : Prisma.empty}
    `),
  ])
  return {
    items: rows.map((row, index) => ({ ...row, score: Number(row.score), rank: skip + index + 1 })),
    total: Number(counts[0]?.total ?? 0),
  }
}
