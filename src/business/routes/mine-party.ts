import type { FastifyInstance } from 'fastify'
import {
  minePartyHostRoom,
  minePartyState,
  dismissMineResult,
  startMinePartyClock,
} from '../services/mine-party.js'

export default async function minePartyRoutes(app: FastifyInstance) {
  app.post('/mine-party/host-room', { preHandler: app.requireUser }, async (request) => ({
    data: await minePartyHostRoom(request.appContext.id, request.currentUser!.id),
    meta: {},
  }))
  app.get<{ Params: { id: string } }>(
    '/rooms/:id/mine-party',
    { preHandler: app.requireUser },
    async (request) => ({
      data: await minePartyState(request.appContext.id, request.params.id, request.currentUser!.id),
      meta: {},
    }),
  )
  app.post<{ Params: { id: string }; Body: { roundId: string; side: 'win' | 'lose' } }>(
    '/rooms/:id/mine-party/side',
    {
      preHandler: app.requireUser,
      schema: {
        body: {
          type: 'object',
          required: ['roundId', 'side'],
          additionalProperties: false,
          properties: {
            roundId: { type: 'string', format: 'uuid' },
            side: { type: 'string', enum: ['win', 'lose'] },
          },
        },
      },
    },
    async (request) => ({
      data: await minePartyState(request.appContext.id, request.params.id, request.currentUser!.id, {
        ...request.body,
        action: 'join',
      }),
      meta: {},
    }),
  )
  app.post<{ Params: { id: string }; Body: { roundId: string; action: string; index?: number } }>(
    '/rooms/:id/mine-party/action',
    {
      preHandler: app.requireUser,
      schema: {
        body: {
          type: 'object',
          required: ['roundId', 'action'],
          additionalProperties: false,
          properties: {
            roundId: { type: 'string', format: 'uuid' },
            action: { type: 'string', enum: ['start', 'reveal', 'flag', 'next'] },
            index: { type: 'integer', minimum: 0, maximum: 55 },
          },
        },
      },
    },
    async (request) => ({
      data: await minePartyState(
        request.appContext.id,
        request.params.id,
        request.currentUser!.id,
        request.body,
      ),
      meta: {},
    }),
  )
  app.post<{ Params: { id: string }; Body: { roundId: string } }>(
    '/rooms/:id/mine-party/result-dismiss',
    {
      preHandler: app.requireUser,
      schema: {
        body: {
          type: 'object',
          required: ['roundId'],
          additionalProperties: false,
          properties: { roundId: { type: 'string', format: 'uuid' } },
        },
      },
    },
    async (request) => ({
      data: await dismissMineResult(
        request.appContext.id,
        request.params.id,
        request.currentUser!.id,
        request.body.roundId,
      ),
      meta: {},
    }),
  )
  let stopClock: (() => void) | undefined
  app.addHook('onReady', async () => {
    stopClock = startMinePartyClock((error) => app.log.error({ error }, 'Mine Party 时钟推进失败'))
  })
  app.addHook('onClose', async () => stopClock?.())
}
