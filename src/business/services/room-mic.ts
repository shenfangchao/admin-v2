import { readOptions } from '../../module-options.js'
import type { Prisma } from '@prisma/client'
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js'
import { prisma } from '../lib/prisma.js'
import { isMineRoom } from './mine-party.js'
import { publish } from './realtime-events.js'

type Tx = Prisma.TransactionClient

// 创建时保存本房间上限，未配置的应用保持原有规则。
export async function roomMicLimit(tx: Tx, appId: string) {
  const config = await tx.appSetting.findUnique({ where: { appId_key: { appId, key: 'room_mic' } } })
  if (!config) return null
  const limit = (config.value as { limit?: number } | null)?.limit
  if (limit === 0) return null
  if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1 || limit > 2147483647)
    badRequest('麦位数量配置无效')
  return limit
}

export async function lockLiveRoom(tx: Tx, appId: string, roomId: string) {
  await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${roomId} AND app_id = ${appId} FOR UPDATE`
  const room = await tx.room.findFirst({ where: { appId, id: roomId, deletedAt: null } })
  if (!room) notFound('房间不存在')
  if (room.status !== 'active') badRequest('房间已结束', [{ reason: 'ROOM_ENDED' }])
  if (room.micLimit && room.activeHostKey) {
    const expired = await tx.roomMember.findFirst({
      where: { appId, roomId, userId: room.hostId, leftAt: null, presenceUntil: { lte: new Date() } },
      select: { id: true },
    })
    if (expired) throw new AppError(409, 'ROOM_HOST_EXPIRED', '房主已离线，房间正在关闭')
  }
  return room
}

type MicAction = 'raise' | 'cancel' | 'reject' | 'approve' | 'release' | 'mute'

export async function changeMic(
  appId: string,
  roomId: string,
  actor: string,
  userId: string,
  action: MicAction,
  input?: { seatNumber?: number; muted?: boolean },
) {
  const data = await prisma.$transaction(async (tx) => {
    // 和结束房间、退出共用房间锁，两个审批不能同时占用最后一个麦位。
    const room = await lockLiveRoom(tx, appId, roomId)
    if (isMineRoom(room) && !room.micLimit) badRequest('Mine Party 请使用游戏选边接口')
    if (room.scheduledAt && room.scheduledAt.getTime() > Date.now()) badRequest('语聊房尚未开启')
    if (action === 'approve' || action === 'reject' || (action === 'release' && actor !== userId)) {
      if (room.hostId !== actor) forbidden('只有房主可以管理他人麦位')
    } else if (actor !== userId) forbidden('只能操作自己的麦位')
    const member = await tx.roomMember.findFirst({ where: { appId, roomId, userId, leftAt: null } })
    if (!member || (member.presenceUntil && member.presenceUntil.getTime() <= Date.now()))
      notFound('房间成员不存在')
    const update = (values: Prisma.RoomMemberUpdateInput) =>
      tx.roomMember.update({
        where: { id: member.id, leftAt: null },
        data: values,
        select: {
          userId: true,
          role: true,
          muted: true,
          seatNumber: true,
          requestedSeatNumber: true,
          handRaisedAt: true,
        },
      })
    if (action === 'mute') {
      if (member.role !== 'host' && member.role !== 'speaker') forbidden('只有麦上成员可以开关麦克风')
      if (typeof input?.muted !== 'boolean') badRequest('muted 必须是布尔值')
      return update({ muted: input.muted })
    }
    if (action === 'cancel' || action === 'reject')
      return update({ handRaisedAt: null, requestedSeatNumber: null })
    if (member.role === 'host') badRequest('房主固定在麦上')
    if (action === 'release')
      return update({
        role: 'listener',
        seatNumber: null,
        requestedSeatNumber: null,
        handRaisedAt: null,
        muted: true,
      })
    if (action === 'raise' && member.role === 'speaker') badRequest('当前用户已在麦上')
    if (action === 'approve') {
      if (member.role === 'speaker') return update({ handRaisedAt: null })
      if (!member.handRaisedAt) badRequest('用户尚未举手')
    }

    let seat = action === 'raise' ? input?.seatNumber : member.requestedSeatNumber
    if (room.micLimit) {
      const limit = room.micLimit
      if (seat != null && (!Number.isInteger(seat) || seat < 2 || seat > limit))
        badRequest('麦位编号超出范围')
      const occupied = await tx.roomMember.findMany({
        where: { appId, roomId, leftAt: null, role: 'speaker' },
        select: { seatNumber: true },
      })
      if (occupied.length >= limit - 1) throw new AppError(409, 'MIC_FULL', '麦位已满，可以继续旁听')
      const taken = new Set(occupied.map((row) => row.seatNumber))
      if (seat == null) {
        seat = 2
        while (taken.has(seat)) seat++
      }
      if (taken.has(seat)) throw new AppError(409, 'SEAT_TAKEN', '该麦位已被占用')
    } else if (seat != null) badRequest('该房间不支持指定麦位')
    if (action === 'raise')
      return update({ handRaisedAt: member.handRaisedAt ?? new Date(), requestedSeatNumber: seat ?? null })

    const result = await update({
      role: 'speaker',
      seatNumber: seat ?? null,
      muted: room.micLimit ? (await readOptions(tx, appId)).muted : member.muted,
      requestedSeatNumber: null,
      handRaisedAt: null,
    })
    if (seat != null) {
      // 举手不锁座，同一座位只通过一人，其余申请人可重新选座。
      await tx.roomMember.updateMany({
        where: { appId, roomId, leftAt: null, requestedSeatNumber: seat },
        data: { requestedSeatNumber: null, handRaisedAt: null },
      })
    }
    return result
  })
  publish({ appId, actor, channel: 'rooms', type: 'room.mic.updated', data: { roomId, userId, action } })
  return { data: { ...data, raised: !!data.handRaisedAt }, meta: {} }
}
