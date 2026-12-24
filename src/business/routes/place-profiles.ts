import { requirePlaceSession } from '../services/place-session.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { badRequest, notFound } from '../lib/errors.js'
import { pageMeta } from '../lib/http.js'
import { blockedUserIds } from '../services/user-blocks.js'
import { profileFilter, socialPagination } from '../services/social-common.js'
import { visibleNotes } from './place-notes.js'
import { placeFilter, placeGallery, presentPlace } from './places.js'

type Query = Record<string, string | undefined>
type ProfileRequest = { Params: { id: string }; Querystring: Query }
const person = { id: true, displayName: true, avatarUrl: true } as const
const fields = { ...person, bio: true, attributes: true } as const
type Profile = Prisma.UserGetPayload<{ select: typeof fields }>

function attributes(user: Profile): Prisma.JsonObject {
  const value = user.attributes
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return value
}

function interestIds(user: Profile) {
  const values = attributes(user).interests
  if (!Array.isArray(values)) return new Set<string>()
  return new Set(values.filter((id): id is string => typeof id === 'string' && !!id.trim()))
}

function card(user: Profile) {
  const attrs = attributes(user)
  return {
    userId: user.id,
    name: user.displayName,
    avatar: user.avatarUrl,
    bio: user.bio,
    handle: typeof attrs.handle === 'string' ? attrs.handle : null,
    city: typeof attrs.city === 'string' ? attrs.city : null,
  }
}

function mutual(appId: string, id: string): Prisma.UserWhereInput {
  return {
    userFollowByFollowerId: { some: { appId, followingId: id } },
    userFollowByFollowingId: { some: { appId, followerId: id } },
  }
}

function validateQuery(query: Query) {
  if (Object.values(query).some((value) => typeof value !== 'string')) badRequest('查询参数不能重复')
}

async function profileContext(request: FastifyRequest<ProfileRequest>) {
  const appId = request.appContext.id
  const viewer = request.currentUser!.id
  const id = request.params.id === 'me' ? viewer : request.params.id
  const blocked = await blockedUserIds(appId, viewer)
  const user = await prisma.user.findFirst({
    where: { appId, AND: [profileFilter(appId, viewer, request.tenant.rules.places)], id: { equals: id, notIn: blocked }, status: 'active', deletedAt: null },
    select: fields,
  })
  if (!user) notFound('用户不存在')
  const own = user.id === viewer
  const relation = { appId, userId: user.id, isPublic: own ? undefined : true }
  const content = { ...visibleNotes(appId, blocked, viewer, request.tenant.rules.places), visibility: 'place', authorId: user.id }
  return { appId, viewer, user, own, blocked, relation, content }
}

function filters({ appId, viewer, relation, content }: Awaited<ReturnType<typeof profileContext>>) {
  // 公开笔记可独立展示，不代表作者公开了个人收藏和评分。
  function activity(
    state: Prisma.UserPlaceWhereInput,
    note: Prisma.PlaceNoteWhereInput,
  ): Prisma.DiscoverItemWhereInput {
    return {
      OR: [
        { placeRelations: { some: { ...relation, ...state } } },
        { placeNotes: { some: { appId, content, ...note } } },
      ],
    }
  }
  const all = activity({}, {})
  const mine = { placeRelations: { some: { appId, userId: viewer } } }
  return {
    all,
    common: { AND: [all, mine] },
    saved: { placeRelations: { some: { ...relation, saved: true } } },
    wanted: activity({ saved: true, visited: false }, { visitStatus: 'Want to try' }),
    visited: activity({ visited: true }, { visitStatus: 'Visited' }),
    favorites: activity({ rating: 'Favorite' }, { rating: 'Favorite' }),
  }
}

function photos(appId: string, content: Prisma.ContentWhereInput): Prisma.ContentMediaWhereInput {
  return {
    appId,
    contentIdRelation: content,
    mediaIdRelation: { appId, deletedAt: null, status: 'active', mime: { startsWith: 'image/' } },
  }
}

function streak(notes: { createdAt: Date }[]) {
  // 北京时间周一零点切周，本周尚未发布时保留上周的连续记录。
  const week = (date: Date) => Math.floor((date.getTime() + 80 * 3600000) / 604800000)
  const weeks = new Set(notes.map((note) => week(note.createdAt)))
  let current = week(new Date())
  if (!weeks.has(current)) current--
  let count = 0
  while (weeks.has(current - count)) count++
  return count
}

export default async function placeProfiles(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)
  app.addHook('preHandler', async (request) => {
    validateQuery(request.query as Query)
    await requirePlaceSession(request)
  })

  app.get<ProfileRequest>('/users/:id/place-profile', async (request) => {
    const ctx = await profileContext(request)
    const { appId, viewer, user, own, blocked, content } = ctx
    const f = filters(ctx)
    const base = placeFilter(appId, {})
    const count = (filter: Prisma.DiscoverItemWhereInput) =>
      prisma.discoverItem.count({ where: { ...base, ...filter } })
    const friends = {
      appId,
      status: 'active',
      deletedAt: null,
      id: { notIn: blocked },
      ...mutual(appId, user.id),
    }
    const byCity = prisma.discoverItem.groupBy({
      by: ['section'],
      where: { ...base, ...f.all },
      orderBy: { section: 'asc' },
      _count: true,
    })
    const [
      cities,
      saved,
      visited,
      favorites,
      common,
      wanted,
      lists,
      media,
      notes,
      friendCount,
      friend,
      pending,
    ] = await prisma.$transaction([
      byCity,
      count(f.saved),
      count(f.visited),
      count(f.favorites),
      count(f.common),
      count(f.wanted),
      prisma.placeList.count({
        where: { appId, ownerId: user.id, status: 'published', visibility: own ? undefined : 'public' },
      }),
      prisma.contentMedia.count({ where: photos(appId, content) }),
      prisma.content.findMany({ where: content, select: { createdAt: true } }),
      prisma.user.count({ where: friends }),
      prisma.user.findFirst({ where: { ...friends, id: viewer }, select: { id: true } }),
      prisma.connectionRequest.findFirst({
        where: {
          appId,
          status: 'pending',
          OR: [
            { senderId: viewer, recipientId: user.id },
            { senderId: user.id, recipientId: viewer },
          ],
        },
        select: { id: true, senderId: true },
      }),
    ])
    let relationship = 'none'
    if (own) relationship = 'self'
    else if (friend) relationship = 'friend'
    else if (pending) relationship = pending.senderId === viewer ? 'pending' : 'incoming'
    return {
      code: 0,
      message: 'ok',
      data: {
        ...card(user),
        cover: typeof attributes(user).cover === 'string' ? attributes(user).cover : null,
        relationship,
        requestId: pending?.id ?? null,
        cities: cities.map((row) => ({ city: row.section, count: row._count })),
        stats: {
          places: cities.reduce((n, row) => n + row._count, 0),
          saved,
          visited,
          favorites,
          common,
          wanted,
          lists,
          media,
          notes: notes.length,
          friends: friendCount,
          weekStreak: streak(notes),
        },
      },
      meta: {},
    }
  })

  app.get<ProfileRequest>('/users/:id/place-profile/places', async (request) => {
    const ctx = await profileContext(request)
    const { appId, relation, content } = ctx
    const query = request.query
    const f = filters(ctx)
    const key = query.filter ?? 'all'
    if (!Object.hasOwn(f, key)) badRequest('无效的地点筛选')
    const where = { AND: [placeFilter(appId, query), f[key as keyof typeof f]] }
    const { page, pageSize, skip } = socialPagination(query)
    const [rows, total] = await prisma.$transaction([
      prisma.discoverItem.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        include: {
          ...placeGallery,
          placeRelations: {
            where: relation,
            select: { saved: true, visited: true, rating: true, isPublic: true },
          },
          placeNotes: {
            where: { appId, content },
            take: 1,
            orderBy: [{ content: { createdAt: 'desc' } }, { contentId: 'desc' }],
            select: {
              contentId: true,
              visitStatus: true,
              rating: true,
              content: { select: { body: true, createdAt: true } },
            },
          },
        },
      }),
      prisma.discoverItem.count({ where }),
    ])
    const list = rows.map((row) => {
      const note = row.placeNotes[0]
      return {
        ...presentPlace(row, false, query),
        relation: row.placeRelations[0] ?? null,
        latestNote: note
          ? {
              noteId: note.contentId,
              status: note.visitStatus,
              rating: note.rating,
              text: note.content.body,
              createdAt: note.content.createdAt,
            }
          : null,
      }
    })
    const meta = pageMeta(page, pageSize, total)
    return { code: 0, message: 'ok', data: { list, ...meta, hasMore: skip + list.length < total }, meta }
  })

  app.get<ProfileRequest>('/users/:id/place-media', async (request) => {
    const { appId, content } = await profileContext(request)
    const where = photos(appId, content)
    const { page, pageSize, skip } = socialPagination(request.query)
    const [rows, total] = await prisma.$transaction([
      prisma.contentMedia.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [{ createdAt: 'desc' }, { sortOrder: 'asc' }, { id: 'desc' }],
        select: {
          contentId: true,
          mediaIdRelation: { select: { publicUrl: true } },
          contentIdRelation: { select: { placeNote: { select: { placeId: true } } } },
        },
      }),
      prisma.contentMedia.count({ where }),
    ])
    const data = rows.map((row) => ({
      noteId: row.contentId,
      placeId: row.contentIdRelation.placeNote!.placeId,
      url: row.mediaIdRelation.publicUrl,
    }))
    return { code: 0, message: 'ok', data, meta: pageMeta(page, pageSize, total) }
  })

  app.get<{ Querystring: Query }>('/places/map', async (request) => {
    const appId = request.appContext.id
    const viewer = request.currentUser!.id
    const query = request.query
    const scope = query.scope ?? 'everyone'
    if (!['everyone', 'mine', 'friends'].includes(scope)) badRequest('无效的地图范围')
    const { page, pageSize, skip } = socialPagination(query)
    const blocked = await blockedUserIds(appId, viewer)
    const active = { appId, status: 'active', deletedAt: null, id: { notIn: blocked } }
    const friends = await prisma.user.findMany({
      where: { ...active, ...mutual(appId, viewer) },
      select: { id: true },
    })
    const ids = new Set(friends.map((row) => row.id))
    const user: Prisma.UserWhereInput = { ...active, AND: [profileFilter(appId, viewer, request.tenant.rules.profile), profileFilter(appId, viewer, request.tenant.rules.places)] }
    if (scope === 'mine') user.id = viewer
    if (scope === 'friends') user.id = { in: [...ids] }
    const state = { appId, user, OR: [{ userId: viewer }, { isPublic: true }] }
    const note = { appId, content: { ...visibleNotes(appId, blocked, viewer, request.tenant.rules.places), visibility: 'place', authorIdRelation: user } }
    const where = placeFilter(appId, query)
    if (query.tag?.trim()) where.attributes = { path: '$.tag', equals: query.tag.trim() }
    if (scope !== 'everyone')
      where.AND = [{ OR: [{ placeRelations: { some: state } }, { placeNotes: { some: note } }] }]
    const [rows, total] = await prisma.$transaction([
      prisma.discoverItem.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
        include: {
          ...placeGallery,
          placeRelations: { where: state, select: { user: { select: person } } },
          placeNotes: {
            where: note,
            select: { content: { select: { authorIdRelation: { select: person } } } },
          },
        },
      }),
      prisma.discoverItem.count({ where }),
    ])
    const data = rows.map((row) => {
      const people = new Map(row.placeRelations.map((item) => [item.user.id, item.user]))
      for (const { content } of row.placeNotes)
        people.set(content.authorIdRelation.id, content.authorIdRelation)
      const peers = [...people.values()].filter((item) => ids.has(item.id))
      return {
        ...presentPlace(row, false, query),
        peopleCount: people.size,
        friendCount: peers.length,
        friends: peers
          .slice(0, 3)
          .map((item) => ({ userId: item.id, name: item.displayName, avatar: item.avatarUrl })),
      }
    })
    return { code: 0, message: 'ok', data, meta: pageMeta(page, pageSize, total) }
  })

  app.get<{ Querystring: Query }>('/friends/discover', async (request) => {
    const appId = request.appContext.id
    const viewer = request.currentUser!.id
    const blocked = await blockedUserIds(appId, viewer)
    const where: Prisma.UserWhereInput = {
      ...directoryFilter(appId, request.query),
      AND: [profileFilter(appId, viewer, request.tenant.rules.profile)],
      id: { notIn: [viewer, ...blocked] },
      NOT: mutual(appId, viewer),
      requestsSent: { none: { appId, recipientId: viewer, status: 'pending' } },
      requestsReceived: { none: { appId, senderId: viewer, status: 'pending' } },
    }
    const { page, pageSize, skip } = socialPagination(request.query)
    const [me, rows, total] = await prisma.$transaction([
      prisma.user.findFirstOrThrow({
        where: { appId, id: viewer },
        select: { ...fields, placeRelations: { where: { appId }, select: { placeId: true } } },
      }),
      prisma.user.findMany({
        where,
        select: directoryFields(appId, viewer, request.tenant.rules.places),
        skip,
        take: pageSize,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      }),
      prisma.user.count({ where }),
    ])
    const mine = new Set(me.placeRelations.map((row) => row.placeId))
    const interests = interestIds(me)
    const data = rows.map((user) => {
      const shared = [...interestIds(user)].filter((id) => interests.has(id))
      const commonPlaceCount = [...placeIds(user)].filter((id) => mine.has(id)).length
      return { ...card(user), commonInterests: shared, commonPlaceCount }
    })
    const meta = pageMeta(page, pageSize, total)
    return {
      code: 0,
      message: 'ok',
      data: { list: data, ...meta, hasMore: skip + data.length < total },
      meta,
    }
  })
}

function directoryFilter(appId: string, query: Query) {
  const where: Prisma.UserWhereInput = { appId, status: 'active', deletedAt: null }
  const term = query.q?.trim()
  if (term) where.OR = [{ id: term }, { displayName: { contains: term } }]
  if (query.city?.trim()) where.attributes = { path: '$.city', equals: query.city.trim() }
  return where
}

function directoryFields(appId: string, viewer: string, scope: string) {
  return {
    ...fields,
    placeRelations: {
      where: { appId, user: profileFilter(appId, viewer, scope), isPublic: true, place: placeFilter(appId, {}) },
      select: { placeId: true },
    },
    contentByAuthorId: {
      where: { ...visibleNotes(appId, [], viewer, scope), visibility: 'place' },
      select: { placeNote: { select: { placeId: true } } },
    },
  } satisfies Prisma.UserSelect
}

function placeIds(user: Prisma.UserGetPayload<{ select: ReturnType<typeof directoryFields> }>) {
  const ids = new Set(user.placeRelations.map((row) => row.placeId))
  for (const row of user.contentByAuthorId) if (row.placeNote) ids.add(row.placeNote.placeId)
  return ids
}
