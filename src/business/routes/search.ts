import type { FastifyInstance } from 'fastify'
import type { Prisma } from '@prisma/client'
import { badRequest } from '../lib/errors.js'
import { pagination } from '../lib/http.js'
import { prisma } from '../lib/prisma.js'
import { profileFilter } from '../services/social-common.js'
import { kindFilter } from './discover.js'
import { publicUser } from '../lib/dto.js'
import { serialize } from '../lib/serialize.js'
import { blockedUserIds } from '../services/user-blocks.js'
import { attachRoomReservationState, roomResponse } from './rooms.js'

const searchTypes = ['all', 'people', 'rooms', 'discover'] as const
type SearchType = (typeof searchTypes)[number]

interface RoomMemberCountRow {
  roomId: string
  role: string
  _count: { _all: number }
}

interface RoomMemberCounts {
  listenerCount: number
  speakerCount: number
}

export default async function searchRoutes(app: FastifyInstance) {
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/search',
    { preHandler: app.optionalUser },
    async (request) => {
      const q = request.query.q?.trim()
      if (!q) badRequest('搜索关键词不能为空')
      if (q.length > 100) badRequest('搜索关键词不能超过 100 个字符')
      const type = parseSearchType(request.query.type)
      const { page, pageSize, skip } = pagination(request.query)
      const excludedUserIds = request.currentUser
        ? await blockedUserIds(request.appContext.id, request.currentUser.id)
        : []
      const wants = (target: Exclude<SearchType, 'all'>) =>
        (type === 'all' || type === target) &&
        request.tenant.features.includes({ people: 'social', rooms: 'rooms', discover: 'feeds' }[target])

      const [people, rooms, discover] = await Promise.all([
        wants('people')
          ? searchPeople(request.appContext.id, q, excludedUserIds, skip, pageSize,
              profileFilter(request.appContext.id, request.currentUser!.id, request.tenant.rules.profile))
          : emptySection(),
        wants('rooms')
          ? searchRooms(request.appContext.id, q, excludedUserIds, request.currentUser?.id, skip, pageSize)
          : emptySection(),
        wants('discover')
          ? searchDiscover(request.appContext.id, q, excludedUserIds, skip, pageSize)
          : emptySection(),
      ])

      return {
        data: serialize({ people: people.items, rooms: rooms.items, discover: discover.items }),
        meta: {
          q,
          type,
          page,
          pageSize,
          total: people.total + rooms.total + discover.total,
          totals: { people: people.total, rooms: rooms.total, discover: discover.total },
          totalPages: {
            people: Math.ceil(people.total / pageSize),
            rooms: Math.ceil(rooms.total / pageSize),
            discover: Math.ceil(discover.total / pageSize),
          },
        },
      }
    },
  )
}

export function parseSearchType(value: string | undefined): SearchType {
  const normalized = value?.trim().toLowerCase() || 'all'
  if (!searchTypes.includes(normalized as SearchType))
    badRequest('搜索类型只能是 all、people、rooms 或 discover')
  return normalized as SearchType
}

function emptySection() {
  return Promise.resolve({ items: [] as unknown[], total: 0 })
}

async function searchPeople(appId: string, q: string, excludedUserIds: string[], skip: number, take: number, scope: Prisma.UserWhereInput) {
  const where: Prisma.UserWhereInput = {
    AND: [scope],
    appId,
    status: 'active',
    deletedAt: null,
    ...(excludedUserIds.length ? { id: { notIn: excludedUserIds } } : {}),
    OR: [{ displayName: { contains: q } }, { bio: { contains: q } }],
  }
  const [items, total] = await Promise.all([
    prisma.user.findMany({ where, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }], skip, take }),
    prisma.user.count({ where }),
  ])
  return { items: items.map(publicUser), total }
}

async function searchRooms(
  appId: string,
  q: string,
  excludedUserIds: string[],
  viewerId: string | undefined,
  skip: number,
  take: number,
) {
  const where: Prisma.RoomWhereInput = {
    appId,
    status: 'active',
    deletedAt: null,
    ...(excludedUserIds.length ? { hostId: { notIn: excludedUserIds } } : {}),
    OR: [{ name: { contains: q } }, { topic: { contains: q } }, { description: { contains: q } }],
  }
  const [items, total] = await Promise.all([
    prisma.room.findMany({ where, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }], skip, take }),
    prisma.room.count({ where }),
  ])
  const [enriched, memberCountRows] = await Promise.all([
    attachRoomReservationState(appId, items, viewerId),
    items.length
      ? prisma.roomMember.groupBy({
          by: ['roomId', 'role'],
          where: { appId, roomId: { in: items.map((room) => room.id) }, leftAt: null },
          _count: { _all: true },
        })
      : Promise.resolve([]),
  ])
  const memberCounts = summarizeRoomMemberCounts(memberCountRows)

  return {
    items: enriched.map((room) =>
      roomResponse({
        ...room,
        ...(memberCounts.get(room.id) ?? { listenerCount: 0, speakerCount: 0 }),
      }),
    ),
    total,
  }
}

export function summarizeRoomMemberCounts(rows: RoomMemberCountRow[]): Map<string, RoomMemberCounts> {
  const countsByRoom = new Map<string, RoomMemberCounts>()

  for (const row of rows) {
    const counts = countsByRoom.get(row.roomId) ?? { listenerCount: 0, speakerCount: 0 }
    if (row.role === 'listener') counts.listenerCount += row._count._all
    if (row.role === 'host' || row.role === 'speaker') counts.speakerCount += row._count._all
    countsByRoom.set(row.roomId, counts)
  }

  return countsByRoom
}

async function searchDiscover(
  appId: string,
  q: string,
  excludedUserIds: string[],
  skip: number,
  take: number,
) {
  const where: Prisma.DiscoverItemWhereInput = {
    appId,
    status: 'published',
    deletedAt: null,
    AND: [
      kindFilter(undefined),
      {
        OR: [
          { title: { contains: q } },
          { subtitle: { contains: q } },
          { description: { contains: q } },
          { locationName: { contains: q } },
        ],
      },
      ...(excludedUserIds.length
        ? [{ OR: [{ ownerId: null }, { ownerId: { notIn: excludedUserIds } }] }]
        : []),
    ],
  }
  const [items, total] = await prisma.$transaction([
    prisma.discoverItem.findMany({
      where,
      orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
      skip,
      take,
    }),
    prisma.discoverItem.count({ where }),
  ])
  return { items, total }
}
