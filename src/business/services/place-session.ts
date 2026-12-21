import type { FastifyRequest } from 'fastify'
import { prisma } from '../lib/prisma.js'
import { AppError } from '../lib/errors.js'

export async function requirePlaceSession(request: FastifyRequest) {
  const id = request.authToken?.sessionId
  const appId = request.appContext.id
  const userId = request.currentUser!.id
  if (
    !id ||
    !(await prisma.userSession.findFirst({
      where: { id, appId, userId, revokedAt: null, expiresAt: { gt: new Date() } },
      select: { id: true },
    }))
  )
    throw new AppError(401, 'SESSION_INVALID', '请重新登录')
}
