import type { FastifyInstance } from 'fastify'
import { prisma } from '../lib/prisma.js'
import { badRequest } from '../lib/errors.js'
import { pageMeta } from '../lib/http.js'
import { friendFilter, socialPagination as pagination } from '../services/social-common.js'
import { publicUser } from '../lib/dto.js'
import { blockedUserIds } from '../services/user-blocks.js'
import {
  createConnectionRequest,
  respondConnectionRequest,
  setUserInteraction,
} from '../services/user-connections.js'

export default async function socialFeatures(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)
  for (const kind of ['like', 'favorite'] as const) {
    app.put<{ Params: { id: string } }>(`/:id/${kind}`, async (request) => ({
      data: await setUserInteraction(
        request.appContext.id,
        request.currentUser!.id,
        request.params.id,
        kind,
        true,
      ),
      meta: {},
    }))
    app.delete<{ Params: { id: string } }>(`/:id/${kind}`, async (request) => ({
      data: await setUserInteraction(
        request.appContext.id,
        request.currentUser!.id,
        request.params.id,
        kind,
        false,
      ),
      meta: {},
    }))
    app.get<{ Querystring: Record<string, string | undefined> }>(
      `/me/${kind === 'like' ? 'likes' : 'favorites'}`,
      async (request) => {
        const {
          appContext: { id: appId },
          currentUser,
        } = request
        const userId = currentUser!.id
        const direction = request.query.direction ?? 'sent'
        if (!['sent', 'received'].includes(direction) || (kind === 'favorite' && direction !== 'sent'))
          badRequest('列表方向不支持')
        const excluded = await blockedUserIds(appId, userId)
        const userFilter = { appId, status: 'active', deletedAt: null, id: { notIn: excluded } }
        const where = {
          appId,
          kind,
          ...(direction === 'sent'
            ? { ownerId: userId, target: userFilter }
            : { targetId: userId, owner: userFilter }),
        }
        const { page, pageSize, skip } = pagination(request.query)
        const [rows, total] = await prisma.$transaction([
          prisma.userInteraction.findMany({
            where,
            orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
            skip,
            take: pageSize,
            include: { owner: true, target: true },
          }),
          prisma.userInteraction.count({ where }),
        ])
        return {
          data: rows.map((row) => ({
            id: row.id,
            createdAt: row.createdAt,
            user: publicUser(direction === 'sent' ? row.target : row.owner),
          })),
          meta: pageMeta(page, pageSize, total),
        }
      },
    )
  }
  app.post<{ Params: { id: string }; Body: { message?: string } }>(
    '/:id/requests',
    async (request, reply) => {
      const result = await createConnectionRequest(
        request.appContext.id,
        request.currentUser!.id,
        request.params.id,
        request.body?.message,
      )
      const { pendingKey: _pending, ...data } = result.request
      return reply.code(result.idempotent ? 200 : 201).send({ data, meta: { idempotent: result.idempotent } })
    },
  )
  app.get<{ Querystring: Record<string, string | undefined> }>('/me/requests', async (request) => {
    const appId = request.appContext.id,
      userId = request.currentUser!.id
    const direction = request.query.direction ?? 'received',
      status = request.query.status ?? 'pending'
    if (!['sent', 'received'].includes(direction)) badRequest('列表方向只允许 sent 或 received')
    if (!['pending', 'accepted', 'declined', 'cancelled', 'all'].includes(status))
      badRequest('请求状态不支持')
    const excluded = await blockedUserIds(appId, userId)
    const peer = { appId, status: 'active', deletedAt: null, id: { notIn: excluded } }
    const where = {
      appId,
      ...(status === 'all' ? {} : { status }),
      ...(direction === 'sent'
        ? { senderId: userId, recipient: peer }
        : { recipientId: userId, sender: peer }),
    }
    const { page, pageSize, skip } = pagination(request.query)
    const [rows, total] = await prisma.$transaction([
      prisma.connectionRequest.findMany({
        where,
        include: { sender: true, recipient: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
      }),
      prisma.connectionRequest.count({ where }),
    ])
    return {
      data: rows.map(({ sender, recipient, pendingKey: _pending, ...row }) => ({
        ...row,
        sender: publicUser(sender),
        recipient: publicUser(recipient),
      })),
      meta: pageMeta(page, pageSize, total),
    }
  })
  for (const action of ['accept', 'reject', 'cancel'] as const) {
    app.post<{ Params: { id: string } }>(`/me/requests/:id/${action}`, async (request) => {
      const { pendingKey: _pending, ...data } = await respondConnectionRequest(
        request.appContext.id,
        request.currentUser!.id,
        request.params.id,
        action,
      )
      return { data, meta: {} }
    })
  }
  app.get<{ Querystring: Record<string, string | undefined> }>('/me/friends', async (request) => {
    const appId = request.appContext.id,
      userId = request.currentUser!.id
    const where = friendFilter(appId, userId)
    const { page, pageSize, skip } = pagination(request.query)
    const [users, total] = await prisma.$transaction([
      prisma.user.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip, take: pageSize }),
      prisma.user.count({ where }),
    ])
    return { data: users.map(publicUser), meta: pageMeta(page, pageSize, total) }
  })
}
