import type { FastifyInstance } from 'fastify'
import type { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { sha256 } from '../lib/crypto.js'
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js'
import { jsonObject, pageMeta, stringArray } from '../lib/http.js'
import { feeRule, listBusiness } from '../services/business-fees.js'
import { sendDirectMessage } from '../services/direct-messages.js'
import { requirePlaceSession } from '../services/place-session.js'
import { lockActiveUsers, socialPagination, socialTransaction } from '../services/social-common.js'
import { blockedUserIds } from '../services/user-blocks.js'
import { addToList, readableLists } from './place-lists.js'
import { visibleNotes } from './place-notes.js'
import { placeFilter } from './places.js'

type Tx = Prisma.TransactionClient
type Params = { id: string }
const key = 'place_reset'

function placeIds(value: unknown) {
  if (!Array.isArray(value)) badRequest('请提供地点编号数组')
  const ids = stringArray(value)
  if (ids.length > 100 || ids.some((id) => !id.trim()) || new Set(ids).size !== ids.length) {
    badRequest('每组最多 100 个地点，编号不能为空或重复')
  }
  return ids
}

export function parseRule(value: unknown) {
  const body = jsonObject(value)
  if (typeof body.enabled !== 'boolean' || !Array.isArray(body.lists) || body.lists.length > 10) {
    badRequest('请设置开关及最多 10 个初始清单')
  }
  const lists = body.lists.map((item) => {
    const row = jsonObject(item)
    if (typeof row.title !== 'string' || !row.title.trim() || row.title.trim().length > 100)
      badRequest('请填写初始清单名称')
    return { title: row.title.trim(), placeIds: placeIds(row.placeIds) }
  })
  if (new Set(lists.map((list) => list.title)).size !== lists.length) badRequest('初始清单名称不能重复')
  return { enabled: body.enabled, visited: placeIds(body.visited), lists }
}

async function getRule(tx: Tx, appId: string) {
  const row = await tx.appSetting.findUnique({ where: { appId_key: { appId, key } } })
  return parseRule(row?.value ?? { enabled: false, visited: [], lists: [] })
}

export async function checkPlaces(tx: Tx, appId: string, rule: ReturnType<typeof parseRule>) {
  const ids = [...new Set([...rule.visited, ...rule.lists.flatMap((list) => list.placeIds)])]
  if (!ids.length) return
  const rows = await tx.discoverItem.findMany({
    where: { ...placeFilter(appId, {}), id: { in: ids } },
    select: { id: true },
  })
  const available = new Set(rows.map((row) => row.id))
  if (ids.some((id) => !available.has(id))) badRequest('初始地点不可用，请检查当前应用的已发布地点')
}

async function resetPlan(tx: Tx, appId: string, userId: string, sessionId: string) {
  const rule = await getRule(tx, appId)
  if (!rule.enabled) forbidden('当前应用未开启地点重置')
  const fee = await feeRule(tx, appId, listBusiness)
  // 避免通过重复重置绕过建单费用和免费次数。
  const paidLists = fee.enabled && fee.price > 0
  if (paidLists) rule.lists = []
  await checkPlaces(tx, appId, rule)
  const paid = await tx.businessUsage.findMany({
    where: { appId, userId, businessType: listBusiness, transactionId: { not: null } },
    select: { resultId: true },
  })
  const lists = await tx.placeList.findMany({
    where: {
      appId,
      ownerId: userId,
      status: 'published',
      id: { notIn: paid.flatMap((row) => (row.resultId ? [row.resultId] : [])) },
      members: { none: {} },
      saves: { none: { userId: { not: userId } } },
      notes: { none: { content: { authorId: { not: userId } } } },
    },
    select: { id: true, updatedAt: true },
    orderBy: { id: 'asc' },
  })
  const records = await tx.userPlace.findMany({
    where: { appId, userId },
    orderBy: { placeId: 'asc' },
  })
  const notes = await tx.content.findMany({
    where: { appId, authorId: userId, kind: 'geo_note', deletedAt: null, placeNote: { appId } },
    select: { id: true, updatedAt: true, placeNote: { select: { listId: true, rating: true } } },
    orderBy: { id: 'asc' },
  })
  const token = sha256(JSON.stringify({ appId, userId, sessionId, rule, paidLists, lists, records, notes }))
  return {
    lists,
    notes,
    rule,
    summary: {
      token,
      paidLists,
      saved: records.filter((row) => row.saved).length,
      visited: records.filter((row) => row.visited).length,
      notes: notes.length,
      lists: lists.length,
      restoreVisited: rule.visited,
      restoreLists: rule.lists,
    },
  }
}

export default async function placeActions(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)
  app.addHook('preHandler', requirePlaceSession)

  app.post<{ Params: Params }>('/notes/:id/list', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const body = jsonObject(request.body)
    const data = await socialTransaction(async (tx) => {
      await lockActiveUsers(tx, appId, [userId])
      const note = await tx.content.findFirst({
        where: { ...visibleNotes(appId, [], userId, request.tenant.rules.places), id: request.params.id, authorId: userId },
        select: { id: true, placeNote: true },
      })
      if (!note?.placeNote) notFound('笔记不可用')
      const { placeId } = note.placeNote
      // 只移动笔记关联，旧清单中的地点可能还有其他用途。
      const listId = body.listId === null ? null : await addToList(tx, appId, userId, body.listId, placeId)
      await tx.placeNote.update({ where: { contentId: note.id }, data: { listId } })
      return { noteId: note.id, placeId, listId }
    })
    return { code: 0, message: 'ok', data, meta: {} }
  })

  app.get<{ Querystring: Record<string, string | undefined> }>('/lists/shareable', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const { page, pageSize, skip } = socialPagination(request.query)
    const where = readableLists(appId, userId, await blockedUserIds(appId, userId), request.tenant.rules.places)
    where.visibility = 'public'
    where.OR = [{ ownerId: userId }, { members: { some: { userId, accepted: true } } }]
    const [rows, total] = await prisma.$transaction([
      prisma.placeList.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
        select: { id: true, title: true, ownerId: true },
      }),
      prisma.placeList.count({ where }),
    ])
    const list = rows.map((row) => ({ listId: row.id, title: row.title, ownerId: row.ownerId }))
    const meta = pageMeta(page, pageSize, total)
    return { code: 0, message: 'ok', data: { list, ...meta, hasMore: skip + list.length < total }, meta }
  })

  for (const resource of ['places', 'notes']) {
    app.post<{ Params: Params }>('/' + resource + '/:id/share', async (request) => {
      const appId = request.appContext.id
      const userId = request.currentUser!.id
      const id = request.params.id
      let placeId: string | undefined
      if (resource === 'notes') {
        const note = await prisma.content.findFirst({
          where: { ...visibleNotes(appId, await blockedUserIds(appId, userId), userId, request.tenant.rules.places), id, visibility: 'place' },
          select: { placeNote: { select: { placeId: true } } },
        })
        placeId = note?.placeNote?.placeId
      } else {
        const place = await prisma.discoverItem.findFirst({
          where: { ...placeFilter(appId, {}), id },
          select: { id: true },
        })
        placeId = place?.id
      }
      if (!placeId) notFound('分享内容不可用')
      const body = jsonObject(request.body)
      if (!Object.keys(body).length) return { code: 0, message: 'ok', data: { placeId }, meta: {} }
      const { conversationId, externalId } = body
      if (typeof conversationId !== 'string' || !conversationId.trim()) badRequest('请选择私信会话')
      if (typeof externalId !== 'string' || !externalId.trim()) badRequest('请提供消息防重编号')
      const conversation = await prisma.conversation.findFirst({
        where: { id: conversationId, appId, type: 'direct', deletedAt: null },
        select: { id: true },
      })
      if (!conversation) notFound('私信会话不可用')
      const result = await sendDirectMessage(appId, userId, conversation.id, {
        type: 'text',
        body: '[Place]',
        externalId,
        attributes: { placeId },
      })
      return {
        code: 0,
        message: 'ok',
        data: { placeId, messageId: result.message.id, created: result.created },
        meta: {},
      }
    })
  }

  app.get('/places/reset/preview', async (request, reply) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    reply.header('Cache-Control', 'no-store')
    const plan = await prisma.$transaction((tx) =>
      resetPlan(tx, appId, userId, request.authToken!.sessionId!),
    )
    const expires = Date.now() + 300000
    return {
      code: 0,
      message: 'ok',
      data: { ...plan.summary, token: expires + '.' + sha256(plan.summary.token + ':' + expires) },
      meta: {},
    }
  })

  app.post('/places/reset', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const body = jsonObject(request.body)
    if (body.confirm !== true || typeof body.token !== 'string') badRequest('请先预览并确认重置')
    const data = await socialTransaction(async (tx) => {
      await lockActiveUsers(tx, appId, [userId])
      // 重置与后台修改开关、建单价格以及协作邀请串行执行。
      await tx.$queryRaw`SELECT id FROM app_settings WHERE app_id = ${appId} AND \`key\` = ${key} FOR UPDATE`
      await tx.$queryRaw`SELECT app_id FROM business_fees WHERE app_id = ${appId} AND business_type = ${listBusiness} FOR UPDATE`
      await tx.$queryRaw`SELECT id FROM place_lists WHERE app_id = ${appId} AND owner_id = ${userId} FOR UPDATE`
      const { lists, notes, rule, summary } = await resetPlan(
        tx,
        appId,
        userId,
        request.authToken!.sessionId!,
      )
      const expires = Number(String(body.token).split('.')[0])
      if (
        !Number.isSafeInteger(expires) ||
        expires < Date.now() ||
        expires > Date.now() + 300000 ||
        body.token !== expires + '.' + sha256(summary.token + ':' + expires)
      )
        throw new AppError(409, 'RESET_CHANGED', '数据已变更，请重新预览')
      await tx.content.updateMany({
        where: { appId, authorId: userId, id: { in: notes.map((row) => row.id) } },
        data: { status: 'deleted', deletedAt: new Date() },
      })
      await tx.userPlace.deleteMany({ where: { appId, userId } })
      await tx.placeList.deleteMany({
        where: { appId, ownerId: userId, id: { in: lists.map((row) => row.id) } },
      })
      for (const placeId of rule.visited) {
        await tx.userPlace.create({ data: { appId, userId, placeId, visited: true, isPublic: false } })
      }
      for (const list of rule.lists) {
        await tx.placeList.create({
          data: {
            appId,
            ownerId: userId,
            title: list.title,
            visibility: 'private',
            items: { create: list.placeIds.map((placeId, position) => ({ placeId, position })) },
          },
        })
      }
      return { visited: rule.visited.length, lists: rule.lists.length, removedNotes: notes.length }
    })
    return { code: 0, message: 'ok', data, meta: {} }
  })
}
