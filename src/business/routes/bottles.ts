import type { DriftBottle } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import { prisma } from '../lib/prisma.js'
import { jsonObject, pageMeta } from '../lib/http.js'
import { bottleReplyResponse } from '../services/bottle-conversations.js'
import { bottleReplyStage, bottleWaitingForReply } from '../services/bottle-reply-stage.js'
import { readConversation, visibleMessageFilter } from '../services/direct-messages.js'
import { badRequest } from '../lib/errors.js'
import { socialPagination, socialTransaction } from '../services/social-common.js'
import { blockedUserIds } from '../services/user-blocks.js'
import { publicUser } from '../lib/dto.js'
import {
  bottleRules,
  bottleUsage,
  bottleResponse,
  ownBottle,
  throwBottle,
  pickBottle,
  replyBottle,
} from '../services/bottles.js'

export default async function bottleRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)
  app.addHook('preHandler', async (request) => {
    await bottleRules(request.appContext.id)
  })
  app.get('/usage', async (request) => ({
    data: await bottleUsage(request.appContext.id, request.currentUser!.id),
    meta: {},
  }))
  app.post<{ Body: { text?: string; requestId?: string } }>('/', async (request, reply) => {
    const bottle = await throwBottle(request.appContext.id, request.currentUser!.id, request.body || {})
    return reply.code(201).send({ data: bottleResponse(bottle, request.currentUser!.id), meta: {} })
  })
  app.post<{ Body: { requestId?: string } }>('/pick', async (request) => {
    const bottle = await pickBottle(request.appContext.id, request.currentUser!.id, request.body?.requestId)
    return { data: bottleResponse(bottle, request.currentUser!.id), meta: {} }
  })
  app.get<{ Querystring: Record<string, string> }>('/', async (request) => {
    const appId = request.appContext.id,
      userId = request.currentUser!.id
    const excluded = await blockedUserIds(appId, userId)
    const where = {
      appId,
      status: { not: 'removed' },
      userId: { notIn: excluded },
      AND: [
        { OR: [{ userId }, { pickerId: userId }] },
        { OR: [{ pickerId: null }, { pickerId: { notIn: excluded } }] },
      ],
    }
    const { page, pageSize, skip } = socialPagination(request.query)
    const [rows, total] = await Promise.all([
      prisma.driftBottle.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
      }),
      prisma.driftBottle.count({ where }),
    ])
    const data = await Promise.all(
      rows.map(async (row) => {
        const bottle = await socialTransaction((tx) => ownBottle(tx, appId, userId, row.id))
        return { ...bottleResponse(bottle, userId), ...(await bottleMessageState(appId, userId, bottle)) }
      }),
    )
    return { data, meta: pageMeta(page, pageSize, total) }
  })
  app.get<{ Params: { id: string } }>('/:id', async (request) => {
    const appId = request.appContext.id,
      userId = request.currentUser!.id
    const bottle = await socialTransaction((tx) => ownBottle(tx, appId, userId, request.params.id))
    const [users, state, rules] = await Promise.all([
      prisma.user.findMany({
        where: { appId, id: { in: [bottle.userId, ...(bottle.pickerId ? [bottle.pickerId] : [])] } },
      }),
      bottleMessageState(appId, userId, bottle),
      bottleRules(appId),
    ])
    let waitingForReply = false
    if (rules.firstReplyOnly && bottle.conversationId) {
      const conversation = await prisma.conversation.findUnique({
        where: { id: bottle.conversationId },
        select: { attributes: true },
      })
      const stage = await bottleReplyStage(prisma, bottle, conversation?.attributes)
      waitingForReply = bottleWaitingForReply(stage, bottle.userId, userId)
    }
    return {
      data: { ...bottleResponse(bottle, userId), ...state, waitingForReply, users: users.map(publicUser) },
      meta: {},
    }
  })
  app.get<{ Params: { id: string }; Querystring: Record<string, string> }>(
    '/:id/replies',
    async (request) => {
      const appId = request.appContext.id,
        userId = request.currentUser!.id
      const bottle = await socialTransaction((tx) => ownBottle(tx, appId, userId, request.params.id))
      const { page, pageSize, skip } = socialPagination(request.query)
      if (!bottle.conversationId) return { data: [], meta: pageMeta(page, pageSize, 0) }
      const state = await prisma.conversationState.findUnique({
        where: { appId_conversationId_userId: { appId, conversationId: bottle.conversationId, userId } },
      })
      const where = {
        appId,
        conversationId: bottle.conversationId,
        deletedAt: null,
        ...visibleMessageFilter(state),
      }
      const [rows, total] = await Promise.all([
        prisma.directMessage.findMany({
          where,
          orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
          skip,
          take: pageSize,
        }),
        prisma.directMessage.count({ where }),
      ])
      return {
        data: rows.map((row) => bottleReplyResponse(row, bottle.id)),
        meta: pageMeta(page, pageSize, total),
      }
    },
  )
  app.post<{
    Params: { id: string }
    Body: { requestId?: string; text?: string; mediaId?: string; duration?: number; language?: string }
  }>('/:id/replies', async (request) => ({
    data: await replyBottle(
      request.appContext.id,
      request.currentUser!.id,
      request.params.id,
      request.body || {},
    ),
    meta: {},
  }))
  app.post<{ Params: { id: string }; Body: { throughReplyId?: string | null } }>(
    '/:id/read',
    async (request) => {
      const appId = request.appContext.id,
        userId = request.currentUser!.id
      const bottle = await socialTransaction((tx) => ownBottle(tx, appId, userId, request.params.id))
      if (!bottle.conversationId) return { data: { lastReadAt: bottle.createdAt }, meta: {} }
      return {
        data: await readConversation(appId, userId, bottle.conversationId, request.body?.throughReplyId),
        meta: {},
      }
    },
  )
  app.post<{ Params: { id: string } }>('/:id/return', async (request) => {
    const appId = request.appContext.id,
      userId = request.currentUser!.id
    await socialTransaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM drift_bottles WHERE app_id = ${appId} AND id = ${request.params.id} FOR UPDATE`
      const previous = await tx.driftBottleCatch.findFirst({
        where: { appId, userId, bottleId: request.params.id },
      })
      const record = await tx.driftBottle.findFirst({ where: { appId, id: request.params.id } })
      if (previous && record && record.pickerId !== userId) return
      const bottle = await ownBottle(tx, appId, userId, request.params.id)
      if (bottle.pickerId !== userId) badRequest('只能放回自己捞取的瓶子')
      if (bottle.conversationId) {
        const conversation = await tx.conversation.findUniqueOrThrow({ where: { id: bottle.conversationId } })
        if (
          jsonObject(conversation.attributes).exchanged === true ||
          (await tx.directMessage.count({ where: { appId, conversationId: bottle.conversationId } }))
        )
          badRequest('已开始交流的瓶子不能重新投放')
      }
      await tx.driftBottle.update({
        where: { id: bottle.id },
        data: {
          conversationId: null,
          pickerId: null,
          pickedAt: null,
          pickerReadAt: null,
          status: 'floating',
        },
      })
      if (bottle.conversationId) await tx.conversation.delete({ where: { id: bottle.conversationId } })
    })
    return { data: { returned: true }, meta: {} }
  })
}

async function bottleMessageState(appId: string, userId: string, bottle: DriftBottle) {
  const member = bottle.conversationId
    ? await prisma.conversationMember.findUnique({
        where: { appId_conversationId_userId: { appId, conversationId: bottle.conversationId, userId } },
      })
    : null
  const state = bottle.conversationId
    ? await prisma.conversationState.findUnique({
        where: { appId_conversationId_userId: { appId, conversationId: bottle.conversationId, userId } },
      })
    : null
  const unreadCount = bottle.conversationId
    ? await prisma.directMessage.count({
        where: {
          appId,
          conversationId: bottle.conversationId,
          senderId: { not: userId },
          deletedAt: null,
          AND: [
            visibleMessageFilter(state),
            ...(member?.lastReadAt ? [{ sentAt: { gt: member.lastReadAt } }] : []),
          ],
        },
      })
    : 0
  return { lastReadAt: member?.lastReadAt, unreadCount }
}
