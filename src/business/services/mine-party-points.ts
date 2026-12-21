import { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { notFound } from '../lib/errors.js'

export const MINE_PARTY_KEY = 'mine-party'
export const MINE_STAKE = 50

// 缺省积分一次性写入现有 JSON；CRC32 为不同账号产生 1000–5000 的稳定初始赠分。
export async function initializeMinePoints(tx: Prisma.TransactionClient, appId: string, userId?: string) {
  const userFilter = userId ? Prisma.sql`AND id = ${userId}` : Prisma.empty
  return tx.$executeRaw(Prisma.sql`
    UPDATE User SET game_scores = JSON_SET(COALESCE(game_scores, JSON_OBJECT()), '$."mine-party"',
      CAST(1000 + MOD(CRC32(CONCAT(appId, ':', id)), 4001) AS SIGNED)), updatedAt = NOW(3)
    WHERE appId = ${appId} AND deleted_at IS NULL ${userFilter}
      AND (JSON_EXTRACT(game_scores, '$."mine-party"') IS NULL OR JSON_TYPE(JSON_EXTRACT(game_scores, '$."mine-party"')) = 'NULL')
      AND EXISTS (SELECT 1 FROM leaderboards WHERE app_id = ${appId} AND leaderboard_key = 'mine-party' AND source = 'score')
  `)
}

export async function minePoints(tx: Prisma.TransactionClient, appId: string, userId: string) {
  await initializeMinePoints(tx, appId, userId)
  const user = await tx.user.findFirst({
    where: { id: userId, appId, deletedAt: null, status: 'active' },
    select: { gameScores: true },
  })
  if (!user) notFound('用户不存在')
  const score = (user.gameScores as Record<string, unknown> | null)?.[MINE_PARTY_KEY]
  if (typeof score !== 'number' || !Number.isInteger(score) || score < 0 || score > 2147483647)
    throw new Error('Mine Party 积分数据无效')
  return score
}

export async function changeMinePoints(
  tx: Prisma.TransactionClient,
  appId: string,
  userId: string,
  delta: number,
) {
  await initializeMinePoints(tx, appId, userId)
  const changed = await tx.$executeRaw(Prisma.sql`
    UPDATE User SET game_scores = JSON_SET(game_scores, '$."mine-party"',
      CAST(JSON_UNQUOTE(JSON_EXTRACT(game_scores, '$."mine-party"')) AS SIGNED) + ${delta}), updatedAt = NOW(3)
    WHERE id = ${userId} AND appId = ${appId} AND status = 'active' AND deleted_at IS NULL
      AND CAST(JSON_UNQUOTE(JSON_EXTRACT(game_scores, '$."mine-party"')) AS SIGNED) + ${delta} BETWEEN 0 AND 2147483647
  `)
  return changed === 1
}

export async function configureMinePoints(appId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.leaderboard.upsert({
      where: { appId_key: { appId, key: MINE_PARTY_KEY } },
      create: { appId, key: MINE_PARTY_KEY, name: 'Mine party', source: 'score' },
      update: { source: 'score', currency: null },
    })
    return initializeMinePoints(tx, appId)
  })
}

export async function creditMinePoints(
  tx: Prisma.TransactionClient,
  appId: string,
  userId: string,
  amount: number,
) {
  await initializeMinePoints(tx, appId, userId)
  const rows = await tx.$queryRaw<Array<{ balance: bigint }>>(Prisma.sql`
    SELECT CAST(JSON_UNQUOTE(JSON_EXTRACT(game_scores, '$."mine-party"')) AS SIGNED) AS balance
    FROM User WHERE appId = ${appId} AND id = ${userId} AND status = 'active' AND deleted_at IS NULL FOR UPDATE
  `)
  if (!rows.length) return 0
  const before = Number(rows[0]!.balance)
  const credited = Math.min(amount, 2147483647 - before)
  if (credited > 0) await changeMinePoints(tx, appId, userId, credited)
  return credited
}
