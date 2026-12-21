import { publish, stage } from '../services/realtime-events.js'
import { equippedGoods } from '../services/virtual-goods.js'
import { reportedUsers } from '../services/reported-users.js'
import type { FastifyInstance } from 'fastify'
import { Prisma } from '@prisma/client'
import { badRequest, notFound } from '../lib/errors.js'
import { pageMeta, pagination } from '../lib/http.js'
import { prisma } from '../lib/prisma.js'
import { equippedAvatarFrame } from '../services/shop.js'
import { publicUser } from '../lib/dto.js'
import { findOrderedUsers } from '../services/user-order.js'
import { blockedUserIds, crossRoomMembershipFilters } from '../services/user-blocks.js'
import { createNotification } from '../services/notifications.js'
import socialFeatures from './social-features.js'
import { userDiscoveryFilters, userListWithState } from '../services/user-discovery.js'
import {
  lockActiveUsers,
  socialTransaction,
  friends,
  finishRequests,
  endPeerCalls,
} from '../services/social-common.js'
import { roomResponse } from './rooms.js'

const reservationStatuses = ['upcoming', 'live', 'ended', 'all'] as const
type ReservationStatus = (typeof reservationStatuses)[number]

export default async function socialRoutes(app: FastifyInstance) {
  await app.register(socialFeatures)
  app.get('/me/reported', { preHandler: app.requireUser }, async (request) => ({
    data: await reportedUsers(request.appContext.id, request.currentUser!.id),
    meta: {},
  }))
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/',
    { preHandler: app.optionalUser },
    async (request) => {
      const { page, pageSize, skip } = pagination(request.query)
      const q = request.query.q?.trim()
      const excluded = request.currentUser
        ? await blockedUserIds(request.appContext.id, request.currentUser.id)
        : []
      const filters = userDiscoveryFilters(request.query)
      if (request.query.excludeSelf === 'true' && request.currentUser)
        filters.push({ id: { not: request.currentUser.id } })
      const where = {
        ...(filters.length ? { AND: filters } : {}),
        appId: request.appContext.id,
        deletedAt: null,
        status: 'active',
        ...(excluded.length ? { id: { notIn: excluded } } : {}),
        ...(q ? { OR: [{ displayName: { contains: q } }, { bio: { contains: q } }] } : {}),
      }
      const [users, total] = await Promise.all([
        findOrderedUsers(where, skip, pageSize),
        prisma.user.count({ where }),
      ])
      const data =
        request.query.includeViewerState === 'true'
          ? await userListWithState(request.appContext.id, request.currentUser?.id, users)
          : users.map(publicUser)
      if (
        request.query.includeEquipment !== undefined &&
        !['true', 'false'].includes(request.query.includeEquipment)
      )
        badRequest('includeEquipment 只允许 true 或 false')
      const equipment =
        request.query.includeEquipment === 'true'
          ? await equippedGoods(
              request.appContext.id,
              users.map((user) => user.id),
            )
          : null
      return {
        data: equipment ? data.map((user) => ({ ...user, equipment: equipment.get(user.id) || [] })) : data,
        meta: pageMeta(page, pageSize, total),
      }
    },
  )

  app.get<{ Params: { id: string }; Querystring: { includeEquipment?: string } }>(
    '/:id',
    { preHandler: app.optionalUser },
    async (request) => {
      const user = await getUser(request.appContext.id, request.params.id)
      const viewerId = request.currentUser?.id
      const [avatarFrame, followers, following, relations, blocked] = await Promise.all([
        equippedAvatarFrame(request.appContext.id, user.id),
        prisma.userFollow.count({ where: { appId: request.appContext.id, followingId: user.id } }),
        prisma.userFollow.count({ where: { appId: request.appContext.id, followerId: user.id } }),
        viewerId
          ? prisma.userFollow.findMany({
              where: {
                appId: request.appContext.id,
                OR: [
                  { followerId: viewerId, followingId: user.id },
                  { followerId: user.id, followingId: viewerId },
                ],
              },
              select: { followerId: true, followingId: true },
            })
          : [],
        viewerId
          ? prisma.userBlock.findUnique({
              where: {
                appId_blockerId_blockedId: {
                  appId: request.appContext.id,
                  blockerId: viewerId,
                  blockedId: user.id,
                },
              },
            })
          : null,
      ])
      return {
        data: {
          ...publicUser(user),
          ...(request.query.includeEquipment === 'true'
            ? { equipment: (await equippedGoods(request.appContext.id, [user.id])).get(user.id) || [] }
            : {}),
          avatarFrame,
          stats: { followers, following },
          viewerState: userViewerState(viewerId, user.id, relations, Boolean(blocked)),
        },
        meta: {},
      }
    },
  )

  app.get<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>(
    '/:id/followers',
    { preHandler: app.optionalUser },
    async (request) => {
      await getUser(request.appContext.id, request.params.id)
      return followerPage(
        request.appContext.id,
        request.params.id,
        request.query,
        false,
        request.currentUser?.id,
      )
    },
  )

  app.get<{ Params: { id: string }; Querystring: Record<string, string | undefined> }>(
    '/:id/following',
    { preHandler: app.optionalUser },
    async (request) => {
      await getUser(request.appContext.id, request.params.id)
      return followerPage(
        request.appContext.id,
        request.params.id,
        request.query,
        true,
        request.currentUser?.id,
      )
    },
  )

  app.put<{ Params: { id: string } }>('/:id/follow', { preHandler: app.requireUser }, async (request) => {
    const target = await ensureOtherUser(request.appContext.id, request.currentUser!.id, request.params.id)
    await socialTransaction(async (tx) => {
      await lockActiveUsers(tx, request.appContext.id, [request.currentUser!.id, target.id])
      const block = await tx.userBlock.findFirst({
        where: {
          appId: request.appContext.id,
          OR: [
            { blockerId: request.currentUser!.id, blockedId: target.id },
            { blockerId: target.id, blockedId: request.currentUser!.id },
          ],
        },
      })
      if (block) badRequest('存在拉黑关系，无法关注')
      const existing = await tx.userFollow.findUnique({
        where: {
          appId_followerId_followingId: {
            appId: request.appContext.id,
            followerId: request.currentUser!.id,
            followingId: target.id,
          },
        },
      })
      await tx.userFollow.upsert({
        where: {
          appId_followerId_followingId: {
            appId: request.appContext.id,
            followerId: request.currentUser!.id,
            followingId: request.params.id,
          },
        },
        create: {
          appId: request.appContext.id,
          followerId: request.currentUser!.id,
          followingId: request.params.id,
        },
        update: {},
      })
      const mutual = await friends(tx, request.appContext.id, request.currentUser!.id, target.id)
      if (mutual) await finishRequests(tx, request.appContext.id, request.currentUser!.id, target.id)
      if (!existing) {
        stage(tx, {
          appId: request.appContext.id,
          actor: request.currentUser!.id,
          channel: 'friends',
          type: 'friend.updated',
          users: [request.currentUser!.id, target.id],
          data: {},
        })
        await createNotification(tx, {
          appId: request.appContext.id,
          userId: target.id,
          type: 'follow',
          title: `${request.currentUser!.displayName} followed you`,
          body: mutual ? 'You are now friends' : 'Follow back to unlock chat',
          targetType: 'user',
          targetId: request.currentUser!.id,
        })
      }
    })
    return { data: { following: true }, meta: {} }
  })

  app.delete<{ Params: { id: string } }>('/:id/follow', { preHandler: app.requireUser }, async (request) => {
    await socialTransaction(async (tx) => {
      // 不存在或已停用的目标仍可取消关注，保持旧接口的幂等语义。
      for (const id of [...new Set([request.currentUser!.id, request.params.id])].sort()) {
        await tx.$queryRaw`SELECT id FROM User WHERE appId = ${request.appContext.id} AND id = ${id} FOR UPDATE`
      }
      const removed = await tx.userFollow.deleteMany({
        where: {
          appId: request.appContext.id,
          followerId: request.currentUser!.id,
          followingId: request.params.id,
        },
      })
      if (removed.count) {
        const appId = request.appContext.id
        const userId = request.currentUser!.id
        if (request.tenant.rules.social === 'request')
          await tx.userFollow.deleteMany({
            where: { appId, followerId: request.params.id, followingId: userId },
          })
        await endPeerCalls(tx, appId, userId, request.params.id)
      }
      if (removed.count)
        stage(tx, {
          appId: request.appContext.id,
          actor: request.currentUser!.id,
          channel: 'friends',
          type: 'friend.removed',
          users: [request.currentUser!.id, request.params.id],
          data: {},
        })
    })
    return { data: { following: false }, meta: {} }
  })

  app.put<{ Params: { id: string } }>('/:id/block', { preHandler: app.requireUser }, async (request) => {
    const appId = request.appContext.id
    const currentUserId = request.currentUser!.id
    const targetUserId = request.params.id
    await ensureOtherUser(appId, currentUserId, targetUserId)
    await prisma.$transaction(async (tx) => {
      await lockActiveUsers(tx, appId, [currentUserId, targetUserId])
      await tx.connectionRequest.updateMany({
        where: {
          appId,
          status: 'pending',
          OR: [
            { senderId: currentUserId, recipientId: targetUserId },
            { senderId: targetUserId, recipientId: currentUserId },
          ],
        },
        data: { status: 'cancelled', pendingKey: null },
      })
      await tx.userBlock.upsert({
        where: { appId_blockerId_blockedId: { appId, blockerId: currentUserId, blockedId: targetUserId } },
        create: { appId, blockerId: currentUserId, blockedId: targetUserId },
        update: {},
      })
      await tx.userFollow.deleteMany({
        where: {
          appId,
          OR: [
            { followerId: currentUserId, followingId: targetUserId },
            { followerId: targetUserId, followingId: currentUserId },
          ],
        },
      })

      await endPeerCalls(tx, appId, currentUserId, targetUserId)
      const hostedRooms = await tx.room.findMany({
        where: { appId, hostId: { in: [currentUserId, targetUserId] }, status: 'active', deletedAt: null },
        select: { id: true, hostId: true },
      })
      const crossMemberships = crossRoomMembershipFilters(currentUserId, targetUserId, hostedRooms)
      if (crossMemberships.length) {
        await tx.roomMember.updateMany({
          where: { appId, leftAt: null, OR: crossMemberships },
          data: { activeUserKey: null, handRaisedAt: null, leftAt: new Date() },
        })
      }
    })
    publish({ appId, channel: 'friends', type: 'user.blocked', users: [currentUserId], data: {} })
    return { data: { blocked: true }, meta: {} }
  })

  app.delete<{ Params: { id: string } }>('/:id/block', { preHandler: app.requireUser }, async (request) => {
    await prisma.userBlock.deleteMany({
      where: {
        appId: request.appContext.id,
        blockerId: request.currentUser!.id,
        blockedId: request.params.id,
      },
    })
    publish({
      appId: request.appContext.id,
      channel: 'friends',
      type: 'user.unblocked',
      users: [request.currentUser!.id],
      data: {},
    })
    return { data: { blocked: false }, meta: {} }
  })

  app.get('/me/following', { preHandler: app.requireUser }, async (request) => {
    const rows = await prisma.userFollow.findMany({
      where: { appId: request.appContext.id, followerId: request.currentUser!.id },
    })
    const users = await prisma.user.findMany({
      where: {
        appId: request.appContext.id,
        id: { in: rows.map((row) => row.followingId) },
        deletedAt: null,
      },
    })
    return { data: users.map(publicUser), meta: { total: users.length } }
  })

  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/me/followers',
    { preHandler: app.requireUser },
    async (request) => {
      return followerPage(
        request.appContext.id,
        request.currentUser!.id,
        request.query,
        false,
        request.currentUser!.id,
      )
    },
  )

  app.get('/me/blocked', { preHandler: app.requireUser }, async (request) => {
    const rows = await prisma.userBlock.findMany({
      where: { appId: request.appContext.id, blockerId: request.currentUser!.id },
    })
    const users = await prisma.user.findMany({
      where: { appId: request.appContext.id, id: { in: rows.map((row) => row.blockedId) }, deletedAt: null },
    })
    return { data: users.map(publicUser), meta: { total: users.length } }
  })

  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/me/reservations',
    { preHandler: app.requireUser },
    async (request) => {
      const { page, pageSize, skip } = pagination(request.query)
      const status = parseReservationStatus(request.query.status)
      const appId = request.appContext.id
      const userId = request.currentUser!.id
      const reservations = await prisma.roomReservation.findMany({
        where: { appId, userId, status: 'reserved' },
        select: { roomId: true },
      })
      if (!reservations.length) return { data: [], meta: pageMeta(page, pageSize, 0) }

      const excludedHostIds = await blockedUserIds(appId, userId)
      const where: Prisma.RoomWhereInput = {
        appId,
        id: { in: reservations.map((item) => item.roomId) },
        deletedAt: null,
        ...(excludedHostIds.length ? { hostId: { notIn: excludedHostIds } } : {}),
        ...reservationRoomFilter(status, new Date()),
      }
      const [rooms, total] = await prisma.$transaction([
        prisma.room.findMany({ where, orderBy: reservationRoomOrder(status), skip, take: pageSize }),
        prisma.room.count({ where }),
      ])
      if (!rooms.length) return { data: [], meta: pageMeta(page, pageSize, total) }

      const roomIds = rooms.map((room) => room.id)
      const [pageReservations, passes] = await Promise.all([
        prisma.roomReservation.findMany({
          where: { appId, userId, status: 'reserved', roomId: { in: roomIds } },
        }),
        prisma.roomAccessPass.findMany({ where: { appId, userId, roomId: { in: roomIds } } }),
      ])
      const reservationMap = new Map(pageReservations.map((item) => [item.roomId, item]))
      const passMap = new Map(passes.map((item) => [item.roomId, item]))
      const items = rooms.flatMap((room) => {
        const reservation = reservationMap.get(room.id)
        if (!reservation) return []
        const pass = passMap.get(room.id)
        return [
          {
            id: reservation.id,
            status: reservation.status,
            reservedAt: reservation.reservedAt,
            paid: Boolean(pass?.amountPaid.greaterThan(0)),
            amount: pass?.amountPaid ?? new Prisma.Decimal(0),
            currency: pass?.currency ?? room.currency,
            reminderEnabled: false,
            room: roomResponse({
              ...room,
              viewerReserved: true,
              viewerHasAccess: !room.isPaid || room.hostId === userId || Boolean(pass),
            }),
          },
        ]
      })
      return { data: items, meta: pageMeta(page, pageSize, total) }
    },
  )
}

export function userViewerState(
  viewerId: string | undefined,
  userId: string,
  relations: Array<{ followerId: string; followingId: string }>,
  blocked: boolean,
) {
  const following = Boolean(
    viewerId && relations.some((item) => item.followerId === viewerId && item.followingId === userId),
  )
  const followsYou = Boolean(
    viewerId && relations.some((item) => item.followerId === userId && item.followingId === viewerId),
  )
  return { following, followsYou, mutual: following && followsYou, blocked }
}

export function parseReservationStatus(value: string | undefined): ReservationStatus {
  const normalized = value?.trim().toLowerCase() || 'upcoming'
  if (!reservationStatuses.includes(normalized as ReservationStatus))
    badRequest('预约状态只能是 upcoming、live、ended 或 all')
  return normalized as ReservationStatus
}

export function reservationRoomFilter(status: ReservationStatus, now: Date): Prisma.RoomWhereInput {
  if (status === 'upcoming') return { status: 'active', scheduledAt: { gt: now } }
  if (status === 'live')
    return { status: 'active', endedAt: null, OR: [{ scheduledAt: null }, { scheduledAt: { lte: now } }] }
  if (status === 'ended') return { OR: [{ status: { not: 'active' } }, { endedAt: { not: null } }] }
  return {}
}

function reservationRoomOrder(status: ReservationStatus): Prisma.RoomOrderByWithRelationInput[] {
  if (status === 'upcoming') return [{ scheduledAt: 'asc' }, { createdAt: 'desc' }]
  if (status === 'ended') return [{ endedAt: 'desc' }, { scheduledAt: 'desc' }]
  return [{ scheduledAt: 'desc' }, { createdAt: 'desc' }]
}

async function getUser(appId: string, id: string) {
  const user = await prisma.user.findFirst({ where: { appId, id, deletedAt: null, status: 'active' } })
  if (!user) notFound('用户不存在')
  return user
}

async function ensureOtherUser(appId: string, currentId: string, targetId: string) {
  if (currentId === targetId) badRequest('不能对自己执行此操作')
  return getUser(appId, targetId)
}

async function followerPage(
  appId: string,
  userId: string,
  query: Record<string, string | undefined>,
  following = false,
  viewerId?: string,
) {
  const { page, pageSize, skip } = pagination(query)
  const excluded = viewerId ? await blockedUserIds(appId, viewerId) : []
  const excludedFilter = excluded.length
    ? Prisma.sql`AND u.id NOT IN (${Prisma.join(excluded)})`
    : Prisma.empty
  const owner = following ? Prisma.sql`f.follower_id` : Prisma.sql`f.following_id`
  const peer = following ? Prisma.sql`f.following_id` : Prisma.sql`f.follower_id`
  const filter = Prisma.sql`f.app_id = ${appId} AND ${owner} = ${userId} AND u.appId = ${appId} AND u.status = 'active' AND u.deleted_at IS NULL ${excludedFilter}`
  const [rows, counts] = await prisma.$transaction([
    prisma.$queryRaw<Array<{ userId: string }>>(
      Prisma.sql`SELECT u.id AS userId FROM user_follows f JOIN User u ON u.id = ${peer} WHERE ${filter} ORDER BY f.created_at DESC, f.id DESC LIMIT ${pageSize} OFFSET ${skip}`,
    ),
    prisma.$queryRaw<Array<{ total: bigint }>>(
      Prisma.sql`SELECT COUNT(*) AS total FROM user_follows f JOIN User u ON u.id = ${peer} WHERE ${filter}`,
    ),
  ])
  const total = Number(counts[0]?.total ?? 0)
  const people = await prisma.user.findMany({
    where: { appId, id: { in: rows.map((row) => row.userId) }, status: 'active', deletedAt: null },
  })
  const userMap = new Map(people.map((user) => [user.id, publicUser(user)]))
  return {
    data: rows.map((row) => userMap.get(row.userId)).filter(Boolean),
    meta: pageMeta(page, pageSize, total),
  }
}
