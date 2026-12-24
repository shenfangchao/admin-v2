import { ruleFor } from '../../catalog.js'
import { notifyActivity } from '../services/notifications.js'
import { stage } from '../services/realtime-events.js'
import { randomUUID } from 'node:crypto'
import { sha256 } from '../lib/crypto.js'
import { applyFee, listBusiness } from '../services/business-fees.js'
import type { FastifyInstance } from 'fastify'
import type { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js'
import { jsonObject, pageMeta, stringArray } from '../lib/http.js'
import { sendDirectMessage } from '../services/direct-messages.js'
import { blockedUserIds } from '../services/user-blocks.js'
import {
  profileFilter,
  ensureNotBlocked,
  lockActiveUsers,
  socialPagination,
  socialTransaction,
} from '../services/social-common.js'
import { placeFilter } from './places.js'

type Query = Record<string, string | undefined>
type Tx = Prisma.TransactionClient
type Params = { id: string }
const ok = (data: unknown) => ({ code: 0, message: 'ok', data, meta: {} })

export function readableLists(appId: string, userId: string, blocked: string[], scope: string): Prisma.PlaceListWhereInput {
  return {
    appId,
    status: 'published',
    owner: { appId, status: 'active', deletedAt: null, id: { notIn: blocked }, AND: [profileFilter(appId, userId, scope)] },
    OR: [{ ownerId: userId }, { visibility: 'public' }, { members: { some: { userId, accepted: true } } }],
  }
}

function details(appId: string, blocked: string[], admin = false) {
  return {
    owner: { select: { displayName: true } },
    cover: { select: { publicUrl: true, deletedAt: true, status: true } },
    members: {
      where: { user: { appId, status: 'active', deletedAt: null, id: { notIn: blocked } } },
      select: { userId: true, accepted: true },
    },
    items: {
      orderBy: { position: 'asc' },
      where: { place: placeFilter(appId, {}, admin) },
      select: {
        place: {
          select: {
            id: true,
            title: true,
            status: true,
            discoverMediaByDiscoverItemId: {
              where: { appId, mediaIdRelation: { appId, status: 'active', deletedAt: null } },
              orderBy: { sortOrder: 'asc' },
              take: 1,
              select: { mediaIdRelation: { select: { publicUrl: true } } },
            },
          },
        },
      },
    },
    _count: { select: { notes: { where: { appId, content: { deletedAt: null } } } } },
  } satisfies Prisma.PlaceListInclude
}

function present(row: Prisma.PlaceListGetPayload<{ include: ReturnType<typeof details> }>, viewer?: string) {
  const places = row.items.map((item) => item.place)
  const cover = row.cover?.status === 'active' && !row.cover.deletedAt ? row.cover.publicUrl : ''
  const auto = places.find((place) => place.discoverMediaByDiscoverItemId.length)
  const collaborators = row.members.filter((member) => member.accepted).map((member) => member.userId)
  const owner = !viewer || viewer === row.ownerId
  return {
    listId: row.id,
    title: row.title,
    description: row.description,
    visibility: row.visibility,
    ownerId: row.ownerId,
    ownerName: row.owner.displayName,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    automaticCover: !cover,
    cover: cover || auto?.discoverMediaByDiscoverItemId[0]?.mediaIdRelation.publicUrl || '',
    placeIds: places.map((place) => place.id),
    placeCount: places.length,
    collaboratorIds: owner || collaborators.includes(viewer) ? collaborators : [],
    pendingInviteIds: owner
      ? row.members.filter((member) => !member.accepted).map((member) => member.userId)
      : [],
    ...(!viewer && {
      status: row.status,
      noteCount: row._count.notes,
      places: places.map(({ id, title, status }) => ({ id, title, status })),
    }),
  }
}

// 写入前串行锁定清单，避免同时编辑时覆盖顺序或越过权限变更。
async function lockList(tx: Tx, appId: string, userId: string, id: string) {
  const rows = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM place_lists WHERE app_id = ${appId} AND id = ${id} FOR UPDATE`
  if (!rows.length) notFound('清单不可用')
  const row = await tx.placeList.findFirst({
    where: { id, appId, status: 'published', owner: { appId, deletedAt: null, status: 'active' } },
    include: { members: { where: { userId } } },
  })
  if (!row) notFound('清单不可用')
  if (row.ownerId !== userId) {
    const feature = await tx.appFeature.findFirst({ where: { appId, key: 'places', enabled: true } })
    const scope = ruleFor('places', feature?.config)
    if (!feature || !await tx.user.count({ where: {
      appId, id: row.ownerId, AND: [profileFilter(appId, userId, scope)],
    } })) forbidden('清单不可见')
  }
  await ensureNotBlocked(tx, appId, userId, row.ownerId)
  return row
}

async function insertPlace(tx: Tx, listId: string, placeId: string) {
  const last = await tx.placeListItem.aggregate({ where: { listId }, _max: { position: true } })
  await tx.placeListItem.upsert({
    where: { listId_placeId: { listId, placeId } },
    update: {},
    create: { listId, placeId, position: (last._max.position ?? -1) + 1 },
  })
}

export async function addToList(tx: Tx, appId: string, userId: string, id: unknown, placeId: string) {
  if (typeof id !== 'string' || !id.trim()) badRequest('清单编号无效')
  const row = await lockList(tx, appId, userId, id)
  if (row.ownerId !== userId && !row.members[0]?.accepted) forbidden('没有清单编辑权限')
  await insertPlace(tx, row.id, placeId)
  await tx.placeList.update({ where: { id: row.id }, data: { updatedAt: new Date() } })
  stage(tx, { appId, actor: userId, channel: 'places', type: 'list.updated', data: { listId: row.id } })
  return row.id
}

export async function removePlace(tx: Tx, appId: string, listId: string, placeId: string) {
  await tx.placeListItem.deleteMany({ where: { listId, placeId } })
  await tx.userPlace.updateMany({ where: { appId, listId, placeId }, data: { listId: null } })
  await tx.placeNote.updateMany({ where: { appId, listId, placeId }, data: { listId: null } })
}

async function fields(tx: Tx, appId: string, userId: string, body: Record<string, unknown>) {
  const data: { title?: string; description?: string; visibility?: string; coverId?: string | null } = {}
  if (body.title !== undefined) {
    if (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > 100)
      badRequest('清单名称应为 1 到 100 字')
    data.title = body.title.trim()
  }
  if (body.description !== undefined) {
    if (typeof body.description !== 'string' || body.description.length > 500) badRequest('简介最多 500 字')
    data.description = body.description.trim()
  }
  if (body.visibility !== undefined) {
    if (body.visibility !== 'private' && body.visibility !== 'public') badRequest('清单可见性无效')
    data.visibility = body.visibility
  }
  if (body.cover && !body.coverId) badRequest('请先上传封面并提交 coverId')
  if (body.coverId === null || body.cover === '') data.coverId = null
  else if (body.coverId !== undefined) {
    if (typeof body.coverId !== 'string') badRequest('封面无效')
    const file = await tx.media.findFirst({
      where: {
        appId,
        ownerId: userId,
        id: body.coverId,
        status: 'active',
        deletedAt: null,
        category: 'content',
        mime: { startsWith: 'image/' },
      },
    })
    if (!file) badRequest('请使用本人上传的图片')
    data.coverId = file.id
  }
  return data
}

export default async function placeLists(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)
  app.get<{ Querystring: Query }>('/lists', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const blocked = await blockedUserIds(appId, userId)
    const where = readableLists(appId, userId, blocked, request.tenant.rules.places)
    const { ownerId, scope } = request.query
    if (scope === 'invites') {
      where.OR = [{ members: { some: { userId, accepted: false } } }]
    } else if (scope === 'recommended') {
      where.ownerId = { not: userId }
      where.visibility = 'public'
    } else if (ownerId) {
      where.ownerId = ownerId
      where.visibility = 'public'
    } else {
      where.OR = [{ ownerId: userId }, { members: { some: { userId, accepted: true } } }]
    }
    const { page, pageSize, skip } = socialPagination({ pageSize: '8', ...request.query })
    const [rows, total] = await prisma.$transaction([
      prisma.placeList.findMany({
        where,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        skip,
        take: pageSize,
        include: details(appId, blocked),
      }),
      prisma.placeList.count({ where }),
    ])
    const list = rows.map((row) =>
      scope === 'invites'
        ? { listId: row.id, title: row.title, ownerId: row.ownerId, ownerName: row.owner.displayName }
        : present(row, userId),
    )
    const meta = pageMeta(page, pageSize, total)
    return { ...ok({ list, ...meta, hasMore: skip + rows.length < total }), meta }
  })

  app.get<{ Params: Params }>('/lists/:id', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const blocked = await blockedUserIds(appId, userId)
    const row = await prisma.placeList.findFirst({
      where: { ...readableLists(appId, userId, blocked, request.tenant.rules.places), id: request.params.id },
      include: details(appId, blocked),
    })
    if (!row) notFound('清单不可用')
    return ok(present(row, userId))
  })

  app.post<{ Params: Params }>('/lists/:id/share', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const row = await prisma.placeList.findFirst({
      where: {
        ...readableLists(appId, userId, await blockedUserIds(appId, userId), request.tenant.rules.places),
        id: request.params.id,
        visibility: 'public',
      },
      select: { id: true },
    })
    if (!row) notFound('仅可分享公开清单')
    // 卡片只传引用，打开时按接收者当前权限读取。
    const { conversationId, externalId } = jsonObject(request.body)
    if (conversationId === undefined) return ok({ listId: row.id })
    if (typeof conversationId !== 'string' || !conversationId.trim()) badRequest('请选择私信会话')
    if (typeof externalId !== 'string' || !externalId.trim()) badRequest('请提供消息防重编号')
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, appId, type: 'direct', deletedAt: null },
      select: { id: true },
    })
    if (!conversation) notFound('私信会话不可用')
    const result = await sendDirectMessage(appId, userId, conversation.id, {
      type: 'text',
      body: '[Place list]',
      externalId,
      attributes: { listId: row.id },
    })
    return ok({ listId: row.id, messageId: result.message.id, created: result.created })
  })

  app.post('/lists', async (request, reply) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const body = jsonObject(request.body)
    const ids = [...new Set(stringArray(body.placeIds))]
    if (ids.length > 100) badRequest('单次最多添加 100 个地点')
    const result = await socialTransaction(async (tx) => {
      await lockActiveUsers(tx, appId, [userId])
      const data = await fields(tx, appId, userId, body)
      if (!data.title) badRequest('请填写清单名称')
      const count = await tx.discoverItem.count({ where: { ...placeFilter(appId, {}), id: { in: ids } } })
      if (count !== ids.length) badRequest('包含不可用地点')
      const fee = await applyFee(tx, {
        appId,
        userId,
        businessType: listBusiness,
        requestId: body.requestId,
        expectedPrice: body.expectedPrice,
        digest: sha256(JSON.stringify({ ...data, ids })),
        resultId: randomUUID(),
      })
      if (fee.error) return { error: fee.error }
      if (fee.replay) {
        const row = await tx.placeList.findFirst({
          where: { id: fee.resultId, appId, ownerId: userId, status: 'published' },
          include: details(appId, []),
        })
        if (!row) throw new AppError(409, 'REQUEST_ALREADY_PROCESSED', '请求已完成，清单已不可用')
        return { row, fee }
      }
      const row = await tx.placeList.create({
        data: {
          ...data,
          id: fee.resultId,
          title: data.title,
          appId,
          ownerId: userId,
          items: { create: ids.map((placeId, position) => ({ placeId, position })) },
        },
        include: details(appId, []),
      })
      return { row, fee }
    })
    if (result.error) throw result.error
    const data = present(result.row, userId)
    if (result.fee.charged === undefined) return reply.code(201).send(ok(data))
    return reply.code(result.fee.replay ? 200 : 201).send(
      ok({
        ...data,
        charged: result.fee.charged,
        idempotent: result.fee.replay,
      }),
    )
  })

  app.post<{ Params: Params }>('/lists/:id', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const body = jsonObject(request.body)
    const invites = [...new Set(stringArray(body.invite))]
    if (invites.length > 30) badRequest('单次最多邀请 30 人')
    const blocked = await blockedUserIds(appId, userId)
    const row = await socialTransaction(async (tx) => {
      await lockActiveUsers(tx, appId, [userId, ...invites])
      const list = await lockList(tx, appId, userId, request.params.id)
      const id = list.id
      if (list.ownerId !== userId) {
        if (
          !list.members[0]?.accepted ||
          Object.keys(body).some((key) => !['placeId', 'removePlaceId'].includes(key))
        ) {
          forbidden('协作者只能增删地点')
        }
      }
      const data = await fields(tx, appId, userId, body)
      if (body.placeId !== undefined) {
        if (typeof body.placeId !== 'string') badRequest('无效地点')
        const place = await tx.discoverItem.findFirst({
          where: { ...placeFilter(appId, {}), id: body.placeId },
        })
        if (!place) notFound('地点不可用')
        await insertPlace(tx, id, place.id)
      }
      if (body.removePlaceId !== undefined) {
        if (typeof body.removePlaceId !== 'string') badRequest('无效地点')
        await removePlace(tx, appId, id, body.removePlaceId)
      }
      for (const target of invites) {
        if (target === userId) badRequest('不能邀请自己')
        await ensureNotBlocked(tx, appId, userId, target)
        const added = await tx.placeListMember.createMany({
          data: [{ listId: id, userId: target }],
          skipDuplicates: true,
        })
        if (added.count)
          stage(tx, {
            appId,
            actor: userId,
            channel: 'places',
            type: 'list.invited',
            users: [target],
            data: { listId: id },
          })
      }
      if (body.removeMemberId !== undefined) {
        const target = body.removeMemberId
        if (typeof target !== 'string' || target === userId) badRequest('无效成员')
        await tx.placeListMember.deleteMany({ where: { listId: id, userId: target } })
        await tx.userPlace.updateMany({
          where: { appId, userId: target, listId: id },
          data: { listId: null },
        })
      }
      stage(tx, { appId, actor: userId, channel: 'places', type: 'list.updated', data: { listId: id } })
      return tx.placeList.update({
        where: { id },
        data: { ...data, updatedAt: new Date() },
        include: details(appId, blocked),
      })
    })
    return ok(present(row, userId))
  })

  app.post<{ Params: Params }>('/lists/:id/invitation', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const { accepted } = jsonObject(request.body)
    if (typeof accepted !== 'boolean') badRequest('请提供邀请答复')
    await socialTransaction(async (tx) => {
      await lockActiveUsers(tx, appId, [userId])
      const row = await lockList(tx, appId, userId, request.params.id)
      if (!row.members.length || row.members[0]?.accepted) notFound('邀请不可用')
      const where = { listId_userId: { listId: row.id, userId } }
      if (accepted) await tx.placeListMember.update({ where, data: { accepted } })
      else await tx.placeListMember.delete({ where })
      await notifyActivity(tx, appId, row.ownerId, userId, accepted ? 'list_accepted' : 'list_declined', row.id)
      stage(tx, {
        appId,
        actor: userId,
        channel: 'places',
        type: accepted ? 'list.invitation.accepted' : 'list.invitation.declined',
        data: { listId: row.id },
      })
    })
    return ok({ accepted })
  })

  app.delete<{ Params: Params }>('/lists/:id', async (request) => {
    const appId = request.appContext.id
    const ownerId = request.currentUser!.id
    const removed = await prisma.placeList.deleteMany({
      where: { appId, ownerId, id: request.params.id, status: 'published' },
    })
    if (!removed.count) notFound('清单不可用')
    return ok({ listId: request.params.id })
  })
}
