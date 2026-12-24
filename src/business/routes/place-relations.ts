import { ratings } from '../../module-options.js'
import { addToList, readableLists, removePlace } from './place-lists.js'
import type { FastifyInstance } from 'fastify'
import type { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { badRequest, notFound } from '../lib/errors.js'
import { jsonObject, pageMeta } from '../lib/http.js'
import { blockedUserIds, hasUserBlock } from '../services/user-blocks.js'
import { profileFilter, lockActiveUsers, socialPagination, socialTransaction } from '../services/social-common.js'
import { placeFilter, placeGallery, presentPlace } from './places.js'

type Query = Record<string, string | undefined>
const stateFields = { saved: true, visited: true, rating: true, isPublic: true }

export default async function placeRelations(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)

  for (const action of ['save', 'visit', 'rating', 'visibility'] as const) {
    app.post<{ Params: { id: string } }>('/places/:id/' + action, async (request) => {
      const appId = request.appContext.id
      const userId = request.currentUser!.id
      const placeId = request.params.id
      const body = jsonObject(request.body)
      const state = await socialTransaction(async (tx) => {
        await lockActiveUsers(tx, appId, [userId])
        const place = await tx.discoverItem.findFirst({
          where: { ...placeFilter(appId, {}), id: placeId },
          select: { id: true },
        })
        if (!place) notFound('地点不存在或已下架')
        const keys = { appId, userId, placeId: place.id }
        const where = { appId_userId_placeId: keys }
        const old = await tx.userPlace.findUnique({ where, select: stateFields })
        const next = old ? { ...old } : { saved: false, visited: false, rating: null, isPublic: false }
        let listId: string | null | undefined
        if (action === 'save') {
          if ('listId' in body) {
            if ('saved' in body && body.saved !== (body.listId !== null)) badRequest('收藏状态不一致')
            listId = body.listId === null ? null : await addToList(tx, appId, userId, body.listId, place.id)
            next.saved = !!listId
          } else {
            if (typeof body.saved !== 'boolean') badRequest('请提供 saved 布尔值')
            next.saved = body.saved
            if (!next.saved) listId = null
          }
          if (old && listId !== undefined) {
            const previous = await tx.userPlace.findUnique({
              where,
              select: { list: { select: { id: true, ownerId: true, status: true } } },
            })
            const list = previous?.list
            // 改变个人收藏时，不移除别人清单中的共享地点。
            if (list && list.id !== listId && list.ownerId === userId && list.status === 'published') {
              await removePlace(tx, appId, list.id, place.id)
              await tx.placeList.update({ where: { id: list.id }, data: { updatedAt: new Date() } })
            }
          }
        } else if (action === 'visit') {
          if (typeof body.visited !== 'boolean') badRequest('请提供 visited 布尔值')
          next.visited = body.visited
          if (!next.visited) next.rating = null
        } else if (action === 'rating') {
          const rating = body.rating
          if (rating !== null && (typeof rating !== 'string' || !request.tenant.options.ratings.includes(rating)))
            badRequest('无效的地点评价')
          if (rating && !next.visited) badRequest('请先标记到访')
          next.rating = rating
        } else {
          if (typeof body.isPublic !== 'boolean') badRequest('请提供 isPublic 布尔值')
          if (!old) badRequest('请先收藏或标记到访')
          next.isPublic = body.isPublic
        }

        // 公开仅针对已确认的状态，新增到访或更改评价需要重新确认。
        if (old && (old.saved !== next.saved || old.visited !== next.visited || old.rating !== next.rating)) {
          next.isPublic = false
        }
        if (!next.saved && !next.visited) {
          if (old) await tx.userPlace.delete({ where })
          return next
        }
        if (
          listId === undefined &&
          old &&
          old.saved === next.saved &&
          old.visited === next.visited &&
          old.rating === next.rating &&
          old.isPublic === next.isPublic
        )
          return old
        const data = { ...next, listId }
        const state = await tx.userPlace.upsert({
          where,
          create: { ...keys, ...data },
          update: data,
          select: stateFields,
        })
        return 'listId' in body && action === 'save' ? { ...state, listId } : state
      })
      return { code: 0, message: 'ok', data: state, meta: {} }
    })
  }

  for (const path of ['/places/saved', '/places/visited', '/users/:id/places']) {
    app.get<{ Params: { id?: string }; Querystring: Query }>(path, async (request) => {
      const appId = request.appContext.id
      const viewer = request.currentUser!.id
      const userId = request.params.id ?? viewer
      const profile = path === '/users/:id/places'
      const where: Prisma.UserPlaceWhereInput = {
        appId,
        userId,
        place: placeFilter(appId, request.query),
      }
      if (userId !== viewer) {
        const user = await prisma.user.findFirst({
          where: { appId, id: userId, status: 'active', deletedAt: null },
          select: { id: true },
        })
        if (!user || (await hasUserBlock(appId, viewer, userId))) notFound('用户不存在')
        where.isPublic = true
        where.user = profileFilter(appId, viewer, request.tenant.rules.places)
      }
      if (path === '/places/saved') where.saved = true
      if (path === '/places/visited') where.visited = true
      const { page, pageSize, skip } = socialPagination({ pageSize: profile ? '2' : '50', ...request.query })
      const [rows, total] = await prisma.$transaction([
        prisma.userPlace.findMany({
          where,
          skip,
          take: pageSize,
          orderBy: [{ updatedAt: 'desc' }, { placeId: 'asc' }],
          select: { ...stateFields, listId: userId === viewer, place: { include: placeGallery } },
        }),
        prisma.userPlace.count({ where }),
      ])
      const ids = rows.flatMap((row) => (row.listId ? [row.listId] : []))
      const accessible = ids.length
        ? await prisma.placeList.findMany({
            where: { ...readableLists(appId, viewer, await blockedUserIds(appId, viewer), request.tenant.rules.places), id: { in: ids } },
            select: { id: true },
          })
        : []
      const list = rows.map(({ place, listId, ...relation }) => ({
        ...presentPlace(place, false, request.query),
        relation: accessible.some((item) => item.id === listId) ? { ...relation, listId } : relation,
      }))
      const meta = pageMeta(page, pageSize, total)
      if (profile) {
        return { code: 0, message: 'ok', data: { list, ...meta, hasMore: skip + rows.length < total }, meta }
      }
      return { code: 0, message: 'ok', data: list, meta }
    })
  }

  app.get<{ Params: { id: string }; Querystring: Query }>('/places/:id/people', async (request) => {
    const appId = request.appContext.id
    const viewer = request.currentUser!.id
    const placeId = request.params.id
    const place = await prisma.discoverItem.findFirst({
      where: { ...placeFilter(appId, {}), id: placeId },
      select: { id: true },
    })
    if (!place) notFound('地点不存在或已下架')
    const blocked = await blockedUserIds(appId, viewer)
    // 公开笔记和个人地点权限分别判断，发布笔记不公开私密收藏。
    const relation = { appId, placeId, OR: [{ isPublic: true }, { userId: viewer }] }
    const notes = {
      appId,
      kind: 'geo_note',
      status: 'published',
      deletedAt: null,
      placeNote: { appId, placeId },
    }
    const filter = request.query.filter
    const where: Prisma.UserWhereInput = {
      appId, status: 'active', deletedAt: null, id: { notIn: blocked },
      AND: [profileFilter(appId, viewer, request.tenant.rules.profile), profileFilter(appId, viewer, request.tenant.rules.places)],
    }
    if (filter === 'saved') where.placeRelations = { some: { ...relation, saved: true } }
    else if (filter === 'shared') where.contentByAuthorId = { some: notes }
    else if (filter === 'visited') {
      where.OR = [
        { placeRelations: { some: { ...relation, visited: true } } },
        { contentByAuthorId: { some: { ...notes, placeNote: { appId, placeId, visitStatus: 'Visited' } } } },
      ]
    } else if (filter && (filter === 'low' || ratings.includes(filter))) {
      const rating = filter === 'low' ? { in: ['Okay', 'Disliked'] } : filter
      where.OR = [
        { placeRelations: { some: { ...relation, rating } } },
        { contentByAuthorId: { some: { ...notes, placeNote: { appId, placeId, rating } } } },
      ]
    } else if (!filter || filter === 'all') {
      where.OR = [{ placeRelations: { some: relation } }, { contentByAuthorId: { some: notes } }]
    } else badRequest('筛选条件无效')
    const { page, pageSize, skip } = socialPagination(request.query)
    const [rows, total] = await prisma.$transaction([
      prisma.user.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: { id: 'asc' },
        select: {
          id: true,
          displayName: true,
          avatarUrl: true,
          placeRelations: { where: relation, select: { saved: true, visited: true, rating: true } },
          contentByAuthorId: {
            where: notes,
            select: { placeNote: { select: { visitStatus: true, rating: true } } },
          },
        },
      }),
      prisma.user.count({ where }),
    ])
    const list = rows.map((user) => {
      const state = user.placeRelations[0]
      const values = new Set<string>()
      if (state?.rating) values.add(state.rating)
      let visited = state?.visited ?? false
      for (const item of user.contentByAuthorId) {
        if (item.placeNote?.visitStatus === 'Visited') visited = true
        if (item.placeNote?.rating) values.add(item.placeNote.rating)
      }
      return {
        person: { userId: user.id, name: user.displayName, avatar: user.avatarUrl },
        saved: state?.saved ?? false,
        visited,
        shared: user.contentByAuthorId.length > 0,
        ratings: [...values],
      }
    })
    const meta = pageMeta(page, pageSize, total)
    return { code: 0, message: 'ok', data: { list, ...meta, hasMore: skip + list.length < total }, meta }
  })
}
