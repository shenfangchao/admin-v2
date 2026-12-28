import type { FastifyInstance } from 'fastify'
import { prisma } from '../lib/prisma.js'
import { badRequest } from '../lib/errors.js'
import { pageMeta } from '../lib/http.js'
import { friendFilter, socialPagination as pagination } from '../services/social-common.js'
import { equippedAvatarFrames } from '../services/shop.js'
import { publicUser } from '../lib/dto.js'
import { includeVoices, usersWithVoice, voicePreviews } from '../services/user-discovery.js'
import { blockedUserIds } from '../services/user-blocks.js'
import {
  createConnectionRequest,
  respondConnectionRequest,
  setUserInteraction,
} from '../services/user-connections.js'

function withVoice(query: Record<string, string | undefined>) {
  if (query.withVoice !== undefined && !['true', 'false'].includes(query.withVoice))
    badRequest('withVoice 只允许 true 或 false')
  return query.withVoice === 'true'
}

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
    const includeVoice = withVoice(request.query)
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
    const { features, rules } = request.tenant
    const peers = rows.map((row) => (direction === 'received' ? row.senderId : row.recipientId))
    let visible: string[] = []
    if (peers.length && features.includes('profile')) {
      if (rules.profile === 'all') visible = peers
      if (rules.profile === 'friends') {
        const friends = await prisma.user.findMany({
          where: { AND: [friendFilter(appId, userId), { id: { in: peers } }] },
          select: { id: true },
        })
        visible = friends.map((user) => user.id)
      }
    }
    const previews = await voicePreviews(appId, includeVoice && features.includes('media') ? visible : [], request.tenant.options)
    function participant(user: (typeof rows)[number]['sender']) {
      if (user.id !== userId && !visible.includes(user.id))
        return { id: user.id, displayName: user.displayName, avatarUrl: user.avatarUrl }
      const preview = previews.get(user.id)
      if (!preview) return publicUser(user)
      return { ...publicUser(user), username: user.username, ...preview }
    }
    return {
      data: rows.map(({ sender, recipient, pendingKey: _pending, ...row }) => ({
        ...row,
        sender: participant(sender),
        recipient: participant(recipient),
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
    const both = includeVoices(request.query)
    if (withVoice(request.query) || both) return usersWithVoice(request, true)
    const where = friendFilter(appId, userId)
    const { page, pageSize, skip } = pagination(request.query)
    const [users, total] = await prisma.$transaction([
      prisma.user.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip, take: pageSize }),
      prisma.user.count({ where }),
    ])
    const frames = await equippedAvatarFrames(appId, users.map((user) => user.id))
    return {
      data: users.map((user) => {
        if (request.tenant.rules.profile === 'self')
          return { id: user.id, displayName: user.displayName, avatarUrl: user.avatarUrl }
        return { ...publicUser(user), avatarFrame: frames.get(user.id) ?? null }
      }),
      meta: pageMeta(page, pageSize, total),
    }
  })
}
