import { shopTerms } from '../services/shop-terms.js'
import type { FastifyInstance } from 'fastify'
import { equippedGoods } from '../services/virtual-goods.js'
import { prisma } from '../lib/prisma.js'
import { serialize } from '../lib/serialize.js'
import { pageMeta, pagination } from '../lib/http.js'
import { inventoryIsValid, equipItem, purchaseProduct } from '../services/shop.js'

export default async function shopRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)

  app.get('/equipment', async (request) => ({
    data:
      (await equippedGoods(request.appContext.id, [request.currentUser!.id])).get(request.currentUser!.id) ||
      [],
    meta: {},
  }))

  app.get<{ Querystring: Record<string, string | undefined> }>('/products', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const { page, pageSize, skip } = pagination(request.query)
    const where = {
      appId,
      active: true,
      deletedAt: null,
      ...(request.query.type ? { type: request.query.type } : {}),
    }
    const [products, total, inventory, equipment] = await Promise.all([
      prisma.catalogProduct.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      }),
      prisma.catalogProduct.count({ where }),
      prisma.inventoryItem.findMany({ where: { appId, userId } }),
      prisma.userEquipment.findMany({ where: { appId, userId } }),
    ])
    const now = new Date()
    const data = products.map((product) => {
      const owned = inventory.find((item) => item.productId === product.id)
      return {
        ...product,
        ...shopTerms(product.attributes),
        owned: Boolean(owned && inventoryIsValid(owned, now)),
        inventoryItemId: owned?.id ?? null,
        expiresAt: owned?.expiresAt ?? null,
        expired: Boolean(owned && !inventoryIsValid(owned, now)),
        equipped: Boolean(
          owned && inventoryIsValid(owned, now) && equipment.some((e) => e.inventoryItemId === owned.id),
        ),
      }
    })
    return {
      data: serialize(data),
      meta: { ...pageMeta(page, pageSize, total), serverTime: now.toISOString() },
    }
  })

  app.get<{ Querystring: Record<string, string | undefined> }>('/inventory', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const { page, pageSize, skip } = pagination(request.query)
    const where = { appId, userId, ...(request.query.type ? { type: request.query.type } : {}) }
    const [items, total, equipment] = await Promise.all([
      prisma.inventoryItem.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [{ acquiredAt: 'desc' }, { id: 'asc' }],
      }),
      prisma.inventoryItem.count({ where }),
      prisma.userEquipment.findMany({ where: { appId, userId } }),
    ])
    const now = new Date()
    return {
      data: serialize(
        items.map((item) => ({
          ...item,
          expired: !inventoryIsValid(item, now),
          equipped: inventoryIsValid(item, now) && equipment.some((e) => e.inventoryItemId === item.id),
          serverTime: now,
        })),
      ),
      meta: { ...pageMeta(page, pageSize, total), serverTime: now.toISOString() },
    }
  })

  app.get<{ Params: { requestId: string } }>(
    '/orders/:requestId',
    {
      schema: {
        params: {
          type: 'object',
          required: ['requestId'],
          properties: { requestId: { type: 'string', pattern: '^[a-zA-Z0-9_-]{8,64}$' } },
        },
      },
    },
    async (request) => {
      const appId = request.appContext.id
      const userId = request.currentUser!.id
      const { requestId } = request.params
      const order = await prisma.shopOrder.findUnique({
        where: { appId_userId_requestId: { appId, userId, requestId } },
        select: { productId: true, requestId: true, createdAt: true },
      })
      return { data: order ? { found: true, ...order } : { found: false }, meta: {} }
    },
  )

  app.post<{
    Body: {
      productId: string
      requestId: string
      expectedPrice?: string
      termId?: string
      durationSeconds?: number
      renew?: boolean
    }
  }>(
    '/orders',
    {
      schema: {
        body: {
          type: 'object',
          required: ['productId', 'requestId'],
          additionalProperties: false,
          properties: {
            termId: { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,48}$' },
            durationSeconds: { type: 'integer', minimum: 1, maximum: 2147483647 },
            renew: { type: 'boolean' },
            expectedPrice: { type: 'string', pattern: '^\\d{1,16}(\\.\\d{1,2})?$' },
            productId: { type: 'string', format: 'uuid' },
            requestId: { type: 'string', minLength: 8, maxLength: 64, pattern: '^[a-zA-Z0-9_-]+$' },
          },
        },
      },
    },
    async (request, reply) => {
      const result = await purchaseProduct(
        request.appContext.id,
        request.currentUser!.id,
        request.body.productId,
        request.body.requestId,
        request.body.expectedPrice,
        request.body.durationSeconds,
        request.body.renew,
        request.body.termId,
      )
      return reply.code(result.idempotent ? 200 : 201).send({ data: serialize(result), meta: {} })
    },
  )

  app.put<{ Params: { slot: string }; Body: { inventoryItemId: string } }>(
    '/equipment/:slot',
    {
      schema: {
        body: {
          type: 'object',
          required: ['inventoryItemId'],
          additionalProperties: false,
          properties: { inventoryItemId: { type: 'string', format: 'uuid' } },
        },
      },
    },
    async (request) => ({
      data: await equipItem(
        request.appContext.id,
        request.currentUser!.id,
        request.params.slot,
        request.body.inventoryItemId,
      ),
      meta: {},
    }),
  )

  app.delete<{ Params: { slot: string } }>('/equipment/:slot', async (request) => ({
    data: await equipItem(request.appContext.id, request.currentUser!.id, request.params.slot, null),
    meta: {},
  }))
}
