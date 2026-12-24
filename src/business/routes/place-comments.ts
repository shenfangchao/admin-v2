import { notifyActivity } from '../services/notifications.js'
import { stage } from '../services/realtime-events.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { badRequest, forbidden, notFound } from '../lib/errors.js'
import { jsonObject, pageMeta } from '../lib/http.js'
import { blockedUserIds } from '../services/user-blocks.js'
import { socialPagination, socialTransaction } from '../services/social-common.js'
import { placeFilter } from './places.js'
import { visibleNotes } from './place-notes.js'

type Query = Record<string, string | undefined>
type Target = 'notes' | 'places'
const include = { authorIdRelation: { select: { id: true, displayName: true, avatarUrl: true } } }

function present(row: Prisma.CommentGetPayload<{ include: typeof include }>) {
  const user = row.authorIdRelation
  return {
    commentId: row.id,
    target: row.contentId ? 'notes' : 'places',
    targetId: row.contentId ?? row.discoverItemId,
    author: { userId: user.id, name: user.displayName, avatar: user.avatarUrl },
    text: row.body,
    createdAt: row.createdAt,
  }
}

async function comments(appId: string, target: Target, id: string, query: Query, blocked: string[]) {
  const { page, pageSize, skip } = socialPagination({ pageSize: '3', ...query })
  const where: Prisma.CommentWhereInput = {
    appId,
    deletedAt: null,
    authorIdRelation: { appId, status: 'active', deletedAt: null, id: { notIn: blocked } },
    ...(target === 'notes' ? { contentId: id } : { discoverItemId: id }),
  }
  const [rows, total] = await prisma.$transaction([
    prisma.comment.findMany({
      where,
      include,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      skip,
      take: pageSize,
    }),
    prisma.comment.count({ where }),
  ])
  return { data: rows.map(present), meta: pageMeta(page, pageSize, total) }
}

async function remove(
  tx: Prisma.TransactionClient,
  appId: string,
  target: Target,
  id: string,
  commentId: string,
  userId?: string,
) {
  const where = {
    appId,
    id: commentId,
    deletedAt: null,
    ...(target === 'notes' ? { contentId: id } : { discoverItemId: id }),
  }
  const row = await tx.comment.findFirst({ where })
  if (!row) notFound('评论不存在')
  if (userId && userId !== row.authorId) forbidden('只能删除自己的评论')
  const changed = await tx.comment.updateMany({ where, data: { deletedAt: new Date() } })
  if (!changed.count) notFound('评论已删除')
  const decrement = {
    where: { appId, id, commentCount: { gt: 0 } },
    data: { commentCount: { decrement: 1 } },
  }
  if (target === 'notes') await tx.content.updateMany(decrement)
  else await tx.discoverItem.updateMany(decrement)
}

export default async function placeComments(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)
  for (const target of ['notes', 'places'] as const) {
    const path = '/' + target + '/:id/comments'
    async function context(request: FastifyRequest, id: string) {
      const appId = request.appContext.id
      const userId = request.currentUser!.id
      const blocked = await blockedUserIds(appId, userId)
      const item =
        target === 'notes'
          ? await prisma.content.findFirst({
              where: { ...visibleNotes(appId, blocked, userId, request.tenant.rules.places), id },
              select: { id: true, authorId: true },
            })
          : await prisma.discoverItem.findFirst({
              where: { ...placeFilter(appId, {}), id },
              select: { id: true },
            })
      if (!item) notFound('评论对象不可用')
      return { appId, userId, blocked, ownerId: 'authorId' in item && typeof item.authorId === 'string' ? item.authorId : null }
    }
    app.get<{ Params: { id: string }; Querystring: Query }>(path, async (request) => {
      const { id } = request.params
      const { appId, blocked } = await context(request, id)
      const { data, meta } = await comments(appId, target, id, request.query, blocked)
      return {
        code: 0,
        message: 'ok',
        data: { list: data, ...meta, hasMore: meta.page < meta.totalPages },
        meta,
      }
    })
    app.post<{ Params: { id: string } }>(path, async (request, reply) => {
      const { id } = request.params
      const { appId, userId, blocked, ownerId } = await context(request, id)
      const { text } = jsonObject(request.body)
      if (typeof text !== 'string' || !text.trim() || text.trim().length > 1000)
        badRequest('评论应为 1 到 1000 字')
      const body = text.trim()
      const row = await socialTransaction(async (tx) => {
        // 写入时再次校验，避免给刚下架的地点或刚隐藏的笔记增加评论。
        const data = { commentCount: { increment: 1 } }
        const updated =
          target === 'notes'
            ? await tx.content.updateMany({ where: { ...visibleNotes(appId, blocked, userId, request.tenant.rules.places), id }, data })
            : await tx.discoverItem.updateMany({ where: { ...placeFilter(appId, {}), id }, data })
        if (!updated.count) notFound('评论对象不可用')
        const created = await tx.comment.create({
          data: {
            appId,
            authorId: userId,
            body,
            attributes: {},
            ...(target === 'notes' ? { contentId: id } : { discoverItemId: id }),
          },
          include,
        })
        if (target === 'notes') {
          await notifyActivity(tx, appId, ownerId, userId, 'note_comment', id, created.id)
          stage(tx, {
            appId,
            actor: userId,
            channel: 'places',
            type: 'note.commented',
            data: { noteId: id, commentId: created.id },
          })
        }
        return created
      })
      return reply.code(201).send({ code: 0, message: 'ok', data: present(row), meta: {} })
    })
    app.delete<{ Params: { id: string; commentId: string } }>(path + '/:commentId', async (request) => {
      const { id, commentId } = request.params
      const { appId, userId } = await context(request, id)
      await prisma.$transaction((tx) => remove(tx, appId, target, id, commentId, userId))
      return { code: 0, message: 'ok', data: { commentId }, meta: {} }
    })
  }
}
