import type { FastifyInstance } from 'fastify'
import { prisma } from '../lib/prisma.js'
import { pagination, pageMeta } from '../lib/http.js'
import { sendRoomGift } from '../services/room-gifts.js'

export default async function roomGiftRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)
  app.get('/room-gifts', async (request) => ({
    data: await prisma.catalogProduct.findMany({
      where: { appId: request.appContext.id, type: 'room_gift', active: true, deletedAt: null },
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
    }),
    meta: {},
  }))
  app.post<{ Params: { id: string }; Body: { productId: string; requestId: string; expectedPrice: string } }>(
    '/rooms/:id/gifts',
    {
      schema: {
        params: { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['productId', 'requestId', 'expectedPrice'],
          properties: {
            productId: { type: 'string', format: 'uuid' },
            requestId: { type: 'string', format: 'uuid' },
            expectedPrice: { type: 'string', pattern: '^\\d+(\\.\\d{1,2})?$' },
          },
        },
      },
    },
    async (request) => ({
      data: await sendRoomGift(
        request.appContext.id,
        request.currentUser!.id,
        request.params.id,
        request.body.productId,
        request.body.requestId,
        request.body.expectedPrice,
      ),
      meta: {},
    }),
  )
  app.get<{ Querystring: Record<string, string | undefined> }>('/room-gift-orders', async (request) => {
    const { page, pageSize, skip } = pagination(request.query)
    const where = { appId: request.appContext.id, userId: request.currentUser!.id, productType: 'room_gift' }
    const [data, total] = await prisma.$transaction([
      prisma.shopOrder.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: pageSize,
      }),
      prisma.shopOrder.count({ where }),
    ])
    return { data, meta: pageMeta(page, pageSize, total) }
  })
}
