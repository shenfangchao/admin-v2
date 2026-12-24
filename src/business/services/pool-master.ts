import { roomKind } from './mine-party.js'
import { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { badRequest, forbidden, notFound } from '../lib/errors.js'
import { blockedUserIds, hasUserBlock } from './user-blocks.js'
import { requireLeaderboard } from './leaderboard-definitions.js'
import { lockShopUser } from './shop.js'

export const POOL_KEY = 'pool-master'
export const POOL_WIN_POINTS = 100
const personSelect = { id: true, displayName: true, avatarUrl: true } as const
export async function requirePoolApp(appId: string) {
  const app = await prisma.appFeature.findFirst({ where: { appId, key: 'games', enabled: true } })
  if (!app) notFound('该项目未开放台球游戏')
}
async function roomFor(appId: string, roomId: string, userId: string) {
  const room = await prisma.room.findFirst({
    where: { id: roomId, appId, micLimit: null, status: 'active', deletedAt: null },
  })
  if (!room || roomKind(room) !== POOL_KEY) notFound('台球房间已结束或不存在')
  if (await hasUserBlock(appId, userId, room.hostId)) forbidden('存在拉黑关系')
  const member = await prisma.roomMember.findFirst({ where: { appId, roomId, userId, leftAt: null } })
  if (!member) forbidden('请先加入语聊房')
  return { room, member }
}
export async function poolHostRoom(appId: string, userId: string) {
  const board = await requireLeaderboard(appId, POOL_KEY)
  if (board.source !== 'score') badRequest('台球房需要积分排行榜')
  const owned = await prisma.room.findFirst({
    where: { appId, hostId: userId, status: 'active', deletedAt: null },
  })
  if (owned) {
    if (roomKind(owned) !== POOL_KEY) badRequest('请先结束当前语聊房再创建台球房间')
    return { id: owned.id }
  }
  if (await prisma.roomMember.findFirst({ where: { appId, userId, leftAt: null, activeUserKey: userId } }))
    badRequest('请先退出当前语聊房')
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } })
  const room = await prisma.$transaction(async (tx) => {
    const created = await tx.room.create({
      data: {
        appId,
        hostId: userId,
        activeHostKey: userId,
        name: `${user.displayName}'s Pool Room`,
        topic: 'Pool Master',
        settings: { _roomKind: POOL_KEY },
      },
    })
    await tx.roomMember.create({
      data: { appId, roomId: created.id, userId, activeUserKey: userId, role: 'host' },
    })
    return created
  })
  return { id: room.id }
}
export async function poolRoomState(appId: string, roomId: string, userId: string) {
  const { room } = await roomFor(appId, roomId, userId)
  const blocked = await blockedUserIds(appId, userId)
  const members = await prisma.roomMember.findMany({
    where: { appId, roomId, leftAt: null },
    orderBy: { joinedAt: 'asc' },
  })
  const listed = await prisma.user.findMany({
    where: { appId, status: 'active', deletedAt: null, id: { notIn: [...blocked] } },
    orderBy: { createdAt: 'asc' },
    select: personSelect,
    take: 100,
  })
  const memberPeople = await prisma.user.findMany({
    where: {
      appId,
      id: { in: members.map((m) => m.userId), notIn: blocked },
      status: 'active',
      deletedAt: null,
    },
    select: personSelect,
  })
  const people = [...new Map([...listed, ...memberPeople].map((p) => [p.id, p])).values()]
  const host = await prisma.user.findFirst({
    where: { appId, id: room.hostId, status: 'active', deletedAt: null },
    select: personSelect,
  })
  if (!host) notFound('房主账号不可用')
  const speakers = members
    .filter((m) => m.role === 'speaker')
    .map((m) => people.find((p) => p.id === m.userId))
    .filter((p) => !!p)
  const candidates = people.filter((p) => p.id !== room.hostId && p.id !== userId)
  const challenger = speakers.find((p) => p.id !== userId) ?? candidates[0] ?? null
  const audience = members
    .filter((m) => m.role === 'listener' && m.userId !== challenger?.id)
    .flatMap((m) => {
      const person = memberPeople.find((p) => p.id === m.userId)
      return person ? [person] : []
    })
  const messages = await prisma.roomMessage.findMany({
    where: { appId, roomId, deletedAt: null },
    orderBy: { sentAt: 'desc' },
    take: 20,
  })
  const scores = await prisma.user.findMany({
    where: { appId, id: { in: [host.id, challenger?.id ?? '', userId] } },
    select: { id: true, gameScores: true },
  })
  const points = Object.fromEntries(
    scores.map((u) => [
      u.id,
      typeof (u.gameScores as Record<string, unknown> | null)?.[POOL_KEY] === 'number'
        ? (u.gameScores as Record<string, number>)[POOL_KEY]
        : 0,
    ]),
  )
  return {
    roomId,
    roomName: room.name,
    host,
    challenger,
    speakers,
    viewers: members.length,
    audience: audience.slice(0, 4),
    audienceCount: audience.length,
    points,
    messages: messages
      .reverse()
      .map((m) => ({
        id: m.id,
        body: m.body,
        name: people.find((p) => p.id === m.senderId)?.displayName ?? 'User',
      })),
  }
}
export async function poolChallenge(appId: string, roomId: string, userId: string) {
  const { room, member } = await roomFor(appId, roomId, userId)
  if (room.hostId !== userId)
    await prisma.roomMember.update({
      where: { id: member.id },
      data: { role: 'speaker', handRaisedAt: null },
    })
  return poolRoomState(appId, roomId, userId)
}
export async function startPoolMatch(
  appId: string,
  roomId: string,
  userId: string,
  requestId: string,
  mode: 'watch' | 'play',
) {
  await roomFor(appId, roomId, userId)
  await requireLeaderboard(appId, POOL_KEY)
  const existing = await prisma.poolMatch.findUnique({ where: { appId_requestId: { appId, requestId } } })
  if (existing) {
    if (existing.reporterId !== userId || existing.roomId !== roomId || existing.mode !== mode)
      forbidden('对局标识已使用')
    return matchResponse(existing)
  }
  const state = await poolRoomState(appId, roomId, userId)
  if (mode === 'play' && state.host.id !== userId) await poolChallenge(appId, roomId, userId)
  const challengerId = mode === 'play' && state.host.id !== userId ? userId : state.challenger?.id
  if (!challengerId || challengerId === state.host.id) badRequest('暂无可用对战用户')
  const match = await prisma.poolMatch.create({
    data: { appId, roomId, reporterId: userId, requestId, mode, hostId: state.host.id, challengerId },
  })
  return matchResponse(match)
}
async function matchResponse<T extends { appId: string; hostId: string; challengerId: string }>(match: T) {
  const people = await prisma.user.findMany({
    where: { appId: match.appId, id: { in: [match.hostId, match.challengerId] } },
    select: personSelect,
  })
  return {
    ...match,
    players: [people.find((p) => p.id === match.hostId)!, people.find((p) => p.id === match.challengerId)!],
  }
}
export async function settlePoolMatch(appId: string, userId: string, matchId: string, winnerId: string) {
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM pool_matches WHERE id = ${matchId} AND app_id = ${appId} FOR UPDATE`
    const match = await tx.poolMatch.findFirst({ where: { id: matchId, appId, reporterId: userId } })
    if (!match) notFound('对局不存在')
    if (![match.hostId, match.challengerId].includes(winnerId)) badRequest('获胜用户不属于本局')
    if (match.settledAt && match.winnerId !== winnerId) badRequest('本局已经结算，不能修改获胜方')
    if (!match.settledAt) {
      if (Date.now() - match.createdAt.getTime() < 2000) badRequest('对局尚未完成')
      await lockShopUser(tx, appId, winnerId)
      const path = '$."pool-master"'
      // 只累加本局增量，不用客户端总分覆盖其他设备已保存的积分。
      await tx.$executeRaw(
        Prisma.sql`UPDATE User SET game_scores = JSON_SET(COALESCE(game_scores, JSON_OBJECT()), ${path}, LEAST(2147483647, COALESCE(CAST(JSON_UNQUOTE(JSON_EXTRACT(game_scores, ${path})) AS UNSIGNED), 0) + ${POOL_WIN_POINTS})), updatedAt = NOW(3) WHERE id = ${winnerId} AND appId = ${appId}`,
      )
      await tx.poolMatch.update({
        where: { id: matchId },
        data: { winnerId, points: POOL_WIN_POINTS, settledAt: new Date() },
      })
    }
    const winner = await tx.user.findUniqueOrThrow({ where: { id: winnerId }, select: { gameScores: true } })
    return {
      matchId,
      winnerId,
      delta: POOL_WIN_POINTS,
      points: (winner.gameScores as Record<string, number>)[POOL_KEY],
      saved: true,
    }
  })
}
