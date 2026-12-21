import { prisma } from '../lib/prisma.js'
import { badRequest, notFound } from '../lib/errors.js'

export function validLeaderboardKey(key: string) {
  return /^[a-z][a-z0-9_-]{0,63}$/.test(key)
}

export async function leaderboardDefinitions(appId: string, activeOnly = true) {
  return prisma.leaderboard.findMany({
    where: { appId, ...(activeOnly ? { active: true } : {}) },
    orderBy: [{ sortOrder: 'asc' }, { key: 'asc' }],
  })
}

export async function requireLeaderboard(appId: string, key: string, activeOnly = true) {
  if (!validLeaderboardKey(key)) badRequest('排行榜标识格式不正确')
  const board = await prisma.leaderboard.findFirst({
    where: { appId, key, ...(activeOnly ? { active: true } : {}) },
  })
  if (!board) notFound('排行榜不存在或已停用')
  return board
}

export interface LeaderboardInput {
  key: string
  name: string
  source: 'score' | 'wallet'
  currency?: string | null
  sortOrder?: number
  active?: boolean
}
export function leaderboardData(body: LeaderboardInput) {
  const name = body.name.trim()
  if (!name) badRequest('排行榜名称不能为空')
  const currency = body.source === 'wallet' ? body.currency?.trim().toUpperCase() : null
  if (body.source === 'wallet' && (!currency || !/^[A-Z0-9_]{1,8}$/.test(currency)))
    badRequest('余额来源需要有效的钱包币种')
  return {
    name,
    source: body.source,
    currency: currency ?? null,
    sortOrder: body.sortOrder ?? 0,
    active: body.active ?? true,
  }
}
