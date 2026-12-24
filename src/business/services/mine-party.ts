import { randomInt, randomUUID } from 'node:crypto'
import { Prisma, type Room } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { badRequest, forbidden, notFound } from '../lib/errors.js'
import { hasUserBlock } from './user-blocks.js'
import { requireLeaderboard } from './leaderboard-definitions.js'
import {
  creditMinePoints,
  changeMinePoints,
  minePoints,
  MINE_PARTY_KEY,
  MINE_STAKE,
} from './mine-party-points.js'
import {
  MineRound,
  mineEngineState,
  restoreMineEngine,
  type MineEngineState,
  type Outcome,
} from './mine-party-engine.js'

export const MINE_STATE_KEY = '_mineParty'
// 只有旧房间需要按原主题识别，首次修改时固定玩法。
export function roomKind(room: { topic: string | null; settings: unknown; micLimit?: number | null }) {
  const settings = roomSettings(room.settings)
  if (settings._roomKind === 'standard' || room.micLimit) return 'standard'
  if (settings._roomKind === 'mine-party' || settings._roomKind === 'pool-master') return settings._roomKind
  if (settings[MINE_STATE_KEY] || room.topic?.trim().toLowerCase() === 'mine party') return 'mine-party'
  return room.topic?.trim().toLowerCase() === 'pool master' ? 'pool-master' : 'standard'
}
export const isMineRoom = (room: Parameters<typeof roomKind>[0]) => roomKind(room) === 'mine-party'
export type MineState = {
  version: 1
  id: string
  mode: 'manual' | 'demo'
  phase: 'intro' | 'playing' | 'result'
  startsAt: number | null
  nextMoveAt: number
  resultAt: number | null
  selected: number | null
  engine: MineEngineState
  predictions: Array<{ userId: string; choice: Outcome; stake: number }>
  settled: boolean
}
export function roomSettings(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}
export function publicRoomSettings(value: unknown) {
  const { [MINE_STATE_KEY]: _private, _roomKind: _kind, ...safe } = roomSettings(value)
  return safe
}
export function newMineState(mode: MineState['mode'], now: number): MineState {
  return {
    version: 1,
    id: randomUUID(),
    mode,
    phase: 'intro',
    startsAt: mode === 'demo' ? now + 5000 : null,
    nextMoveAt: 0,
    resultAt: null,
    selected: null,
    engine: mineEngineState(new MineRound()),
    predictions: [],
    settled: false,
  }
}
function storedState(room: Room): MineState | null {
  const state = roomSettings(room.settings)[MINE_STATE_KEY] as MineState | undefined
  return state?.version === 1 &&
    state.id &&
    Array.isArray(state.engine?.tiles) &&
    state.engine.tiles.length === 56
    ? state
    : null
}
async function saveState(tx: Prisma.TransactionClient, room: Room, state: MineState) {
  await tx.room.update({
    where: { id: room.id },
    data: {
      settings: {
        ...roomSettings(room.settings),
        _roomKind: 'mine-party',
        [MINE_STATE_KEY]: state,
      } as unknown as Prisma.InputJsonValue,
    },
  })
}
async function lockRoom(tx: Prisma.TransactionClient, appId: string, roomId: string) {
  await tx.$queryRaw(Prisma.sql`SELECT id FROM rooms WHERE id = ${roomId} AND app_id = ${appId} FOR UPDATE`)
  const room = await tx.room.findFirst({ where: { id: roomId, appId, deletedAt: null } })
  if (!room) notFound('房间不存在')
  if (room.micLimit || !isMineRoom(room)) badRequest('该房间不是 Mine Party')
  if (room.status !== 'active') badRequest('房间已结束')
  return room
}
async function participant(tx: Prisma.TransactionClient, room: Room, userId: string) {
  const member = await tx.roomMember.findUnique({
    where: { appId_roomId_userId: { appId: room.appId, roomId: room.id, userId } },
  })
  if (!member || member.leftAt) forbidden('请先加入该语聊房')
  if (room.scheduledAt && room.scheduledAt.getTime() > Date.now()) badRequest('房间尚未开始')
  if (await hasUserBlock(room.appId, userId, room.hostId)) forbidden('存在拉黑关系，无法进入房间')
  return member
}

async function settle(tx: Prisma.TransactionClient, room: Room, state: MineState) {
  if (state.settled) return
  const outcome = state.engine.status
  if (outcome !== 'win' && outcome !== 'lose') return
  for (const prediction of [...state.predictions].sort((a, b) => a.userId.localeCompare(b.userId))) {
    const externalId = `mine-party:${state.id}:${prediction.userId}`
    const exists = await tx.userRecord.findUnique({
      where: { appId_externalId: { appId: room.appId, externalId } },
    })
    if (exists) continue
    const won = prediction.choice === outcome
    const user = await tx.user.findFirst({
      where: { id: prediction.userId, appId: room.appId, status: 'active', deletedAt: null },
      select: { id: true },
    })
    const credited = won && user ? await creditMinePoints(tx, room.appId, user.id, prediction.stake * 2) : 0
    await tx.userRecord.create({
      data: {
        appId: room.appId,
        userId: prediction.userId,
        externalId,
        recordType: 'mine-party-settlement',
        title: 'Mine Party round result',
        payload: {
          roomId: room.id,
          roundId: state.id,
          choice: prediction.choice,
          outcome,
          delta: credited - prediction.stake,
          reserved: prediction.stake,
          credited,
          correctFlags: state.engine.tiles.filter((t) => t.mine && t.flagged).length,
          safeCount: state.engine.safeCount,
          points: await minePoints(tx, room.appId, prediction.userId),
        },
      },
    })
  }
  state.settled = true
  await clearMineSides(tx, room)
}

async function clearMineSides(tx: Prisma.TransactionClient, room: Room) {
  await tx.roomMember.updateMany({
    where: { appId: room.appId, roomId: room.id, role: { not: 'host' } },
    data: { role: 'listener', handRaisedAt: null },
  })
}

async function advance(tx: Prisma.TransactionClient, room: Room, state: MineState, now: number) {
  if (
    state.mode === 'demo' &&
    state.phase === 'result' &&
    state.resultAt !== null &&
    now >= state.resultAt + 12000
  ) {
    // 停用后仍完成已预留积分的结算，但定时任务不能开启下一局。
    const active = await tx.app.count({
      where: {
        id: room.appId, active: true,
        AND: ['profile', 'rooms', 'games'].map(key => ({ features: { some: { key, enabled: true } } })),
        leaderboardByAppId: { some: { key: MINE_PARTY_KEY, active: true, source: 'score' } },
      },
    })
    if (!active) return state
    await clearMineSides(tx, room)
    state = newMineState('demo', now)
  }
  if (state.mode === 'demo' && state.phase === 'intro' && state.startsAt !== null && now >= state.startsAt) {
    state.phase = 'playing'
    state.nextMoveAt = now + randomInt(1500, 3001)
  }
  if (state.mode === 'demo' && state.phase === 'playing') {
    const engine = restoreMineEngine(state.engine)
    // 每次只做一个动作，休眠或请求延迟后不补点；难题留更长的思考时间。
    if (state.nextMoveAt <= now && engine.status !== 'win' && engine.status !== 'lose') {
      const before = engine.tiles.map((tile) => tile.flagged)
      const index = engine.nextDemoMove()
      if (index !== undefined) {
        state.selected = index
        engine.reveal(index)
      } else state.selected = engine.tiles.findIndex((tile, i) => tile.flagged !== before[i])
      state.nextMoveAt = now + (randomInt(0, 5) === 0 ? randomInt(6000, 10001) : randomInt(2200, 5001))
    }
    state.engine = mineEngineState(engine)
    if (engine.status === 'win' || engine.status === 'lose') {
      state.phase = 'result'
      state.resultAt = now
      state.selected = null
    }
  }
  if (state.phase === 'result') await settle(tx, room, state)
  return state
}

export async function minePartyState(
  appId: string,
  roomId: string,
  userId: string,
  action?: { roundId?: string; action?: string; index?: number; side?: Outcome },
) {
  const board = await requireLeaderboard(appId, MINE_PARTY_KEY)
  if (board.source !== 'score') badRequest('Mine Party 必须配置为积分排行榜')
  return prisma.$transaction(
    async (tx) => {
      const room = await lockRoom(tx, appId, roomId)
      const member = await participant(tx, room, userId)
      let state = storedState(room) ?? newMineState(room.hostId === userId ? 'manual' : 'demo', Date.now())
      state = await advance(tx, room, state, Date.now())
      if (action) {
        if (action.roundId !== state.id) badRequest('本局已经结束，请刷新房间')
        if (action.action === 'join') {
          if (room.hostId === userId) badRequest('房主不能参与自己的预测')
          if (state.phase !== 'intro')
            badRequest('The game has started. You can no longer choose Win or Lose.')
          if (action.side !== 'win' && action.side !== 'lose') badRequest('阵营必须为 win 或 lose')
          const previous = state.predictions.find((item) => item.userId === userId)
          if (!previous) {
            if (!(await changeMinePoints(tx, appId, userId, -MINE_STAKE)))
              badRequest('积分不足，无法参与本局预测')
            state.predictions.push({ userId, choice: action.side, stake: MINE_STAKE })
          } else previous.choice = action.side
          await tx.roomMember.update({
            where: { id: member.id },
            data: {
              role: action.side === 'win' ? 'speaker' : 'listener',
              handRaisedAt: action.side === 'lose' ? new Date() : null,
            },
          })
        } else {
          if (room.hostId !== userId || member.role !== 'host') forbidden('只有房主可以操作棋盘')
          if (action.action === 'next') {
            if (state.phase !== 'result') badRequest('本局尚未结束')
            await clearMineSides(tx, room)
            state = newMineState('manual', Date.now())
          } else if (action.action === 'start') {
            if (state.phase !== 'intro') badRequest('本局已经开始')
            state.mode = 'manual'
            state.phase = 'playing'
            state.startsAt = Date.now()
          } else if (action.action === 'reveal' || action.action === 'flag') {
            if (state.mode !== 'manual' || state.phase !== 'playing') badRequest('当前不是房主手动游戏阶段')
            if (!Number.isInteger(action.index) || action.index! < 0 || action.index! >= 56)
              badRequest('格子位置无效')
            const engine = restoreMineEngine(state.engine)
            if (action.action === 'flag') engine.flag(action.index!)
            else engine.reveal(action.index!)
            state.engine = mineEngineState(engine)
            state.selected = action.index!
            if (engine.status === 'win' || engine.status === 'lose') {
              state.phase = 'result'
              state.resultAt = Date.now()
              state.selected = null
              await settle(tx, room, state)
            }
          } else badRequest('游戏操作无效')
        }
      }
      await saveState(tx, room, state)
      return publicState(tx, room, state, userId)
    },
    { timeout: 15000 },
  )
}

async function publicState(tx: Prisma.TransactionClient, room: Room, state: MineState, userId: string) {
  const members = await tx.roomMember.findMany({
    where: { appId: room.appId, roomId: room.id, leftAt: null },
    orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
  })
  const users = await tx.user.findMany({
    where: { appId: room.appId, id: { in: members.map((m) => m.userId) }, deletedAt: null, status: 'active' },
    select: { id: true, displayName: true, avatarUrl: true },
  })
  const userMap = new Map(users.map((u) => [u.id, u]))
  const mine = state.predictions.find((p) => p.userId === userId)
  const outcome = state.engine.status === 'win' || state.engine.status === 'lose' ? state.engine.status : null
  const settlement =
    mine && outcome
      ? await tx.userRecord.findUnique({
          where: { appId_externalId: { appId: room.appId, externalId: `mine-party:${state.id}:${userId}` } },
        })
      : null
  const settledDelta = (settlement?.payload as { delta?: number } | undefined)?.delta
  const latest = await tx.userRecord.findFirst({
    where: {
      appId: room.appId,
      userId,
      recordType: 'mine-party-settlement',
      payload: { path: '$.roomId', equals: room.id },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  const savedResult = latest?.payload as
    | {
        roundId?: string
        outcome?: string
        delta?: number
        correctFlags?: number
        safeCount?: number
        points?: number
        dismissedAt?: number
      }
    | undefined
  const pendingResult =
    savedResult &&
    !savedResult.dismissedAt &&
    (savedResult.outcome === 'win' || savedResult.outcome === 'lose')
      ? {
          roundId: savedResult.roundId!,
          outcome: savedResult.outcome,
          delta: savedResult.delta ?? 0,
          correctFlags: savedResult.correctFlags ?? 0,
          safeCount: savedResult.safeCount ?? 0,
          points: savedResult.points ?? (await minePoints(tx, room.appId, userId)),
        }
      : null
  return {
    roomId: room.id,
    roomName: room.name,
    hostId: room.hostId,
    host: userMap.get(room.hostId) ?? null,
    roundId: state.id,
    mode: state.mode,
    phase: state.phase === 'intro' ? (state.mode === 'manual' ? 'idle' : 'predicting') : state.phase,
    seconds: state.startsAt === null ? 0 : Math.max(0, Math.ceil((state.startsAt - Date.now()) / 1000)),
    selected: state.selected,
    status: state.engine.status,
    safeCount: state.engine.safeCount,
    tiles: state.engine.tiles.map((tile) => ({
      revealed: tile.revealed || (state.phase === 'result' && tile.mine),
      flagged: tile.flagged,
      mine: tile.mine && (tile.revealed || state.phase === 'result'),
      adjacent: tile.revealed ? tile.adjacent : 0,
    })),
    flagCount: state.engine.tiles.filter((t) => t.flagged).length,
    correctFlags: state.phase === 'result' ? state.engine.tiles.filter((t) => t.mine && t.flagged).length : 0,
    members: members
      .filter(
        (m) =>
          state.phase !== 'result' &&
          (m.role === 'speaker' || (m.role !== 'host' && m.handRaisedAt !== null)) &&
          userMap.has(m.userId),
      )
      .map((m) => ({
        person: userMap.get(m.userId)!,
        side: m.role === 'speaker' ? 'win' : 'lose',
        role: m.role,
      })),
    pendingResult,
    points: await minePoints(tx, room.appId, userId),
    prediction: mine
      ? { choice: mine.choice, stake: mine.stake, settled: state.settled, delta: settledDelta ?? null }
      : null,
  }
}

export async function minePartyHostRoom(appId: string, userId: string) {
  const board = await requireLeaderboard(appId, MINE_PARTY_KEY)
  if (board.source !== 'score') badRequest('Mine Party 必须配置为积分排行榜')
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw(Prisma.sql`SELECT id FROM User WHERE appId = ${appId} AND id = ${userId} FOR UPDATE`)
    const existing = await tx.room.findFirst({
      where: {
        appId,
        hostId: userId,
        status: 'active',
        deletedAt: null,
        OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }, { activeHostKey: { not: null } }],
      },
    })
    if (existing) {
      if (!isMineRoom(existing)) badRequest('你已经开启了其他语聊房，请先结束原房间')
      return { id: existing.id, name: existing.name }
    }
    if (await tx.roomMember.findFirst({ where: { appId, userId, activeUserKey: userId, leftAt: null } }))
      badRequest('请先退出原语聊房')
    const user = await tx.user.findFirst({ where: { appId, id: userId, deletedAt: null, status: 'active' } })
    if (!user) notFound('用户不存在')
    const state = newMineState('manual', Date.now())
    const room = await tx.room.create({
      data: {
        appId,
        hostId: userId,
        activeHostKey: userId,
        name: `${user.displayName}'s Mine Party`,
        topic: 'Mine Party',
        settings: { _roomKind: 'mine-party', [MINE_STATE_KEY]: state } as unknown as Prisma.InputJsonValue,
      },
    })
    await tx.roomMember.create({
      data: { appId, roomId: room.id, userId, role: 'host', activeUserKey: userId },
    })
    return { id: room.id, name: room.name }
  })
}

// 房间结束时退回尚未结算的预留积分，保留原有结束房间接口。
export async function cancelMineRound(tx: Prisma.TransactionClient, room: Room) {
  const state = storedState(room)
  if (!state || state.settled) return
  for (const prediction of [...state.predictions].sort((a, b) => a.userId.localeCompare(b.userId))) {
    const externalId = `mine-party:${state.id}:${prediction.userId}`
    if (await tx.userRecord.findUnique({ where: { appId_externalId: { appId: room.appId, externalId } } }))
      continue
    await creditMinePoints(tx, room.appId, prediction.userId, prediction.stake)
    await tx.userRecord.create({
      data: {
        appId: room.appId,
        userId: prediction.userId,
        externalId,
        recordType: 'mine-party-settlement',
        title: 'Mine Party cancelled',
        payload: {
          roundId: state.id,
          roomId: room.id,
          outcome: 'cancelled',
          delta: 0,
          refunded: prediction.stake,
        },
      },
    })
  }
  state.settled = true
  await saveState(tx, room, state)
}

// 注销参与者时移除未完成局中的引用，避免后续结算读取已删除用户。
export async function removeMineParticipant(tx: Prisma.TransactionClient, room: Room, userId: string) {
  const state = storedState(room)
  if (!state) return
  state.predictions = state.predictions.filter((prediction) => prediction.userId !== userId)
  await saveState(tx, room, state)
}

export function startMinePartyClock(logError: (error: unknown) => void) {
  let busy = false
  const timer = setInterval(async () => {
    if (busy) return
    busy = true
    try {
      const rooms = await prisma.room.findMany({
        where: { status: 'active', deletedAt: null, OR: [
          { topic: { equals: 'Mine Party' } },
          { settings: { path: '$._roomKind', equals: 'mine-party' } },
        ] },
      })
      for (const room of rooms) {
        if (!isMineRoom(room)) continue
        const saved = storedState(room)
        if (!saved || saved.mode !== 'demo') continue
        // 没有观众时不循环产生新局；已预留积分的当前局仍推进到结算。
        if (
          saved.phase === 'result' &&
          !(await prisma.roomMember.count({
            where: { roomId: room.id, appId: room.appId, leftAt: null, role: { not: 'host' } },
          }))
        )
          continue
        await prisma.$transaction(
          async (tx) => {
            const locked = await lockRoom(tx, room.appId, room.id)
            const state = storedState(locked)
            if (state) {
              const finished = state.phase === 'result' && state.settled
              const next = await advance(tx, locked, state, Date.now())
              if (!finished || next !== state) await saveState(tx, locked, next)
            }
          },
          { timeout: 15000 },
        )
      }
    } catch (error) {
      logError(error)
    } finally {
      busy = false
    }
  }, 1000)
  timer.unref()
  return () => clearInterval(timer)
}

export async function updateMineMemberRole(
  tx: Prisma.TransactionClient,
  room: Room,
  memberId: string,
  userId: string,
  role: 'speaker' | 'listener',
) {
  const state = storedState(room)
  if (state) {
    if (state.phase !== 'intro' || (state.startsAt !== null && Date.now() >= state.startsAt))
      badRequest('本局预测已截止，下一局开始前才可换边')
    const prediction = state.predictions.find((item) => item.userId === userId)
    if (prediction && role === 'speaker') prediction.choice = 'win'
    if (prediction && role === 'listener') {
      await creditMinePoints(tx, room.appId, userId, prediction.stake)
      state.predictions = state.predictions.filter((item) => item.userId !== userId)
    }
    await saveState(tx, room, state)
  }
  await tx.roomMember.update({ where: { id: memberId }, data: { role, handRaisedAt: null } })
}

// 用户主动关闭结果后才确认已读，避免后台切换或跨局轮询丢失结算弹窗。
export async function dismissMineResult(appId: string, roomId: string, userId: string, roundId: string) {
  const record = await prisma.userRecord.findUnique({
    where: { appId_externalId: { appId, externalId: `mine-party:${roundId}:${userId}` } },
  })
  if (!record || record.userId !== userId || roomSettings(record.payload).roomId !== roomId)
    notFound('本局结算不存在')
  await prisma.userRecord.update({
    where: { id: record.id },
    data: { payload: { ...roomSettings(record.payload), dismissedAt: Date.now() } as Prisma.InputJsonValue },
  })
  return minePartyState(appId, roomId, userId)
}
