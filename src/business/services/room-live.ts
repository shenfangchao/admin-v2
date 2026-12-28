import type { FastifyInstance } from 'fastify'
import type { Prisma, Room } from '@prisma/client'
import agora from 'agora-token/src/AccessToken2.js'
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js'
import { jsonObject } from '../lib/http.js'
import { prisma } from '../lib/prisma.js'
import { cancelMineRound } from './mine-party.js'
import { publish, stage } from './realtime-events.js'
import { lockLiveRoom } from './room-mic.js'
import { rtcCredentials } from './video-settings.js'

type Tx = Prisma.TransactionClient
export const heartbeatSeconds = 15

export function presenceUntil(host: boolean) {
  return new Date(Date.now() + (host ? 120_000 : 60_000))
}

export async function roomOptions(db: Tx, appId: string) {
  const row = await db.appSetting.findUnique({ where: { appId_key: { appId, key: 'room_runtime' } } })
  const value = jsonObject(row?.value)
  return { rtcEnabled: value.rtcEnabled === true, version: row?.updatedAt.toISOString() ?? 'new' }
}

export async function closeRoom(tx: Tx, room: Room, now: Date) {
  const where = { appId: room.appId, roomId: room.id, leftAt: null }
  const participants = await tx.roomMember.findMany({ where, select: { userId: true } })
  await cancelMineRound(tx, room)
  const ended = await tx.room.update({
    where: { id: room.id },
    data: { activeHostKey: null, status: 'ended', endedAt: now },
  })
  await tx.roomMember.updateMany({
    where,
    data: {
      activeUserKey: null,
      leftAt: now,
      presenceUntil: null,
      handRaisedAt: null,
      seatNumber: null,
      requestedSeatNumber: null,
      muted: true,
    },
  })
  await tx.roomReservation.updateMany({
    where: { appId: room.appId, roomId: room.id, status: 'reserved' },
    data: { status: 'cancelled', cancelledAt: now },
  })
  return { ended, users: participants.map((row) => row.userId) }
}

export async function leaveRoomsOnDeletion(tx: Tx, appId: string, userId: string) {
  const rooms = await tx.room.findMany({
    where: {
      appId, status: 'active', deletedAt: null,
      OR: [{ hostId: userId }, { roomMemberByRoomId: { some: { userId, leftAt: null } } }],
    },
    select: { id: true },
    orderBy: { id: 'asc' },
  })
  for (const { id: roomId } of rooms) {
    await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} AND app_id = ${appId} FOR UPDATE`
    const room = await tx.room.findFirst({ where: { id: roomId, appId, status: 'active', deletedAt: null } })
    if (!room) continue
    if (room.hostId === userId) {
      const { users } = await closeRoom(tx, room, new Date())
      stage(tx, {
        appId, channel: 'rooms', type: 'room.ended', users: users.filter((id) => id !== userId),
        data: { roomId, reason: 'host_deleted' },
      })
    } else {
      const left = await tx.roomMember.deleteMany({ where: { appId, roomId, userId, leftAt: null } })
      if (left.count) stage(tx, {
        appId, channel: 'rooms', type: 'room.members.updated',
        data: { roomId, action: 'left', userId },
      })
    }
  }
}

export async function expireRoomMembers(now = new Date()) {
  const expired = await prisma.roomMember.findMany({
    where: {
      leftAt: null,
      presenceUntil: { lte: now },
      roomIdRelation: { status: 'active', deletedAt: null },
    },
    orderBy: { presenceUntil: 'asc' },
    select: { appId: true, roomId: true },
    take: 200,
  })
  const rooms = new Map(expired.map((row) => [row.roomId, row.appId]))
  for (const [roomId, appId] of rooms) {
    const change = await prisma.$transaction(async (tx) => {
      // 与心跳、审批、关房互斥。候选列表中的用户可能已经续期。
      await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} AND app_id = ${appId} FOR UPDATE`
      const room = await tx.room.findFirst({
        where: { appId, id: roomId, status: 'active', deletedAt: null },
      })
      if (!room) return
      const where = { appId, roomId, leftAt: null, presenceUntil: { lte: now } }
      const host = await tx.roomMember.findFirst({ where: { ...where, userId: room.hostId } })
      if (host) return closeRoom(tx, room, now)
      const left = await tx.roomMember.updateMany({
        where,
        data: {
          // 仅超时清理保留原到期时间，恢复时与加入时间、离开时间一同校验。
          leftAt: now,
          activeUserKey: null,
          seatNumber: null,
          requestedSeatNumber: null,
          handRaisedAt: null,
          muted: true,
          role: 'listener',
        },
      })
      if (left.count) return { users: undefined }
    })
    if (change)
      publish({
        appId,
        channel: 'rooms',
        type: change.users ? 'room.ended' : 'room.members.updated',
        users: change.users,
        data: { roomId, reason: change.users ? 'host_timeout' : 'member_timeout' },
      })
  }
}

export function installRoomPresence(app: FastifyInstance) {
  let timer: NodeJS.Timeout | undefined
  let pending: Promise<void> | undefined
  app.addHook('onListen', async () => {
    if (process.env.NODE_ENV === 'test') return
    const sweep = () => {
      if (pending) return
      pending = expireRoomMembers()
        .catch((err) => app.log.error({ err }, '房间在线状态清理失败'))
        .finally(() => {
          pending = undefined
        })
    }
    sweep()
    timer = setInterval(sweep, 5000)
    timer.unref()
  })
  app.addHook('preClose', async () => {
    clearInterval(timer)
    await pending
  })
}

export async function roomSession(appId: string, roomId: string, userId: string, issueToken: boolean, listenOnly = false) {
  return prisma.$transaction(async (tx) => {
    const room = await lockLiveRoom(tx, appId, roomId)
    if (listenOnly && room.isPaid) forbidden('游客仅可收听免费房间')
    if (!room.micLimit || !room.activeHostKey) badRequest('实时语聊房未开启')
    const member = await tx.roomMember.findFirst({ where: { appId, roomId, userId, leftAt: null } })
    if (!member) notFound('请先加入房间')
    if (member.presenceUntil && member.presenceUntil.getTime() <= Date.now())
      throw new AppError(409, 'ROOM_MEMBER_EXPIRED', '已离线，请重新进入房间')
    const until = presenceUntil(room.hostId === userId)
    await tx.roomMember.update({ where: { id: member.id, leftAt: null }, data: { presenceUntil: until } })
    const state = {
      roomId,
      userId,
      role: member.role,
      seatNumber: member.seatNumber,
      muted: member.muted,
      heartbeatSeconds,
      presenceUntil: until,
    }
    if (!issueToken) return state
    const options = await roomOptions(tx, appId)
    if (!options.rtcEnabled) forbidden('当前应用未开启语聊房 RTC')
    const credentials = rtcCredentials()
    if (!credentials.ready) throw new AppError(503, 'RTC_NOT_READY', '声网凭证未配置')
    const canPublish =
      !listenOnly &&
      !member.muted &&
      member.seatNumber !== null &&
      (member.role === 'speaker' || (member.role === 'host' && room.hostId === userId))
    const channelName = 'room_' + roomId
    const expiresIn = 60
    // 用户身份与麦位只取自服务端，听众不授予任何发布权限。
    const token = new agora.AccessToken2(credentials.appId, credentials.certificate, 0, expiresIn)
    const rtc = new agora.ServiceRtc(channelName, userId)
    rtc.add_privilege(agora.ServiceRtc.kPrivilegeJoinChannel, expiresIn)
    if (canPublish) rtc.add_privilege(agora.ServiceRtc.kPrivilegePublishAudioStream, expiresIn)
    token.add_service(rtc)
    const signed = token.build()
    if (!signed) throw new AppError(503, 'RTC_TOKEN_FAILED', '语音凭证签发失败')
    return {
      ...state,
      agoraAppId: credentials.appId,
      channelName,
      userAccount: userId,
      canPublish,
      token: signed,
      expiresIn,
      renewAfter: 30,
    }
  })
}
