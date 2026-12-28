import {
  roomOptions,
  roomSession,
  installRoomPresence,
  presenceUntil,
  closeRoom,
  heartbeatSeconds,
} from '../services/room-live.js'
import { changeMic, lockLiveRoom, roomMicLimit } from '../services/room-mic.js'
import { publish } from '../services/realtime-events.js'
import { socialTransaction, lockActiveUsers, requireFriends } from '../services/social-common.js'
import {
  directConversation,
  sendDirectMessage,
  presentDirectMessage,
  visibleMessageFilter,
  type MessageInput,
} from '../services/direct-messages.js'
import { messageCursor, readMessageCursor } from '../services/message-cursor.js'
import { MINE_STATE_KEY, publicRoomSettings, roomSettings, roomKind } from '../services/mine-party.js'
import type { FastifyInstance } from 'fastify'
import { Prisma } from '@prisma/client'
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js'
import { jsonObject, pageMeta, pagination, stringArray } from '../lib/http.js'
import { prisma } from '../lib/prisma.js'
import { equippedAvatarFrame, equippedAvatarFrames } from '../services/shop.js'
import { publicUser } from '../lib/dto.js'
import { blockedUserIds, hasUserBlock } from '../services/user-blocks.js'
import { findOrderedRooms } from '../services/room-order.js'
import { validateRoomTags } from '../services/room-topics.js'
import { ensureRoomAccessPass } from '../services/room-access.js'
import { createNotification } from '../services/notifications.js'

interface RoomBody {
  name?: string
  topic?: string | null
  tags?: unknown
  description?: string | null
  coverUrl?: string | null
  audioMediaId?: string | null
  discoverItemId?: string
  isPaid?: boolean
  price?: number
  currency?: string
  scheduledAt?: string | null
  sortOrder?: number | null
  settings?: unknown
}

export default async function roomRoutes(app: FastifyInstance) {
  installRoomPresence(app)
  for (const action of ['heartbeat', 'rtc-token']) {
    app.post<{ Params: { id: string } }>(
      '/rooms/:id/' + action,
      { preHandler: app.requireUser },
      async (req, reply) => {
        reply.header('Cache-Control', 'no-store')
        const data = await roomSession(
          req.appContext.id,
          req.params.id,
          req.currentUser!.id,
          action === 'rtc-token',
          req.guestPreview,
        )
        return { data, meta: {} }
      },
    )
  }
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/rooms',
    { preHandler: app.optionalUser },
    async (request) => {
      const { page, pageSize, skip } = pagination(request.query)
      const discoverItemId = request.query.discoverItemId?.trim()
      const hostId = request.query.hostId?.trim()
      const excludedHostIds = request.currentUser
        ? await blockedUserIds(request.appContext.id, request.currentUser.id)
        : []
      const q = request.query.q?.trim()
      const topics = request.query.topics
        ?.split(',')
        .map((topic) => topic.trim())
        .filter(Boolean)
      const where: Prisma.RoomWhereInput = {
        NOT: { status: 'practice' },
        appId: request.appContext.id,
        deletedAt: null,
        ...(q ? { OR: [{ name: { contains: q } }, { topic: { contains: q } }] } : {}),
        ...(topics?.length ? { topic: { in: topics } } : {}),
        ...roomHostFilter(hostId, excludedHostIds),
        ...(discoverItemId ? { discoverItemId } : {}),
        ...(request.query.status ? { status: request.query.status } : {}),
      }
      if (request.query.liveOnly === 'true') {
        const now = new Date()
        where.status = 'active'
        where.activeHostKey = { not: null }
        where.hostIdRelation = { status: 'active', deletedAt: null }
        where.roomMemberByRoomId = {
          some: { role: 'host', leftAt: null, presenceUntil: { gt: now } },
        }
        // 开播条件和搜索条件同时生效，分页前排除未开始的预约。
        where.AND = { OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }] }
      }
      const [rooms, total] = await Promise.all([
        findOrderedRooms(where, skip, pageSize),
        prisma.room.count({ where }),
      ])
      const enriched = await attachRoomReservationState(request.appContext.id, rooms, request.currentUser?.id)
      const options = await roomOptions(prisma, request.appContext.id)
      return {
        data: enriched.map(roomResponse),
        meta: {
          ...pageMeta(page, pageSize, total),
          rtcEnabled: options.rtcEnabled,
          heartbeatSeconds,
        },
      }
    },
  )

  app.post<{ Body: RoomBody }>('/rooms', { preHandler: app.requireUser }, async (request, reply) => {
    const name = request.body?.name?.trim()
    if (!name) badRequest('房间名称不能为空')
    if (request.body.isPaid && (!Number.isFinite(request.body.price) || (request.body.price ?? 0) <= 0))
      badRequest('收费语聊房的价格必须大于 0')
    if (request.body.discoverItemId) {
      const item = await prisma.discoverItem.findFirst({
        where: {
          appId: request.appContext.id,
          id: request.body.discoverItemId,
          kind: { in: ['activity', 'event'] },
          deletedAt: null,
        },
      })
      if (!item) badRequest('关联活动不存在或不属于当前 App')
    }
    const audio = request.body.audioMediaId
      ? await roomAudioMedia(request.appContext.id, request.body.audioMediaId, request.currentUser!.id)
      : null

    const tags = await validateRoomTags(request.appContext.id, request.body.tags)
    const settings = publicRoomSettings(request.body.settings)
    const guestUserIds = [...new Set(stringArray(settings.guestUserIDs))].filter(
      (userId) => userId !== request.currentUser!.id,
    )
    if (guestUserIds.length > 20) badRequest('单个活动最多邀请 20 位嘉宾')
    if (guestUserIds.length) {
      const [guestUsers, followRelations] = await Promise.all([
        prisma.user.findMany({
          where: {
            appId: request.appContext.id,
            id: { in: guestUserIds },
            status: 'active',
            deletedAt: null,
          },
          select: { id: true },
        }),
        prisma.userFollow.findMany({
          where: {
            appId: request.appContext.id,
            OR: [
              { followerId: request.currentUser!.id, followingId: { in: guestUserIds } },
              { followerId: { in: guestUserIds }, followingId: request.currentUser!.id },
            ],
          },
          select: { followerId: true, followingId: true },
        }),
      ])
      const mutualGuestIds = new Set(
        guestUserIds.filter(
          (userId) =>
            followRelations.some(
              (item) => item.followerId === request.currentUser!.id && item.followingId === userId,
            ) &&
            followRelations.some(
              (item) => item.followerId === userId && item.followingId === request.currentUser!.id,
            ),
        ),
      )
      if (guestUsers.length !== guestUserIds.length || mutualGuestIds.size !== guestUserIds.length) {
        badRequest('只能邀请互相关注的用户')
      }
    }
    const scheduledAt = optionalRoomDate(request.body.scheduledAt)
    const startsImmediately = !scheduledAt || scheduledAt.getTime() <= Date.now()
    if (startsImmediately) await ensureUserHasNoActiveRoom(request.appContext.id, request.currentUser!.id)
    const room = await singleRoomConstraint(() =>
      prisma.$transaction(async (tx) => {
        await lockActiveUsers(tx, request.appContext.id, [request.currentUser!.id])
        const micLimit = await roomMicLimit(tx, request.appContext.id)
        const created = await tx.room.create({
          data: {
            appId: request.appContext.id,
            hostId: request.currentUser!.id,
            micLimit,
            activeHostKey: startsImmediately ? request.currentUser!.id : null,
            name,
            topic: optionalRoomTopic(request.body.topic),
            tags,
            description: request.body.description,
            coverUrl: request.body.coverUrl,
            audioMediaId: audio?.id,
            audioUrl: audio?.publicUrl,
            discoverItemId: request.body.discoverItemId,
            isPaid: request.body.isPaid ?? false,
            price: request.body.isPaid ? request.body.price! : 0,
            currency: request.body.currency?.trim() || 'COIN',
            scheduledAt,
            sortOrder: optionalRoomSortOrder(request.body.sortOrder),
            settings: { ...settings, _roomKind: 'standard', guestUserIDs: guestUserIds } as Prisma.InputJsonValue,
          },
        })
        await tx.roomMember.create({
          data: {
            appId: request.appContext.id,
            roomId: created.id,
            userId: request.currentUser!.id,
            activeUserKey: startsImmediately ? request.currentUser!.id : null,
            role: 'host',
            presenceUntil: micLimit && startsImmediately ? presenceUntil(true) : null,
            seatNumber: micLimit && startsImmediately ? 1 : null,
            muted: !!micLimit && request.tenant.options.muted,
            ...(startsImmediately ? {} : { leftAt: new Date() }),
          },
        })
        if (created.isPaid && guestUserIds.length) {
          await tx.roomAccessPass.createMany({
            data: guestUserIds.map((userId) => ({
              appId: request.appContext.id,
              roomId: created.id,
              userId,
              source: 'invitation',
              amountPaid: 0,
              currency: created.currency,
            })),
          })
        }
        return created
      }),
    )
    return reply.code(201).send({ data: roomResponse(room), meta: {} })
  })

  app.get<{ Params: { id: string }; Querystring: { includeRuntime?: string } }>('/rooms/:id', { preHandler: app.optionalUser }, async (request) => {
    const room = await getRoom(request.appContext.id, request.params.id)
    if (request.guestPreview) {
      if (room.isPaid || room.status !== 'active') forbidden('游客仅可收听免费房间')
      await activeRoomMember(room.appId, room.id, request.currentUser!.id)
    }
    if (
      request.currentUser &&
      (await hasUserBlock(request.appContext.id, request.currentUser.id, room.hostId))
    )
      forbidden('存在拉黑关系，无法查看语聊房')
    const members = await prisma.roomMember.findMany({
      where: { appId: request.appContext.id, roomId: room.id, leftAt: null },
    })
    const visibleIds = members.filter((m) => m.role !== 'listener' || m.handRaisedAt).map((m) => m.userId)
    const [profiles, frames] = await Promise.all([
      prisma.user.findMany({
        where: { appId: room.appId, id: { in: visibleIds }, deletedAt: null, status: 'active' },
        select: { id: true, displayName: true, username: true, avatarUrl: true },
      }),
      equippedAvatarFrames(room.appId, visibleIds),
    ])
    const profileMap = new Map(
      profiles.map((user) => [user.id, { ...user, avatarFrame: frames.get(user.id) ?? null }]),
    )
    const [enriched] = await attachRoomReservationState(
      request.appContext.id,
      [room],
      request.currentUser?.id,
    )
    const rows = members.map((member) => ({
      ...roomMemberResponse(member),
      user: profileMap.get(member.userId) ?? null,
    }))
    const runtime = request.query.includeRuntime === 'true' && request.currentUser
      ? await roomOptions(prisma, room.appId) : null
    const mine = rows.find((row) => row.userId === request.currentUser!.id)
    const canReview = room.hostId === request.currentUser!.id
    return {
      data: {
        ...roomResponse(enriched!),
        members: rows,
        viewerMember: mine ?? null,
        ...(runtime ? { runtime: {
          heartbeatSeconds, rtcEnabled: runtime.rtcEnabled,
          textLimit: request.tenant.options.textLimit, reactions: request.tenant.options.reactions,
          muted: request.tenant.options.muted,
        } } : {}),
        pendingMicCount: canReview ? rows.filter((row) => row.handRaisedAt).length : undefined,
      },
      meta: {},
    }
  })

  app.post<{ Params: { roomId: string }; Body: { userId?: string } }>(
    '/rooms/:roomId/invitations',
    { preHandler: app.requireUser },
    async (request, reply) => {
      const appId = request.appContext.id
      const inviterId = request.currentUser!.id
      const inviteeId = request.body?.userId?.trim()
      if (!inviteeId) badRequest('缺少被邀请用户 userId')
      if (inviteeId === inviterId) badRequest('不能邀请自己')
      const room = await getRoom(appId, request.params.roomId)
      if (room.status !== 'active') badRequest('房间已结束', [{ reason: 'ROOM_ENDED' }])
      if (room.hostId !== inviterId) await activeRoomMember(appId, room.id, inviterId)
      const invitee = await prisma.user.findFirst({
        where: { appId, id: inviteeId, status: 'active', deletedAt: null },
      })
      if (!invitee) notFound('被邀请用户不存在')
      if (await hasUserBlock(appId, inviterId, invitee.id)) forbidden('存在拉黑关系，无法邀请')
      const activeMember = await prisma.roomMember.findUnique({
        where: { appId_roomId_userId: { appId, roomId: room.id, userId: invitee.id } },
      })
      if (activeMember && !activeMember.leftAt) badRequest('用户已经在房间中')
      const follows = await prisma.userFollow.findMany({
        where: {
          appId,
          OR: [
            { followerId: inviterId, followingId: invitee.id },
            { followerId: invitee.id, followingId: inviterId },
          ],
        },
        select: { followerId: true, followingId: true },
      })
      if (!hasMutualFollow(follows, inviterId, invitee.id)) badRequest('只能邀请互相关注的用户')
      const pending = await prisma.roomInvitation.findFirst({
        where: { appId, roomId: room.id, inviteeId: invitee.id, status: 'pending' },
      })
      if (pending) return { data: pending, meta: { created: false } }
      const { invitation, notice } = await prisma.$transaction(async (tx) => {
        const created = await tx.roomInvitation.create({
          data: { appId, roomId: room.id, inviterId, inviteeId: invitee.id },
        })
        if (room.isPaid) {
          await tx.roomAccessPass.upsert({
            where: { appId_roomId_userId: { appId, roomId: room.id, userId: invitee.id } },
            create: {
              appId,
              roomId: room.id,
              userId: invitee.id,
              source: 'invitation',
              amountPaid: 0,
              currency: room.currency,
            },
            update: {},
          })
        }
        const notice = await createNotification(tx, {
          appId,
          userId: invitee.id,
          type: 'room_invite',
          title: `${request.currentUser!.displayName} invited you to join a room`,
          body: room.name,
          targetType: 'room',
          targetId: room.id,
          data: { invitationId: created.id },
        })
        return { invitation: created, notice }
      })
      if (notice)
        publish({
          appId,
          channel: 'notifications',
          type: 'notification.created',
          users: [invitee.id],
          actor: inviterId,
          data: {},
        })
      return reply.code(201).send({ data: invitation, meta: { created: true } })
    },
  )

  app.put<{ Params: { id: string } }>(
    '/rooms/:id/reservation',
    { preHandler: app.requireUser },
    async (request) => {
      const room = await getRoom(request.appContext.id, request.params.id)
      if (room.status !== 'active') badRequest('已结束的语聊房不能预约')
      if (room.hostId === request.currentUser!.id) badRequest('房主无需预约自己的语聊房')
      if (!room.scheduledAt || room.scheduledAt.getTime() <= Date.now())
        badRequest('只能预约尚未到开启时间的语聊房')
      if (await hasUserBlock(request.appContext.id, request.currentUser!.id, room.hostId))
        forbidden('存在拉黑关系，无法预约语聊房')
      const result = await prisma.$transaction(async (tx) => {
        const access = await ensureRoomAccessPass(tx, room, request.currentUser!.id, 'reservation')
        const reservation = await tx.roomReservation.upsert({
          where: {
            appId_roomId_userId: {
              appId: request.appContext.id,
              roomId: room.id,
              userId: request.currentUser!.id,
            },
          },
          create: { appId: request.appContext.id, roomId: room.id, userId: request.currentUser!.id },
          update: { status: 'reserved', reservedAt: new Date(), cancelledAt: null },
        })
        return { reservation, access }
      })
      return {
        data: {
          reserved: true,
          reservation: result.reservation,
          charged: result.access.charged,
          hasAccess: Boolean(result.access.pass) || !room.isPaid || room.hostId === request.currentUser!.id,
        },
        meta: {},
      }
    },
  )

  app.delete<{ Params: { id: string } }>(
    '/rooms/:id/reservation',
    { preHandler: app.requireUser },
    async (request) => {
      const room = await getRoom(request.appContext.id, request.params.id)
      const result = await prisma.roomReservation.updateMany({
        where: {
          appId: request.appContext.id,
          roomId: room.id,
          userId: request.currentUser!.id,
          status: 'reserved',
        },
        data: { status: 'cancelled', cancelledAt: new Date() },
      })
      return { data: { reserved: false, cancelled: Boolean(result.count), refunded: false }, meta: {} }
    },
  )

  app.patch<{ Params: { id: string }; Body: RoomBody }>(
    '/rooms/:id',
    { preHandler: app.requireUser },
    async (request) => {
      const room = await getRoom(request.appContext.id, request.params.id)
      if (room.hostId !== request.currentUser!.id) forbidden('只有房主可以修改房间')
      const nextIsPaid = request.body.isPaid ?? room.isPaid
      const nextPrice = request.body.price ?? room.price.toNumber()
      if (nextIsPaid && (!Number.isFinite(nextPrice) || nextPrice <= 0))
        badRequest('收费语聊房的价格必须大于 0')
      const audio =
        request.body.audioMediaId === undefined
          ? undefined
          : request.body.audioMediaId
            ? await roomAudioMedia(request.appContext.id, request.body.audioMediaId, request.currentUser!.id)
            : null
      const tags =
        request.body.tags === undefined
          ? undefined
          : await validateRoomTags(request.appContext.id, request.body.tags)
      const updated = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT id FROM rooms WHERE id = ${room.id} AND app_id = ${room.appId} FOR UPDATE`,
        )
        const current = await tx.room.findUniqueOrThrow({ where: { id: room.id } })
        const currentSettings = roomSettings(current.settings)
        const nextSettings = {
          ...publicRoomSettings(request.body.settings === undefined ? current.settings : request.body.settings),
          _roomKind: roomKind(current),
          ...(currentSettings[MINE_STATE_KEY] ? { [MINE_STATE_KEY]: currentSettings[MINE_STATE_KEY] } : {}),
        }
        return tx.room.update({
          where: { id: room.id },
          data: {
            ...(request.body.name !== undefined ? { name: request.body.name.trim() } : {}),
            ...(request.body.topic !== undefined ? { topic: optionalRoomTopic(request.body.topic) } : {}),
            ...(tags !== undefined ? { tags } : {}),
            ...(request.body.description !== undefined ? { description: request.body.description } : {}),
            ...(request.body.coverUrl !== undefined ? { coverUrl: request.body.coverUrl } : {}),
            ...(audio !== undefined
              ? { audioMediaId: audio?.id ?? null, audioUrl: audio?.publicUrl ?? null }
              : {}),
            ...(request.body.isPaid !== undefined ? { isPaid: request.body.isPaid } : {}),
            ...(request.body.price !== undefined || request.body.isPaid === false
              ? { price: request.body.isPaid === false ? 0 : nextPrice }
              : {}),
            ...(request.body.currency !== undefined
              ? { currency: request.body.currency.trim() || 'COIN' }
              : {}),
            ...(request.body.scheduledAt !== undefined
              ? { scheduledAt: optionalRoomDate(request.body.scheduledAt) }
              : {}),
            ...(request.body.sortOrder !== undefined
              ? { sortOrder: optionalRoomSortOrder(request.body.sortOrder) }
              : {}),
            ...(request.body.settings !== undefined || request.body.topic !== undefined
              ? { settings: nextSettings as Prisma.InputJsonValue }
              : {}),
          },
        })
      })
      return { data: roomResponse(updated), meta: {} }
    },
  )

  app.put<{ Params: { id: string }; Body: { resumeJoinedAt?: string } }>(
    '/rooms/:id/membership',
    { preHandler: app.requireUser },
    async (request) => {
      const room = await getRoom(request.appContext.id, request.params.id)
      if (await hasUserBlock(request.appContext.id, request.currentUser!.id, room.hostId))
        forbidden('存在拉黑关系，无法加入语聊房')
      if (room.status !== 'active') badRequest('房间已结束', [{ reason: 'ROOM_ENDED' }])
      const isHost = room.hostId === request.currentUser!.id
      if (!isHost) ensureRoomStarted(room.scheduledAt)
      await ensureUserHasNoActiveRoom(request.appContext.id, request.currentUser!.id, room.id)
      const result = await singleRoomConstraint(() =>
        prisma.$transaction(async (tx) => {
          await lockActiveUsers(tx, room.appId, [request.currentUser!.id])
          const locked = await lockLiveRoom(tx, room.appId, room.id)
          if (request.guestPreview && (isHost || locked.isPaid)) forbidden('游客仅可收听免费房间')
          if (!isHost) ensureRoomStarted(locked.scheduledAt)
          const existing = await tx.roomMember.findUnique({
            where: {
              appId_roomId_userId: {
                appId: request.appContext.id,
                roomId: room.id,
                userId: request.currentUser!.id,
              },
            },
          })
          const resume = request.body?.resumeJoinedAt
          if (resume !== undefined) {
            // 只恢复当前应用中同一次入房的超时听众，禁止复活已移除成员或触发新扣费。
            if (isHost || !locked.micLimit || locked.isPaid || !existing ||
                existing.joinedAt.toISOString() !== resume || !existing.presenceUntil ||
                (existing.leftAt && existing.presenceUntil > existing.leftAt))
              throw new AppError(409, 'ROOM_RESUME_DENIED', '本次入房已失效，请返回房间列表')
          }
          if (
            existing &&
            !existing.leftAt &&
            (!existing.presenceUntil || existing.presenceUntil.getTime() > Date.now())
          ) {
            if (room.micLimit)
              await tx.roomMember.update({
                where: { id: existing.id, leftAt: null },
                data: { presenceUntil: presenceUntil(isHost) },
              })
            if (isHost && room.activeHostKey !== request.currentUser!.id)
              await tx.room.update({
                where: { id: room.id },
                data: { activeHostKey: request.currentUser!.id },
              })
            return { charged: false, joined: false }
          }
          const access = await ensureRoomAccessPass(tx, locked, request.currentUser!.id, 'membership')
          if (isHost) {
            await tx.room.update({ where: { id: room.id }, data: { activeHostKey: request.currentUser!.id } })
          }
          await tx.roomMember.upsert({
            where: {
              appId_roomId_userId: {
                appId: request.appContext.id,
                roomId: room.id,
                userId: request.currentUser!.id,
              },
            },
            create: {
              appId: request.appContext.id,
              roomId: room.id,
              userId: request.currentUser!.id,
              activeUserKey: request.currentUser!.id,
              role: isHost ? 'host' : 'listener',
              presenceUntil: room.micLimit ? presenceUntil(isHost) : null,
              seatNumber: isHost && room.micLimit ? 1 : null,
              muted: !!room.micLimit && (!isHost || request.tenant.options.muted),
            },
            update: {
              activeUserKey: request.currentUser!.id,
              leftAt: null,
              role: isHost ? 'host' : 'listener',
              presenceUntil: room.micLimit ? presenceUntil(isHost) : null,
              seatNumber: isHost && room.micLimit ? 1 : null,
              requestedSeatNumber: null,
              muted: !!room.micLimit && (!isHost || request.tenant.options.muted),
              joinedAt: new Date(),
              handRaisedAt: null,
            },
          })
          await tx.roomInvitation.updateMany({
            where: {
              appId: request.appContext.id,
              roomId: room.id,
              inviteeId: request.currentUser!.id,
              status: 'pending',
            },
            data: { status: 'accepted', acceptedAt: new Date() },
          })
          return { charged: access.charged, joined: true }
        }),
      )
      if (result.joined)
        publish({
          appId: room.appId,
          actor: request.currentUser!.id,
          channel: 'rooms',
          type: 'room.members.updated',
          data: {
            roomId: room.id,
            action: 'joined',
            userId: request.currentUser!.id,
            displayName: request.currentUser!.displayName,
          },
        })
      return { data: { joined: true, charged: result.charged, hasAccess: true }, meta: {} }
    },
  )

  app.delete<{ Params: { id: string } }>(
    '/rooms/:id/membership',
    { preHandler: app.requireUser },
    async (request) => {
      const room = await getRoom(request.appContext.id, request.params.id)
      if (room.hostId === request.currentUser!.id) badRequest('房主不能退出，请先结束房间')
      const left = await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM rooms WHERE id = ${room.id} AND app_id = ${room.appId} FOR UPDATE`
        const membership = { appId: room.appId, roomId: room.id, userId: request.currentUser!.id }
        await tx.roomMember.updateMany({
          where: { ...membership, leftAt: { not: null }, presenceUntil: { not: null } },
          data: { presenceUntil: null },
        })
        return tx.roomMember.updateMany({
          where: { ...membership, leftAt: null },
          data: {
            activeUserKey: null,
            presenceUntil: null,
            leftAt: new Date(),
            handRaisedAt: null,
            seatNumber: null,
            requestedSeatNumber: null,
            muted: true,
          },
        })
      })
      if (left.count)
        publish({
          appId: room.appId,
          actor: request.currentUser!.id,
          channel: 'rooms',
          type: 'room.members.updated',
          data: { roomId: room.id, action: 'left', userId: request.currentUser!.id },
        })
      return { data: { joined: false }, meta: {} }
    },
  )

  app.put<{ Params: { id: string }; Body: { seatNumber?: number } }>(
    '/rooms/:id/hand-raise',
    { preHandler: app.requireUser },
    async (request) => {
      const userId = request.currentUser!.id
      return changeMic(request.appContext.id, request.params.id, userId, userId, 'raise', request.body)
    },
  )
  app.delete<{ Params: { id: string } }>(
    '/rooms/:id/hand-raise',
    { preHandler: app.requireUser },
    async (request) => {
      const userId = request.currentUser!.id
      return changeMic(request.appContext.id, request.params.id, userId, userId, 'cancel')
    },
  )
  app.put<{ Params: { id: string }; Body: { muted: boolean } }>(
    '/rooms/:id/mic',
    { preHandler: app.requireUser },
    async (request) => {
      const userId = request.currentUser!.id
      return changeMic(request.appContext.id, request.params.id, userId, userId, 'mute', request.body)
    },
  )
  app.put<{ Params: { id: string; userId: string } }>(
    '/rooms/:id/members/:userId/speaker',
    { preHandler: app.requireUser },
    async (req) =>
      changeMic(req.appContext.id, req.params.id, req.currentUser!.id, req.params.userId, 'approve'),
  )
  app.delete<{ Params: { id: string; userId: string } }>(
    '/rooms/:id/members/:userId/speaker',
    { preHandler: app.requireUser },
    async (req) =>
      changeMic(req.appContext.id, req.params.id, req.currentUser!.id, req.params.userId, 'release'),
  )
  app.delete<{ Params: { id: string; userId: string } }>(
    '/rooms/:id/members/:userId/hand-raise',
    { preHandler: app.requireUser },
    async (req) =>
      changeMic(req.appContext.id, req.params.id, req.currentUser!.id, req.params.userId, 'reject'),
  )

  app.post<{ Params: { id: string } }>('/rooms/:id/end', { preHandler: app.requireUser }, async (request) => {
    const room = await getRoom(request.appContext.id, request.params.id)
    if (room.hostId !== request.currentUser!.id) forbidden('只有房主可以结束房间')
    const now = new Date()
    const updated = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw(
        Prisma.sql`SELECT id FROM rooms WHERE id = ${room.id} AND app_id = ${room.appId} FOR UPDATE`,
      )
      const latest = await tx.room.findUniqueOrThrow({ where: { id: room.id } })
      if (latest.status !== 'active') return { ended: latest, users: [] }
      return closeRoom(tx, latest, now)
    })
    if (updated.users.length)
      publish({
        appId: room.appId,
        channel: 'rooms',
        type: 'room.ended',
        users: updated.users,
        data: { roomId: room.id },
      })
    return { data: roomResponse(updated.ended), meta: {} }
  })

  app.get<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>(
    '/rooms/:id/messages',
    { preHandler: app.optionalUser },
    async (request) => {
      const room = await getRoom(request.appContext.id, request.params.id)
      if (request.guestPreview && (room.isPaid || room.status !== 'active')) forbidden('游客仅可收听免费房间')
      if (room.micLimit || request.guestPreview) {
        if (!request.currentUser) forbidden('请登录')
        await activeRoomMember(room.appId, room.id, request.currentUser.id)
      }
      const take = Math.min(100, Math.max(1, Math.trunc(Number(request.query.limit) || 50)))
      if (request.query.before && request.query.after) badRequest('不能同时指定 before 和 after')
      const after = readMessageCursor(request.query.after)
      const before = readMessageCursor(request.query.before)
      const descending = !!before || (!after && request.query.recent === 'true')
      const excludedSenderIds = request.currentUser
        ? await blockedUserIds(request.appContext.id, request.currentUser.id)
        : []
      const messages = await prisma.roomMessage.findMany({
        where: {
          appId: request.appContext.id,
          roomId: request.params.id,
          deletedAt: null,
          ...(excludedSenderIds.length ? { senderId: { notIn: excludedSenderIds } } : {}),
          ...(before ? {
            OR: [
              { sentAt: { lt: before.date } },
              ...(before.id ? [{ sentAt: before.date, id: { lt: before.id } }] : []),
            ],
          } : after ? {
            OR: [
              { sentAt: { gt: after.date } },
              ...(after.id ? [{ sentAt: after.date, id: { gt: after.id } }] : []),
            ],
          } : {}),
        },
        orderBy: [{ sentAt: descending ? 'desc' : 'asc' }, { id: descending ? 'desc' : 'asc' }],
        take: take + 1,
      })
      const hasMore = messages.length > take
      if (hasMore) messages.pop()
      if (descending) messages.reverse()
      const senders = messages.length
        ? await prisma.user.findMany({
            where: {
              appId: request.appContext.id,
              id: { in: [...new Set(messages.map((message) => message.senderId))] },
              deletedAt: null,
            },
          })
        : []
      const frames = await equippedAvatarFrames(
        request.appContext.id,
        senders.map((sender) => sender.id),
      )
      const senderMap = new Map(
        senders.map((sender) => [
          sender.id,
          { ...publicUser(sender), avatarFrame: frames.get(sender.id) ?? null },
        ]),
      )
      return {
        data: messages.map((message) => ({ ...message, sender: senderMap.get(message.senderId) ?? null })),
        meta: {
          hasMore,
          nextBefore: messages.length ? messageCursor(messages[0]!) : null,
          nextAfter: messages.at(-1)?.sentAt ?? null,
          nextAfterCursor: messages.length ? messageCursor(messages.at(-1)!) : null,
        },
      }
    },
  )

  app.post<{ Params: { id: string }; Body: { body?: string; externalId?: string; attributes?: unknown } }>(
    '/rooms/:id/messages',
    { preHandler: app.requireUser },
    async (request, reply) => {
      const appId = request.appContext.id
      const roomId = request.params.id
      const senderId = request.currentUser!.id
      const text = request.body?.body
      if (typeof text !== 'string' || !text.trim()) badRequest('消息内容不能为空')
      if (text.trim().length > 5000) badRequest('消息内容不能超过 5000 个字符')
      if (request.body.externalId !== undefined && typeof request.body.externalId !== 'string')
        badRequest('externalId 必须是字符串')
      const externalId = request.body.externalId?.trim() || undefined
      if (externalId && externalId.length > 191) badRequest('externalId 不能超过 191 个字符')
      const { message, created } = await prisma.$transaction(async (tx) => {
        const room = await lockLiveRoom(tx, appId, roomId)
        if (room.hostId !== senderId) ensureRoomStarted(room.scheduledAt)
        const membership = await tx.roomMember.findFirst({
          where: { appId, roomId, userId: senderId, leftAt: null },
        })
        if (!membership || (membership.presenceUntil && membership.presenceUntil.getTime() <= Date.now()))
          forbidden('只有当前房间成员可以发送消息')
        const attributes = jsonObject(request.body.attributes)
        if (room.micLimit) {
          const type = attributes.type ?? 'text'
          if (type !== 'text' && type !== 'reaction') badRequest('房间只支持文字和表情')
          if (type === 'reaction' && !request.tenant.options.reactions.includes(text.trim()))
            badRequest('不支持该表情')
          if (type === 'text' && Array.from(new Intl.Segmenter().segment(text.trim())).length > request.tenant.options.textLimit)
            badRequest(`房间文字最多 ${request.tenant.options.textLimit} 字`)
          attributes.type = type
        }
        if (externalId) {
          const exists = await tx.roomMessage.findUnique({
            where: { appId_externalId: { appId, externalId } },
          })
          if (exists) {
            if (exists.roomId !== roomId || exists.senderId !== senderId)
              badRequest('externalId 已被其他房间消息使用')
            return { message: exists, created: false }
          }
        }
        const message = await tx.roomMessage.create({
          data: {
            appId,
            externalId,
            roomId,
            senderId,
            body: text.trim(),
            attributes: attributes as Prisma.InputJsonValue,
          },
        })
        return { message, created: true }
      })
      if (created)
        publish({
          appId,
          actor: senderId,
          channel: 'rooms',
          type: 'room.message.created',
          data: { roomId, messageId: message.id },
        })
      const sender = {
        ...publicUser(request.currentUser!),
        avatarFrame: await equippedAvatarFrame(appId, senderId),
      }
      return reply.code(created ? 201 : 200).send({ data: { ...message, sender }, meta: { created } })
    },
  )

  app.get<{ Querystring: { includeState?: string; source?: string; conversationId?: string } }>(
    '/conversations',
    { preHandler: app.requireUser },
    async (request) => {
      if (request.query.includeState !== undefined && !['true', 'false'].includes(request.query.includeState))
        badRequest('includeState 只允许 true 或 false')
      if (request.query.source !== undefined && !['direct', 'bottle', 'all'].includes(request.query.source))
        badRequest('来源参数不正确')
      const { conversationId } = request.query
      if (conversationId !== undefined &&
          (typeof conversationId !== 'string' || !conversationId.trim() || conversationId.length > 36))
        badRequest('会话编号无效')
      const scope = { appId: request.appContext.id, userId: request.currentUser!.id, conversationId }
      const memberships = await prisma.conversationMember.findMany({ where: scope })
      const states = await prisma.conversationState.findMany({ where: scope })
      const conversationIds = memberships
        .map((item) => item.conversationId)
        .filter((id) => !states.some((state) => state.conversationId === id && state.hiddenAt))
      const excludedUserIds = await blockedUserIds(request.appContext.id, request.currentUser!.id)
      const excludedMemberships =
        excludedUserIds.length && conversationIds.length
          ? await prisma.conversationMember.findMany({
              where: {
                appId: request.appContext.id,
                conversationId: { in: conversationIds },
                userId: { in: excludedUserIds },
              },
              select: { conversationId: true },
            })
          : []
      const excludedConversationIds = [...new Set(excludedMemberships.map((item) => item.conversationId))]
      const bottlesEnabled = request.tenant.features.includes('bottles')
      const conversations = await prisma.conversation.findMany({
        where: {
          appId: request.appContext.id,
          ...(request.guestPreview ? { type: 'direct' } : request.query.source && request.query.source !== 'all'
            ? { type: request.query.source }
            : request.query.source === 'all'
              ? {}
              : { type: { not: 'bottle' } }),
          id: {
            in: conversationIds,
            ...(excludedConversationIds.length ? { notIn: excludedConversationIds } : {}),
          },
          deletedAt: null,
          OR: [
            { type: { not: 'bottle' } },
            ...(bottlesEnabled
              ? [
                  {
                    type: 'bottle',
                    driftBottle: {
                      is: {
                        appId: request.appContext.id,
                        status: 'picked',
                        OR: [{ userId: request.currentUser!.id }, { pickerId: request.currentUser!.id }],
                      },
                    },
                  },
                ]
              : []),
          ],
        },
        orderBy: { lastMessageAt: 'desc' },
      })
      const lastMessages = await Promise.all(
        conversations.map((conversation) =>
          prisma.directMessage.findFirst({
            where: {
              appId: request.appContext.id,
              conversationId: conversation.id,
              deletedAt: null,
              ...visibleMessageFilter(states.find((state) => state.conversationId === conversation.id)),
            },
            orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
          }),
        ),
      )
      const members = await conversationMembers(
        request.appContext.id,
        conversations.map((row) => row.id),
      )
      const unreadCounts =
        request.query.includeState === 'true'
          ? await Promise.all(
              conversations.map((conversation) => {
                const member = memberships.find((item) => item.conversationId === conversation.id)!
                return prisma.directMessage.count({
                  where: {
                    appId: request.appContext.id,
                    conversationId: conversation.id,
                    senderId: { not: request.currentUser!.id },
                    deletedAt: null,
                    AND: [
                      visibleMessageFilter(states.find((state) => state.conversationId === conversation.id)),
                      ...(member.lastReadAt ? [{ sentAt: { gt: member.lastReadAt } }] : []),
                    ],
                  },
                })
              }),
            )
          : []
      return {
        data: conversations.map((conversation, index) => ({
          ...conversation,
          members: members.get(conversation.id) ?? [],
          lastMessage: lastMessages[index] ? presentDirectMessage(lastMessages[index]!) : null,
          ...(request.query.includeState === 'true'
            ? {
                unreadCount: unreadCounts[index],
                lastReadAt: memberships.find((item) => item.conversationId === conversation.id)!.lastReadAt,
              }
            : {}),
        })),
        meta: { total: conversations.length },
      }
    },
  )

  app.post<{ Body: { userId?: string; attributes?: unknown } }>(
    '/conversations',
    { preHandler: app.requireUser },
    async (request, reply) => {
      const targetUserId = request.body?.userId
      if (!targetUserId) badRequest('缺少私信用户 userId')
      if (targetUserId === request.currentUser!.id) badRequest('不能与自己创建私信会话')
      const target = await prisma.user.findFirst({
        where: { appId: request.appContext.id, id: targetUserId, status: 'active', deletedAt: null },
      })
      if (!target) notFound('私信用户不存在')
      await requireFriends(prisma, request.appContext.id, request.currentUser!.id, target.id)
      const existing = await findDirectConversation(request.appContext.id, request.currentUser!.id, target.id)
      if (existing) {
        await prisma.conversationState.updateMany({
          where: {
            appId: request.appContext.id,
            conversationId: existing.id,
            userId: request.currentUser!.id,
          },
          data: { hiddenAt: null },
        })
        return {
          data: await conversationWithMembers(request.appContext.id, existing),
          meta: { created: false },
        }
      }

      const userIds = [request.currentUser!.id, target.id].sort()
      const externalId = `direct:${userIds.join(':')}`
      const attributes =
        request.body?.attributes === undefined ? undefined : jsonObject(request.body.attributes)
      const conversation = await prisma.$transaction(async (tx) => {
        await lockActiveUsers(tx, request.appContext.id, userIds)
        await requireFriends(tx, request.appContext.id, userIds[0], userIds[1])
        const record = await tx.conversation.upsert({
          where: { appId_externalId: { appId: request.appContext.id, externalId } },
          create: {
            appId: request.appContext.id,
            externalId,
            type: 'direct',
            attributes: (attributes ?? {}) as Prisma.InputJsonValue,
          },
          update: {
            deletedAt: null,
            type: 'direct',
            ...(attributes !== undefined ? { attributes: attributes as Prisma.InputJsonValue } : {}),
          },
        })
        await tx.conversationMember.createMany({
          data: userIds.map((userId) => ({
            appId: request.appContext.id,
            conversationId: record.id,
            userId,
          })),
          skipDuplicates: true,
        })
        return record
      })
      return reply.code(201).send({
        data: await conversationWithMembers(request.appContext.id, conversation),
        meta: { created: true },
      })
    },
  )

  app.get<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>(
    '/conversations/:id/messages',
    { preHandler: app.requireUser },
    async (request) => {
      const member = await prisma.conversationMember.findUnique({
        where: {
          appId_conversationId_userId: {
            appId: request.appContext.id,
            conversationId: request.params.id,
            userId: request.currentUser!.id,
          },
        },
      })
      if (
        !member ||
        !(await prisma.conversation.findFirst({
          where: { id: request.params.id, appId: request.appContext.id, deletedAt: null },
          select: { id: true },
        }))
      )
        notFound('会话不存在')
      const record = await prisma.conversation.findFirst({
        where: { appId: request.appContext.id, id: request.params.id },
      })
      if (record?.type === 'bottle')
        await socialTransaction((tx) =>
          directConversation(tx, request.appContext.id, request.currentUser!.id, request.params.id),
        )
      const state = await prisma.conversationState.findUnique({
        where: {
          appId_conversationId_userId: {
            appId: request.appContext.id,
            conversationId: request.params.id,
            userId: request.currentUser!.id,
          },
        },
      })
      const take = Math.min(100, Math.max(1, Math.trunc(Number(request.query.limit) || 50)))
      if (request.query.after && request.query.before) badRequest('不能同时指定 before 和 after')
      const after = readMessageCursor(request.query.after),
        before = readMessageCursor(request.query.before)
      const cursor = after ?? before
      const descending = !!before || (!after && request.query.recent === 'true')
      const excludedSenderIds = await blockedUserIds(request.appContext.id, request.currentUser!.id)
      const range = cursor
        ? {
            OR: [
              { sentAt: after ? { gt: cursor.date } : { lt: cursor.date } },
              ...(cursor.id
                ? [{ sentAt: cursor.date, id: after ? { gt: cursor.id } : { lt: cursor.id } }]
                : []),
            ],
          }
        : {}
      const rows = await prisma.directMessage.findMany({
        where: {
          appId: request.appContext.id,
          conversationId: request.params.id,
          deletedAt: null,
          ...(excludedSenderIds.length ? { senderId: { notIn: excludedSenderIds } } : {}),
          AND: [range, visibleMessageFilter(state)],
        },
        orderBy: [{ sentAt: descending ? 'desc' : 'asc' }, { id: descending ? 'desc' : 'asc' }],
        take: take + 1,
      })
      const hasMore = rows.length > take
      const messages = rows.slice(0, take)
      if (descending) messages.reverse()
      const readAt = messages.at(-1)?.sentAt
      if (!before && readAt && request.query.markRead !== 'false') {
        const updated = await prisma.conversationMember.updateMany({
          where: { id: member.id, OR: [{ lastReadAt: null }, { lastReadAt: { lt: readAt } }] },
          data: { lastReadAt: readAt },
        })
        if (updated.count)
          publish({
            appId: member.appId,
            actor: member.userId,
            channel: 'direct',
            type: 'message.read',
            data: {
              conversationId: member.conversationId,
              readerId: member.userId,
              lastReadAt: readAt.toISOString(),
            },
          })
      }
      return {
        data: messages.map(presentDirectMessage),
        meta: {
          hasMore,
          nextAfter: messages.at(-1)?.sentAt ?? null,
          nextAfterCursor: messages.length ? messageCursor(messages.at(-1)!) : null,
          nextBefore: messages.length ? messageCursor(messages[0]!) : null,
        },
      }
    },
  )

  app.post<{ Params: { id: string }; Body: MessageInput }>(
    '/conversations/:id/messages',
    { preHandler: app.requireUser },
    async (request, reply) => {
      const result = await sendDirectMessage(
        request.appContext.id,
        request.currentUser!.id,
        request.params.id,
        request.body ?? {},
      )
      return reply.code(result.created ? 201 : 200).send({
        data: {
          ...presentDirectMessage(result.message),
          sender: {
            ...publicUser(request.currentUser!),
            avatarFrame: await equippedAvatarFrame(request.appContext.id, request.currentUser!.id),
          },
        },
        meta: { created: result.created },
      })
    },
  )
}

function optionalRoomDate(value: string | null | undefined): Date | null {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) badRequest('开启时间格式不正确')
  return date
}

export async function attachRoomReservationState<T extends { id: string; isPaid: boolean; hostId: string }>(
  appId: string,
  rooms: T[],
  viewerId?: string,
) {
  if (!rooms.length) return []
  const roomIds = rooms.map((room) => room.id)
  const [reservations, viewerPasses, hosts, activeMembers] = await Promise.all([
    prisma.roomReservation.findMany({
      where: { appId, roomId: { in: roomIds }, status: 'reserved' },
      orderBy: { reservedAt: 'asc' },
    }),
    viewerId
      ? prisma.roomAccessPass.findMany({
          where: { appId, roomId: { in: roomIds }, userId: viewerId },
          select: { roomId: true },
        })
      : [],
    prisma.user.findMany({
      where: { appId, id: { in: [...new Set(rooms.map((room) => room.hostId))] }, deletedAt: null },
    }),
    prisma.roomMember.groupBy({
      by: ['roomId', 'role'],
      where: { appId, roomId: { in: roomIds }, leftAt: null },
      _count: true,
    }),
  ])
  const users = reservations.length
    ? await prisma.user.findMany({
        where: { appId, id: { in: [...new Set(reservations.map((item) => item.userId))] }, deletedAt: null },
      })
    : []
  const userMap = new Map(users.map((user) => [user.id, publicUser(user)]))
  const frames = await equippedAvatarFrames(
    appId,
    hosts.map((host) => host.id),
  )
  const hostMap = new Map(
    hosts.map((host) => [host.id, { ...publicUser(host), avatarFrame: frames.get(host.id) ?? null }]),
  )
  const memberCounts = new Map<string, number>()
  const micCounts = new Map<string, number>()
  for (const member of activeMembers) {
    memberCounts.set(member.roomId, (memberCounts.get(member.roomId) ?? 0) + member._count)
    if (member.role === 'host' || member.role === 'speaker')
      micCounts.set(member.roomId, (micCounts.get(member.roomId) ?? 0) + member._count)
  }
  const reservationMap = new Map<
    string,
    Array<{
      id: string
      userId: string
      status: string
      reservedAt: Date
      user: ReturnType<typeof publicUser> | null
    }>
  >()
  for (const reservation of reservations) {
    const items = reservationMap.get(reservation.roomId) ?? []
    items.push({
      id: reservation.id,
      userId: reservation.userId,
      status: reservation.status,
      reservedAt: reservation.reservedAt,
      user: userMap.get(reservation.userId) ?? null,
    })
    reservationMap.set(reservation.roomId, items)
  }
  const accessIds = new Set(viewerPasses.map((item) => item.roomId))
  return rooms.map((room) => {
    const roomReservations = reservationMap.get(room.id) ?? []
    const settings =
      'settings' in room &&
      room.settings &&
      typeof room.settings === 'object' &&
      !Array.isArray(room.settings)
        ? (room.settings as Record<string, unknown>)
        : {}
    const displayCount = settings.displayOnlineCount
    const memberCount = memberCounts.get(room.id) ?? 0
    return {
      ...room,
      host: hostMap.get(room.hostId) ?? null,
      micCount: micCounts.get(room.id) ?? 0,
      listenerCount: memberCount - (micCounts.get(room.id) ?? 0),
      onlineCount:
        (!('micLimit' in room) || !room.micLimit) &&
        typeof displayCount === 'number' &&
        Number.isInteger(displayCount) &&
        displayCount >= 0
          ? Math.max(memberCount, displayCount)
          : memberCount,
      reservations: roomReservations,
      reservationCount: roomReservations.length,
      viewerReserved: Boolean(viewerId && roomReservations.some((item) => item.userId === viewerId)),
      viewerHasAccess: !room.isPaid || room.hostId === viewerId || accessIds.has(room.id),
    }
  })
}

function optionalRoomTopic(value: string | null | undefined): string | null {
  const topic = value?.trim() || null
  if (topic && topic.length > 128) badRequest('语聊房主题不能超过 128 个字符')
  return topic
}

export function roomResponse<T extends { activeHostKey: string | null; tags: unknown; topic: string | null; settings: unknown; micLimit?: number | null }>(
  room: T,
) {
  const { activeHostKey: _, settings, tags, ...response } = room
  return {
    ...response,
    tags: Array.isArray(tags) ? tags : [],
    roomKind: roomKind(room),
    settings: publicRoomSettings(settings),
  }
}

function roomMemberResponse<T extends { activeUserKey: string | null }>(member: T): Omit<T, 'activeUserKey'> {
  const { activeUserKey: _, ...response } = member
  return response
}

function optionalRoomSortOrder(value: number | null | undefined) {
  if (value === null || value === undefined) return null
  if (!Number.isInteger(value)) badRequest('排序必须是整数')
  return value
}

async function ensureUserHasNoActiveRoom(appId: string, userId: string, allowedRoomId?: string) {
  const activeRooms = await prisma.room.findMany({
    where: {
      appId,
      status: 'active',
      deletedAt: null,
      OR: [{ scheduledAt: null }, { scheduledAt: { lte: new Date() } }, { activeHostKey: { not: null } }],
      ...(allowedRoomId ? { id: { not: allowedRoomId } } : {}),
    },
    select: { id: true, hostId: true },
  })
  if (activeRooms.some((room) => room.hostId === userId)) badRequest('一个用户只能创建一个进行中的语聊房')
  if (!activeRooms.length) return
  const membership = await prisma.roomMember.findFirst({
    where: { appId, userId, leftAt: null, roomId: { in: activeRooms.map((room) => room.id) } },
  })
  if (membership) badRequest('该用户已加入其他语聊房，请先退出原房间')
}

async function singleRoomConstraint<T>(action: () => Promise<T>) {
  try {
    return await action()
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')
      badRequest('一个用户只能加入或创建一个进行中的语聊房')
    throw error
  }
}

function ensureRoomStarted(scheduledAt: Date | null) {
  if (scheduledAt && scheduledAt.getTime() > Date.now()) badRequest('语聊房尚未到开启时间')
}

async function getRoom(appId: string, id: string) {
  const room = await prisma.room.findFirst({ where: { appId, id, deletedAt: null } })
  if (!room || room.status === 'practice') notFound('房间不存在')
  return room
}

async function roomAudioMedia(appId: string, id: string, ownerId: string) {
  const media = await prisma.media.findFirst({
    where: {
      appId,
      id,
      OR: [{ ownerId }, { shared: true }],
      mime: { startsWith: 'audio/' },
      status: 'active',
      deletedAt: null,
    },
  })
  if (!media) badRequest('语聊房音频不存在、类型不正确或不属于当前 App')
  return media
}

async function activeRoomMember(appId: string, roomId: string, userId: string) {
  const member = await prisma.roomMember.findUnique({
    where: { appId_roomId_userId: { appId, roomId, userId } },
  })
  if (!member || member.leftAt) notFound('房间成员不存在')
  return member
}

export function hasMutualFollow(
  relations: Array<{ followerId: string; followingId: string }>,
  firstUserId: string,
  secondUserId: string,
): boolean {
  return (
    relations.some((item) => item.followerId === firstUserId && item.followingId === secondUserId) &&
    relations.some((item) => item.followerId === secondUserId && item.followingId === firstUserId)
  )
}

export function roomHostFilter(
  hostId: string | undefined,
  excludedHostIds: string[],
): Pick<Prisma.RoomWhereInput, 'hostId'> {
  if (!hostId && !excludedHostIds.length) return {}
  return {
    hostId: {
      ...(hostId ? { equals: hostId } : {}),
      ...(excludedHostIds.length ? { notIn: excludedHostIds } : {}),
    },
  }
}

async function findDirectConversation(appId: string, firstUserId: string, secondUserId: string) {
  const firstMemberships = await prisma.conversationMember.findMany({
    where: { appId, userId: firstUserId },
    select: { conversationId: true },
  })
  if (!firstMemberships.length) return null
  const secondMemberships = await prisma.conversationMember.findMany({
    where: {
      appId,
      userId: secondUserId,
      conversationId: { in: firstMemberships.map((item) => item.conversationId) },
    },
    select: { conversationId: true },
  })
  if (!secondMemberships.length) return null
  const conversations = await prisma.conversation.findMany({
    where: {
      appId,
      id: { in: secondMemberships.map((item) => item.conversationId) },
      type: 'direct',
      deletedAt: null,
    },
    orderBy: { createdAt: 'asc' },
  })
  if (!conversations.length) return null
  const members = await prisma.conversationMember.findMany({
    where: { appId, conversationId: { in: conversations.map((item) => item.id) } },
  })
  return (
    conversations.find((conversation) => {
      const ids = members
        .filter((member) => member.conversationId === conversation.id)
        .map((member) => member.userId)
      return ids.length === 2 && ids.includes(firstUserId) && ids.includes(secondUserId)
    }) ?? null
  )
}

async function conversationWithMembers<T extends { id: string }>(appId: string, conversation: T) {
  const members = await conversationMembers(appId, [conversation.id])
  return { ...conversation, members: members.get(conversation.id) ?? [] }
}

async function conversationMembers(appId: string, conversationIds: string[]) {
  const memberships = await prisma.conversationMember.findMany({
    where: { appId, conversationId: { in: conversationIds } },
    orderBy: { joinedAt: 'asc' },
  })
  const userIds = [...new Set(memberships.map((member) => member.userId))]
  const [users, frames] = await Promise.all([
    prisma.user.findMany({ where: { appId, id: { in: userIds }, deletedAt: null } }),
    equippedAvatarFrames(appId, userIds),
  ])
  const userMap = new Map(
    users.map(
      (user) => [user.id, { ...publicUser(user), avatarFrame: frames.get(user.id) ?? null }] as const,
    ),
  )
  const members = memberships.map((member) => ({ ...member, user: userMap.get(member.userId) ?? null }))
  const grouped = new Map<string, typeof members>()
  for (const member of members) {
    const list = grouped.get(member.conversationId)
    if (list) list.push(member)
    else grouped.set(member.conversationId, [member])
  }
  return grouped
}
