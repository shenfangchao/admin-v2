import { notifyActivity } from '../services/notifications.js'
import { stage } from '../services/realtime-events.js'
import { addToList, readableLists } from './place-lists.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { badRequest, forbidden, notFound } from '../lib/errors.js'
import { jsonObject, pageMeta, stringArray } from '../lib/http.js'
import { blockedUserIds } from '../services/user-blocks.js'
import { profileFilter, lockActiveUsers, socialPagination, socialTransaction } from '../services/social-common.js'
import { placeFilter } from './places.js'

type Query = Record<string, string | undefined>
const author = { id: true, displayName: true, avatarUrl: true }
const kind = 'geo_note'
const noteInclude = {
  authorIdRelation: { select: author },
  placeNote: { include: { place: { select: { title: true, status: true } } } },
  contentMediaByContentId: {
    orderBy: { sortOrder: 'asc' },
    include: { mediaIdRelation: { select: { appId: true, publicUrl: true, mime: true, deletedAt: true } } },
  },
} satisfies Prisma.ContentInclude

function person(user: { id: string; displayName: string; avatarUrl: string | null }) {
  return { userId: user.id, name: user.displayName, avatar: user.avatarUrl }
}

function noteData(row: Prisma.ContentGetPayload<{ include: typeof noteInclude }>, viewer?: string) {
  const link = row.placeNote!
  const media = row.contentMediaByContentId
    .map((item) => item.mediaIdRelation)
    .filter((file) => file.appId === row.appId && !file.deletedAt)
    .map((file) => ({ url: file.publicUrl, mime: file.mime }))
  return {
    noteId: row.id,
    placeId: link.placeId,
    placeName: link.place.title,
    author: person(row.authorIdRelation),
    audience: row.authorId === viewer ? 'own' : 'public',
    status: link.visitStatus,
    rating: link.rating,
    text: row.body ?? '',
    media,
    images: media.map((item) => item.url),
    createdAt: row.createdAt,
    likeCount: row.likeCount,
    commentCount: row.commentCount,
  }
}

export function visibleNotes(appId: string, blocked: string[], viewer: string, scope: string): Prisma.ContentWhereInput {
  return {
    appId,
    kind,
    AND: [{ authorIdRelation: profileFilter(appId, viewer, scope) }],
    status: 'published',
    deletedAt: null,
    authorIdRelation: { appId, status: 'active', deletedAt: null, id: { notIn: blocked } },
    placeNote: { appId, place: placeFilter(appId, {}) },
  }
}

function ratingValue(value: unknown, ratings: string[]) {
  if (value === null) return null
  if (typeof value !== 'string' || !ratings.includes(value)) badRequest('无效的笔记评价')
  return value
}

async function notesPage(request: FastifyRequest, query: Query, id?: string) {
  const appId = request.appContext.id
  const viewer = request.currentUser!.id
  const blocked = await blockedUserIds(appId, viewer)
  const where = visibleNotes(appId, blocked, viewer, request.tenant.rules.places)
  const feed = query.feed || 'all'
  if (!['all', 'friends', 'place'].includes(feed)) badRequest('笔记分类无效')
  if (id) where.id = id
  if (query.authorId) where.authorId = query.authorId
  if (feed === 'place' && !query.placeId?.trim()) badRequest('缺少地点')
  if (query.placeId || query.city) {
    where.placeNote = { appId, placeId: query.placeId || undefined, place: placeFilter(appId, { city: query.city }) }
  }
  if (feed === 'friends') {
    where.authorIdRelation = {
      appId,
      status: 'active',
      deletedAt: null,
      id: { notIn: blocked },
      userFollowByFollowerId: { some: { appId, followingId: viewer } },
      userFollowByFollowingId: { some: { appId, followerId: viewer } },
    }
  }
  const { page, pageSize, skip } = socialPagination({ pageSize: '2', ...query })
  const [rows, total] = await prisma.$transaction([
    prisma.content.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip,
      take: pageSize,
      include: {
        ...noteInclude,
        contentReactionByContentId: { where: { appId, userId: viewer, type: 'like' }, select: { id: true } },
        _count: {
          select: {
            commentByContentId: {
              where: {
                appId,
                deletedAt: null,
                authorIdRelation: { appId, status: 'active', deletedAt: null, id: { notIn: blocked } },
              },
            },
          },
        },
      },
    }),
    prisma.content.count({ where }),
  ])
  // 笔记可公开展示，清单关联仍按查看者权限返回。
  const ids = rows.flatMap((row) => (row.placeNote?.listId ? [row.placeNote.listId] : []))
  const links = ids.length
    ? await prisma.placeList.findMany({
        where: { ...readableLists(appId, viewer, blocked, request.tenant.rules.places), id: { in: ids } },
        select: { id: true },
      })
    : []
  const list = rows.map((row) => ({
    ...(links.some((link) => link.id === row.placeNote?.listId) && { listId: row.placeNote?.listId }),
    ...noteData(row, viewer),
    liked: row.contentReactionByContentId.length > 0,
    commentCount: row._count.commentByContentId,
  }))
  if (id) {
    if (!list.length) notFound('笔记不可用')
    return { code: 0, message: 'ok', data: list[0], meta: {} }
  }
  const meta = pageMeta(page, pageSize, total)
  return { code: 0, message: 'ok', data: { list, ...meta, hasMore: skip + list.length < total }, meta }
}

export default async function placeNotes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)
  app.get<{ Querystring: Query }>('/notes', (request) => notesPage(request, request.query))
  app.get<{ Params: { id: string } }>('/notes/:id', (request) => notesPage(request, {}, request.params.id))
  app.get<{ Params: { id: string }; Querystring: Query }>('/places/:id/notes', (request) =>
    notesPage(request, { ...request.query, feed: 'place', placeId: request.params.id }),
  )

  app.post('/notes', async (request, reply) => {
    const appId = request.appContext.id
    const authorId = request.currentUser!.id
    const body = jsonObject(request.body)
    const { placeId, status } = body
    if (typeof placeId !== 'string' || !placeId.trim()) badRequest('缺少地点')
    if (status !== 'Visited' && status !== 'Want to try') badRequest('请选择到访状态')
    const rating = ratingValue(body.rating ?? null, request.tenant.options.ratings)
    if (rating && status !== 'Visited') badRequest('仅到访后可评价')
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    const ids = stringArray(body.mediaIds)
    if (stringArray(body.images).length) badRequest('请先上传媒体并提交 mediaIds')
    if ((!text && !ids.length) || text.length > 5000) badRequest('请填写笔记或添加媒体，文字最多 5000 字')
    if (ids.length > 7 || new Set(ids).size !== ids.length) badRequest('最多添加 7 个不重复的媒体文件')
    const result = await socialTransaction(async (tx) => {
      await lockActiveUsers(tx, appId, [authorId])
      const place = await tx.discoverItem.findFirst({
        where: { ...placeFilter(appId, {}), id: placeId },
        select: { id: true },
      })
      if (!place) notFound('地点不可用')
      if (ids.length) {
        const count = await tx.media.count({
          where: {
            appId,
            ownerId: authorId,
            category: 'content',
            id: { in: ids },
            deletedAt: null,
            status: 'active',
            OR: [{ mime: { startsWith: 'image/' } }, { mime: { startsWith: 'video/' } }],
          },
        })
        if (count !== ids.length) badRequest('只能关联本人上传的有效内容图片和视频')
      }
      const listId =
        body.listId == null || body.listId === ''
          ? null
          : await addToList(tx, appId, authorId, body.listId, place.id)
      // 笔记在地点模块公开，通用内容流只读取 public。
      const note = await tx.content.create({
        data: {
          appId,
          authorId,
          kind,
          visibility: 'place',
          body: text,
          tags: [],
          attributes: {},
          publishedAt: new Date(),
          placeNote: { create: { appId, listId, placeId: place.id, visitStatus: status, rating } },
          contentMediaByContentId: {
            create: ids.map((mediaId, sortOrder) => ({ mediaId, appId, sortOrder })),
          },
        },
        include: noteInclude,
      })
      if (status === 'Visited') {
        const keys = { appId, userId: authorId, placeId: place.id }
        const existing = await tx.userPlace.findUnique({ where: { appId_userId_placeId: keys } })
        if (!existing) await tx.userPlace.create({ data: { ...keys, visited: true } })
        else if (!existing.visited)
          await tx.userPlace.update({
            where: { appId_userId_placeId: keys },
            data: { visited: true, isPublic: false },
          })
      }
      return { ...noteData(note, authorId), ...(listId && { listId }) }
    })
    return reply.code(201).send({ code: 0, message: 'ok', data: { ...result, liked: false }, meta: {} })
  })

  for (const action of ['like', 'rating', 'delete'] as const) {
    app.post<{ Params: { id: string } }>('/notes/:id/' + action, async (request) => {
      const appId = request.appContext.id
      const userId = request.currentUser!.id
      const body = jsonObject(request.body)
      const blocked = await blockedUserIds(appId, userId)
      const data = await socialTransaction(async (tx) => {
        await lockActiveUsers(tx, appId, [userId])
        const note = await tx.content.findFirst({
          where: { ...visibleNotes(appId, blocked, userId, request.tenant.rules.places), id: request.params.id },
          include: { placeNote: true },
        })
        if (!note) notFound('笔记不可用')
        if (action === 'like') {
          if (typeof body.liked !== 'boolean') badRequest('请提供 liked 布尔值')
          const keys = { appId, userId, contentId: note.id, type: 'like' }
          const current = await tx.contentReaction.findUnique({
            where: { appId_contentId_userId_type: keys },
          })
          if (!!current === body.liked) return { liked: body.liked, likeCount: note.likeCount }
          if (body.liked) await tx.contentReaction.create({ data: { ...keys, attributes: {} } })
          else await tx.contentReaction.deleteMany({ where: keys })
          const updated = await tx.content.update({
            where: { id: note.id },
            data: { likeCount: { increment: body.liked ? 1 : -1 } },
          })
          if (body.liked) await notifyActivity(tx, appId, note.authorId, userId, 'note_like', note.id)
          stage(tx, {
            appId,
            actor: userId,
            channel: 'places',
            type: body.liked ? 'note.liked' : 'note.unliked',
            data: { noteId: note.id },
          })
          return { liked: body.liked, likeCount: updated.likeCount }
        }
        if (note.authorId !== userId) forbidden('只能操作自己的笔记')
        if (action === 'rating') {
          if (note.placeNote?.visitStatus !== 'Visited') badRequest('仅到访笔记可评价')
          const rating = ratingValue(body.rating, request.tenant.options.ratings)
          await tx.placeNote.update({ where: { contentId: note.id }, data: { rating } })
          return { rating }
        }
        await tx.content.update({
          where: { id: note.id },
          data: { status: 'deleted', deletedAt: new Date() },
        })
        return { noteId: note.id }
      })
      return { code: 0, message: 'ok', data, meta: {} }
    })
  }
}
