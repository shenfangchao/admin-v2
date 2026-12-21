import type { FastifyInstance } from 'fastify'
import { prisma } from '../lib/prisma.js'
import { notFound } from '../lib/errors.js'
import { feeRule, feeTypes, quoteFee } from '../services/business-fees.js'

export default async function businessFees(app: FastifyInstance) {
  app.get<{ Params: { type: string } }>(
    '/business-fees/:type',
    { preHandler: app.requireUser },
    async (request) => {
      if (!feeTypes.includes(request.params.type)) notFound('业务未接入')
      const rule = await feeRule(prisma, request.appContext.id, request.params.type)
      const data = await quoteFee(prisma, rule, request.currentUser!.id, new Date())
      return { code: 0, message: 'ok', data, meta: {} }
    },
  )
}
