import type { FastifyInstance } from 'fastify'
import {
  requirePoolApp,
  poolHostRoom,
  poolRoomState,
  poolChallenge,
  startPoolMatch,
  settlePoolMatch,
} from '../services/pool-master.js'
const uuid = { type: 'string', format: 'uuid' }
export default async function poolMasterRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)
  app.addHook('preHandler', async (request) => {
    await requirePoolApp(request.appContext.id)
  })
  app.post('/pool-master/host-room', async (request) => ({
    data: await poolHostRoom(request.appContext.id, request.currentUser!.id),
    meta: {},
  }))
  app.get<{ Params: { id: string } }>('/pool-master/rooms/:id', async (request) => ({
    data: await poolRoomState(request.appContext.id, request.params.id, request.currentUser!.id),
    meta: {},
  }))
  app.post<{ Params: { id: string } }>('/pool-master/rooms/:id/challenge', async (request) => ({
    data: await poolChallenge(request.appContext.id, request.params.id, request.currentUser!.id),
    meta: {},
  }))
  app.post<{ Params: { id: string }; Body: { requestId: string; mode: 'watch' | 'play' } }>(
    '/pool-master/rooms/:id/matches',
    {
      schema: {
        body: {
          type: 'object',
          required: ['requestId', 'mode'],
          additionalProperties: false,
          properties: { requestId: uuid, mode: { type: 'string', enum: ['watch', 'play'] } },
        },
      },
    },
    async (request) => ({
      data: await startPoolMatch(
        request.appContext.id,
        request.params.id,
        request.currentUser!.id,
        request.body.requestId,
        request.body.mode,
      ),
      meta: {},
    }),
  )
  app.post<{ Params: { id: string }; Body: { winnerId: string } }>(
    '/pool-master/matches/:id/result',
    {
      schema: {
        body: {
          type: 'object',
          required: ['winnerId'],
          additionalProperties: false,
          properties: { winnerId: uuid },
        },
      },
    },
    async (request) => ({
      data: await settlePoolMatch(
        request.appContext.id,
        request.currentUser!.id,
        request.params.id,
        request.body.winnerId,
      ),
      meta: {},
    }),
  )
}
