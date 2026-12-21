import type { FastifyInstance } from 'fastify'
import { prisma } from '../lib/prisma.js'
import { badRequest } from '../lib/errors.js'
import { pageMeta } from '../lib/http.js'
import { changeConversationState, readConversation } from '../services/direct-messages.js'
import { socialPagination as pagination } from '../services/social-common.js'
import { sendDirectGift } from '../services/direct-gifts.js'

export default async function directFeatures(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)
  app.delete<{ Params: { id: string }; Querystring: { clearHistory?: string } }>(
    '/conversations/:id',
    async (request) => {
      if (request.query.clearHistory !== undefined && !['true', 'false'].includes(request.query.clearHistory))
        badRequest('clearHistory 只允许 true 或 false')
      return {
        data: await changeConversationState(
          request.appContext.id,
          request.currentUser!.id,
          request.params.id,
          'hide',
          request.query.clearHistory === 'true',
        ),
        meta: {},
      }
    },
  )
  for (const action of ['clear', 'restore'] as const) {
    app.post<{ Params: { id: string } }>(`/conversations/:id/${action}`, async (request) => ({
      data: await changeConversationState(
        request.appContext.id,
        request.currentUser!.id,
        request.params.id,
        action,
      ),
      meta: {},
    }))
  }
  app.post<{ Params: { id: string } }>('/conversations/:id/read', async (request) => {
    return {
      data: await readConversation(request.appContext.id, request.currentUser!.id, request.params.id),
      meta: {},
    }
  })
  app.get('/direct-gifts', async (request) => ({
    data: await prisma.catalogProduct.findMany({
      where: { appId: request.appContext.id, type: 'direct_gift', active: true, deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    }),
    meta: {},
  }))
  app.post<{ Params: { id: string }; Body: { productId: string; requestId: string; expectedPrice: string } }>(
    '/conversations/:id/gifts',
    {
      schema: {
        body: {
          type: 'object',
          required: ['productId', 'requestId', 'expectedPrice'],
          additionalProperties: false,
          properties: {
            productId: { type: 'string', format: 'uuid' },
            requestId: { type: 'string', minLength: 8, maxLength: 64, pattern: '^[a-zA-Z0-9_-]+$' },
            expectedPrice: { type: 'string', pattern: '^\\d{1,16}(\\.\\d{1,2})?$' },
          },
        },
      },
    },
    async (request, reply) => {
      const result = await sendDirectGift(
        request.appContext.id,
        request.currentUser!.id,
        request.params.id,
        request.body.productId,
        request.body.requestId,
        request.body.expectedPrice,
      )
      return reply.code(result.idempotent ? 200 : 201).send({ data: result, meta: {} })
    },
  )
  app.get<{ Querystring: Record<string, string | undefined> }>('/direct-gift-orders', async (request) => {
    const direction = request.query.direction ?? 'sent'
    if (!['sent', 'received'].includes(direction)) badRequest('列表方向只允许 sent 或 received')
    const appId = request.appContext.id,
      userId = request.currentUser!.id
    const where = {
      appId,
      ...(direction === 'received' ? { recipientId: userId } : { order: { userId, appId } }),
    }
    const { page, pageSize, skip } = pagination(request.query)
    const [rows, total] = await prisma.$transaction([
      prisma.directGiftDelivery.findMany({
        where,
        include: { order: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
      }),
      prisma.directGiftDelivery.count({ where }),
    ])
    return { data: rows, meta: pageMeta(page, pageSize, total) }
  })
}
