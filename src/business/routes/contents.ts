import type { FastifyInstance } from 'fastify'
import { Prisma } from '@prisma/client'
import { badRequest, forbidden, notFound } from '../lib/errors.js'
import { jsonObject, pageMeta, pagination, stringArray } from '../lib/http.js'
import { prisma } from '../lib/prisma.js'
import { serialize } from '../lib/serialize.js'
import { validateAttributes } from '../services/schema-validator.js'
import { blockedUserIds } from '../services/user-blocks.js'

interface ContentBody {
  kind?: string
  title?: string | null
  summary?: string | null
  body?: string | null
  bodyJson?: unknown
  coverUrl?: string | null
  locationName?: string | null
  visibility?: string
  tags?: unknown
  isPaid?: boolean
  price?: number
  currency?: string
  schemaVersion?: number
  attributes?: unknown
  mediaIds?: unknown
}

export default async function contentRoutes(app: FastifyInstance) {
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/',
    { preHandler: app.optionalUser },
    async (request) => {
      const { page, pageSize, skip } = pagination(request.query)
      const q = request.query.q?.trim()
      const excludedAuthorIds = request.currentUser
        ? await blockedUserIds(request.appContext.id, request.currentUser.id)
        : []
      const authorId = request.query.authorId?.trim()
      const authorFilter = authorId
        ? excludedAuthorIds.length
          ? { equals: authorId, notIn: excludedAuthorIds }
          : authorId
        : excludedAuthorIds.length
          ? { notIn: excludedAuthorIds }
          : undefined
      const where = {
        appId: request.appContext.id,
        deletedAt: null,
        status: 'published',
        visibility: 'public',
        AND: [{ kind: { not: 'geo_note' } }],
        ...(request.query.kind ? { kind: request.query.kind } : {}),
        ...(request.query.videoKind ? { contentType: request.query.videoKind } : {}),
        ...(authorFilter ? { authorId: authorFilter } : {}),
        ...(q
          ? { OR: [{ title: { contains: q } }, { summary: { contains: q } }, { body: { contains: q } }] }
          : {}),
      }
      const [items, total] = await prisma.$transaction([
        prisma.content.findMany({
          where,
          orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
          skip,
          take: pageSize,
        }),
        prisma.content.count({ where }),
      ])
      const [authors, comments] = await Promise.all([
        prisma.user.findMany({
          where: {
            appId: request.appContext.id,
            id: { in: [...new Set(items.map((item) => item.authorId))] },
          },
        }),
        prisma.comment.findMany({
          where: {
            appId: request.appContext.id,
            contentId: { in: items.map((item) => item.id) },
            deletedAt: null,
            authorId: { notIn: excludedAuthorIds },
          },
          orderBy: { createdAt: 'asc' },
        }),
      ])
      const commentAuthors = comments.length
        ? await prisma.user.findMany({
            where: {
              appId: request.appContext.id,
              id: { in: [...new Set(comments.map((comment) => comment.authorId))] },
              deletedAt: null,
            },
            select: { id: true, displayName: true, avatarUrl: true },
          })
        : []
      const authorMap = new Map(
        authors.map((user) => [
          user.id,
          { id: user.id, displayName: user.displayName, avatarUrl: user.avatarUrl },
        ]),
      )
      const commentAuthorMap = new Map(commentAuthors.map((user) => [user.id, user]))
      return {
        data: serialize(
          items.map((item) => ({
            ...item,
            ...(item.isPaid ? { body: null, bodyJson: null, attributes: {} } : {}),
            videoKind: item.kind === 'video' ? item.contentType : null,
            author: authorMap.get(item.authorId),
            comments: comments
              .filter((comment) => comment.contentId === item.id)
              .map((comment) => ({ ...comment, author: commentAuthorMap.get(comment.authorId) ?? null })),
          })),
        ),
        meta: pageMeta(page, pageSize, total),
      }
    },
  )

  app.post<{ Body: ContentBody }>('/', { preHandler: app.requireUser }, async (request, reply) => {
    const body = request.body ?? {}
    if (!body.kind?.trim()) badRequest('kind 不能为空')
    if (body.kind.trim().toLowerCase() === 'geo_note') badRequest('请使用地点笔记接口')
    const attributes = jsonObject(body.attributes)
    const schemaVersion = body.schemaVersion ?? 1
    await validateAttributes(request.appContext.id, 'content', body.kind, schemaVersion, attributes)
    const mediaIds = stringArray(body.mediaIds)
    if (mediaIds.length) {
      const count = await prisma.media.count({
        where: {
          appId: request.appContext.id,
          id: { in: mediaIds },
          OR: [{ shared: true }, { ownerId: request.currentUser!.id }],
          deletedAt: null,
        },
      })
      if (count !== mediaIds.length) badRequest('包含无效或跨 App 的媒体 ID')
    }
    const content = await prisma.$transaction(async (tx) => {
      const created = await tx.content.create({
        data: {
          appId: request.appContext.id,
          authorId: request.currentUser!.id,
          kind: body.kind!.trim(),
          title: body.title,
          summary: body.summary,
          body: body.body,
          bodyJson: body.bodyJson === undefined ? Prisma.JsonNull : (body.bodyJson as Prisma.InputJsonValue),
          coverUrl: body.coverUrl,
          locationName: body.locationName,
          visibility: body.visibility ?? 'public',
          tags: stringArray(body.tags) as Prisma.InputJsonValue,
          isPaid: body.isPaid ?? false,
          price: body.price ?? 0,
          currency: body.currency ?? 'COIN',
          schemaVersion,
          attributes: attributes as Prisma.InputJsonValue,
          publishedAt: new Date(),
        },
      })
      if (mediaIds.length) {
        await tx.contentMedia.createMany({
          data: mediaIds.map((mediaId, index) => ({
            appId: request.appContext.id,
            contentId: created.id,
            mediaId,
            sortOrder: index,
          })),
        })
      }
      return created
    })
    return reply.code(201).send({ data: serialize(content), meta: {} })
  })

  app.get<{ Params: { id: string } }>('/:id', { preHandler: app.optionalUser }, async (request) => {
    const content = await getContent(request.appContext.id, request.params.id, request.currentUser!.id)
    const excludedCommentAuthors = request.currentUser
      ? await blockedUserIds(request.appContext.id, request.currentUser.id)
      : []
    if (content.visibility !== 'public' && request.currentUser?.id !== content.authorId) forbidden()
    const [author, comments, media, liked, voted, bookmarked, unlocked] = await Promise.all([
      prisma.user.findFirst({
        where: { appId: request.appContext.id, id: content.authorId, deletedAt: null },
      }),
      prisma.comment.findMany({
        where: {
          appId: request.appContext.id,
          contentId: content.id,
          deletedAt: null,
          authorId: { notIn: excludedCommentAuthors },
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.contentMedia.findMany({
        where: { appId: request.appContext.id, contentId: content.id },
        orderBy: { sortOrder: 'asc' },
      }),
      viewerReaction(request, content.id, 'like'),
      viewerReaction(request, content.id, 'vote'),
      request.currentUser
        ? prisma.contentBookmark.findUnique({
            where: {
              appId_contentId_userId: {
                appId: request.appContext.id,
                contentId: content.id,
                userId: request.currentUser.id,
              },
            },
          })
        : null,
      request.currentUser
        ? prisma.contentUnlock.findUnique({
            where: {
              appId_contentId_userId: {
                appId: request.appContext.id,
                contentId: content.id,
                userId: request.currentUser.id,
              },
            },
          })
        : null,
    ])
    const [files, commentAuthors] = await Promise.all([
      media.length
        ? prisma.media.findMany({
            where: {
              appId: request.appContext.id,
              id: { in: media.map((item) => item.mediaId) },
              deletedAt: null,
            },
          })
        : [],
      comments.length
        ? prisma.user.findMany({
            where: {
              appId: request.appContext.id,
              id: { in: [...new Set(comments.map((comment) => comment.authorId))] },
              deletedAt: null,
            },
            select: { id: true, displayName: true, avatarUrl: true },
          })
        : [],
    ])
    const commentAuthorMap = new Map(commentAuthors.map((user) => [user.id, user]))
    const locked = content.isPaid && !unlocked && content.authorId !== request.currentUser?.id
    return {
      data: serialize({
        ...content,
        ...(locked ? { body: null, bodyJson: null, attributes: {} } : {}),
        author: author && { id: author.id, displayName: author.displayName, avatarUrl: author.avatarUrl },
        comments: comments.map((comment) => ({
          ...comment,
          author: commentAuthorMap.get(comment.authorId) ?? null,
        })),
        media: locked ? [] : files,
        viewerState: {
          liked: !!liked,
          voted: !!voted,
          bookmarked: !!bookmarked,
          unlocked: !content.isPaid || !!unlocked || content.authorId === request.currentUser?.id,
        },
      }),
      meta: {},
    }
  })

  app.patch<{ Params: { id: string }; Body: ContentBody }>(
    '/:id',
    { preHandler: app.requireUser },
    async (request) => {
      const current = await getContent(request.appContext.id, request.params.id, request.currentUser!.id)
      if (current.authorId !== request.currentUser!.id) forbidden('只能修改自己的内容')
      const body = request.body ?? {}
      const kind = body.kind ?? current.kind
      if (kind.trim().toLowerCase() === 'geo_note') badRequest('请使用地点笔记接口')
      const schemaVersion = body.schemaVersion ?? current.schemaVersion
      const attributes =
        body.attributes === undefined
          ? (current.attributes as Record<string, unknown>)
          : jsonObject(body.attributes)
      await validateAttributes(request.appContext.id, 'content', kind, schemaVersion, attributes)
      const content = await prisma.content.update({
        where: { id: current.id },
        data: {
          ...(body.kind !== undefined ? { kind } : {}),
          ...(body.title !== undefined ? { title: body.title } : {}),
          ...(body.summary !== undefined ? { summary: body.summary } : {}),
          ...(body.body !== undefined ? { body: body.body } : {}),
          ...(body.coverUrl !== undefined ? { coverUrl: body.coverUrl } : {}),
          ...(body.locationName !== undefined ? { locationName: body.locationName } : {}),
          ...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
          ...(body.tags !== undefined ? { tags: stringArray(body.tags) as Prisma.InputJsonValue } : {}),
          ...(body.isPaid !== undefined ? { isPaid: body.isPaid } : {}),
          ...(body.price !== undefined ? { price: body.price } : {}),
          ...(body.currency !== undefined ? { currency: body.currency } : {}),
          schemaVersion,
          attributes: attributes as Prisma.InputJsonValue,
        },
      })
      return { data: serialize(content), meta: {} }
    },
  )

  app.delete<{ Params: { id: string } }>('/:id', { preHandler: app.requireUser }, async (request) => {
    const content = await getContent(request.appContext.id, request.params.id, request.currentUser!.id)
    if (content.authorId !== request.currentUser!.id) forbidden('只能删除自己的内容')
    const deletedAt = new Date()
    await prisma.content.update({ where: { id: content.id }, data: { deletedAt, status: 'deleted' } })
    return { data: { deletedAt }, meta: {} }
  })

  app.post<{ Params: { id: string }; Body: { body?: string; parentId?: string } }>(
    '/:id/comments',
    { preHandler: app.requireUser },
    async (request, reply) => {
      const content = await getContent(request.appContext.id, request.params.id, request.currentUser!.id)
      const text = request.body?.body?.trim()
      if (!text) badRequest('评论内容不能为空')
      const comment = await prisma.$transaction(async (tx) => {
        const created = await tx.comment.create({
          data: {
            appId: request.appContext.id,
            contentId: content.id,
            authorId: request.currentUser!.id,
            parentId: request.body.parentId,
            body: text,
            attributes: {},
          },
        })
        await tx.content.update({ where: { id: content.id }, data: { commentCount: { increment: 1 } } })
        return created
      })
      return reply.code(201).send({ data: comment, meta: {} })
    },
  )

  app.delete<{ Params: { id: string; commentId: string } }>(
    '/:id/comments/:commentId',
    { preHandler: app.requireUser },
    async (request) => {
      const comment = await prisma.comment.findFirst({
        where: {
          contentIdRelation: { kind: { not: 'geo_note' } },
          id: request.params.commentId,
          contentId: request.params.id,
          appId: request.appContext.id,
          deletedAt: null,
        },
      })
      if (!comment) notFound('评论不存在')
      if (comment.authorId !== request.currentUser!.id) forbidden('只能删除自己的评论')
      await prisma.$transaction([
        prisma.comment.update({ where: { id: comment.id }, data: { deletedAt: new Date() } }),
        prisma.content.update({ where: { id: request.params.id }, data: { commentCount: { decrement: 1 } } }),
      ])
      return { data: { success: true }, meta: {} }
    },
  )

  app.put<{ Params: { id: string; type: string } }>(
    '/:id/reactions/:type',
    { preHandler: app.requireUser },
    async (request) => {
      if (!['like', 'vote'].includes(request.params.type)) badRequest('只支持 like 或 vote')
      await getContent(request.appContext.id, request.params.id, request.currentUser!.id)
      const exists = await prisma.contentReaction.findUnique({
        where: {
          appId_contentId_userId_type: {
            appId: request.appContext.id,
            contentId: request.params.id,
            userId: request.currentUser!.id,
            type: request.params.type,
          },
        },
      })
      if (!exists)
        await prisma.$transaction([
          prisma.contentReaction.create({
            data: {
              appId: request.appContext.id,
              contentId: request.params.id,
              userId: request.currentUser!.id,
              type: request.params.type,
              attributes: {},
            },
          }),
          prisma.content.update({
            where: { id: request.params.id },
            data:
              request.params.type === 'like'
                ? { likeCount: { increment: 1 } }
                : { voteCount: { increment: 1 } },
          }),
        ])
      return { data: { active: true }, meta: {} }
    },
  )

  app.delete<{ Params: { id: string; type: string } }>(
    '/:id/reactions/:type',
    { preHandler: app.requireUser },
    async (request) => {
      const result = await prisma.contentReaction.deleteMany({
        where: {
          contentIdRelation: { kind: { not: 'geo_note' } },
          appId: request.appContext.id,
          contentId: request.params.id,
          userId: request.currentUser!.id,
          type: request.params.type,
        },
      })
      if (result.count)
        await prisma.content.update({
          where: { id: request.params.id },
          data:
            request.params.type === 'like'
              ? { likeCount: { decrement: 1 } }
              : { voteCount: { decrement: 1 } },
        })
      return { data: { active: false }, meta: {} }
    },
  )

  app.put<{ Params: { id: string } }>('/:id/bookmark', { preHandler: app.requireUser }, async (request) => {
    await getContent(request.appContext.id, request.params.id, request.currentUser!.id)
    const exists = await prisma.contentBookmark.findUnique({
      where: {
        appId_contentId_userId: {
          appId: request.appContext.id,
          contentId: request.params.id,
          userId: request.currentUser!.id,
        },
      },
    })
    if (!exists)
      await prisma.$transaction([
        prisma.contentBookmark.create({
          data: {
            appId: request.appContext.id,
            contentId: request.params.id,
            userId: request.currentUser!.id,
          },
        }),
        prisma.content.update({
          where: { id: request.params.id },
          data: { bookmarkCount: { increment: 1 } },
        }),
      ])
    return { data: { bookmarked: true }, meta: {} }
  })

  app.delete<{ Params: { id: string } }>(
    '/:id/bookmark',
    { preHandler: app.requireUser },
    async (request) => {
      const result = await prisma.contentBookmark.deleteMany({
        where: {
          appId: request.appContext.id,
          contentId: request.params.id,
          userId: request.currentUser!.id,
        },
      })
      if (result.count)
        await prisma.content.update({
          where: { id: request.params.id },
          data: { bookmarkCount: { decrement: 1 } },
        })
      return { data: { bookmarked: false }, meta: {} }
    },
  )

  app.post<{ Params: { id: string } }>('/:id/views', async (request) => {
    await getContent(request.appContext.id, request.params.id, request.currentUser!.id)
    await prisma.content.update({ where: { id: request.params.id }, data: { viewCount: { increment: 1 } } })
    return { data: { counted: true }, meta: {} }
  })
}

async function getContent(appId: string, id: string, viewer: string) {
  const content = await prisma.content.findFirst({
    where: { appId, id, deletedAt: null, status: 'published' },
  })
  if (
    !content ||
    content.kind === 'geo_note' ||
    (content.visibility !== 'public' && content.authorId !== viewer)
  )
    notFound('内容不存在')
  return content
}

async function viewerReaction(
  request: { currentUser?: { id: string }; appContext: { id: string } },
  contentId: string,
  type: string,
) {
  if (!request.currentUser) return null
  return prisma.contentReaction.findUnique({
    where: {
      appId_contentId_userId_type: {
        appId: request.appContext.id,
        contentId,
        userId: request.currentUser.id,
        type,
      },
    },
  })
}
