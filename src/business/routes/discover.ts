import type { FastifyInstance } from 'fastify'
import type { Prisma } from '@prisma/client'
import { serialize } from '../lib/serialize.js'
import { badRequest, forbidden, insufficientBalance, notFound } from '../lib/errors.js'
import { jsonObject, pageMeta, pagination, stringArray } from '../lib/http.js'
import { prisma } from '../lib/prisma.js'
import { publicUser } from '../lib/dto.js'
import { validateAttributes } from '../services/schema-validator.js'
import { blockedUserIds } from '../services/user-blocks.js'

interface DiscoverRouteOptions {
  mode?: 'discover' | 'activity'
}

interface ActivityCreateBody {
  section?: string
  title?: string
  subtitle?: string
  description?: string
  locationName?: string
  locationAddress?: string
  startAt?: string
  endAt?: string
  tags?: unknown
  isPaid?: boolean
  price?: number
  currency?: string
  schemaVersion?: number
  attributes?: unknown
  mediaIds?: unknown
}

interface FeedPostBody {
  title?: string
  description?: string
  mediaIds?: unknown
  tags?: unknown
}

export default async function discoverRoutes(app: FastifyInstance, options: DiscoverRouteOptions = {}) {
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/',
    { preHandler: app.optionalUser },
    async (request) => {
      const { page, pageSize, skip } = pagination(request.query)
      const q = request.query.q?.trim()
      const ownerId = creatorIdQuery(request.query)
      const excludedOwnerIds = request.currentUser
        ? await blockedUserIds(request.appContext.id, request.currentUser.id)
        : []
      const ownerFilter = ownerId
        ? excludedOwnerIds.length
          ? { equals: ownerId, notIn: excludedOwnerIds }
          : ownerId
        : excludedOwnerIds.length
          ? { notIn: excludedOwnerIds }
          : undefined
      const feed = request.query.feed
      if (feed && !['following', 'for-you', 'trending'].includes(feed)) badRequest('动态分类无效')
      if (feed === 'following' && !request.currentUser) forbidden('请先登录')
      const follows =
        feed === 'following'
          ? await prisma.userFollow.findMany({
              where: { appId: request.appContext.id, followerId: request.currentUser!.id },
              select: { followingId: true },
            })
          : []
      const where = {
        appId: request.appContext.id,
        deletedAt: null,
        status: 'published',
        ...kindFilter(options.mode, request.query.kind),
        ...(feed === 'following'
          ? {
              AND: [
                { kind: { not: 'geo_place' } },
                { ownerId: { in: follows.map((follow) => follow.followingId) } },
              ],
            }
          : {}),
        ...(ownerFilter ? { ownerId: ownerFilter } : {}),
        ...(request.query.section ? { section: request.query.section } : {}),
        ...(q
          ? {
              OR: [
                { title: { contains: q } },
                { subtitle: { contains: q } },
                { description: { contains: q } },
              ],
            }
          : {}),
      }
      const [items, total] = await prisma.$transaction([
        prisma.discoverItem.findMany({
          where,
          orderBy:
            feed === 'trending'
              ? [{ likeCount: 'desc' }, { createdAt: 'desc' }, { id: 'desc' }]
              : [{ sortOrder: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
          skip,
          take: pageSize,
        }),
        prisma.discoverItem.count({ where }),
      ])
      const ids = items.map((item) => item.id)
      const [joinedParticipants, viewerFavorites, viewerLikes, viewerParticipation, comments] =
        await Promise.all([
          prisma.discoverParticipant.findMany({
            where: { appId: request.appContext.id, discoverItemId: { in: ids }, status: 'joined' },
            orderBy: { createdAt: 'asc' },
          }),
          request.currentUser
            ? prisma.discoverFavorite.findMany({
                where: {
                  appId: request.appContext.id,
                  userId: request.currentUser.id,
                  discoverItemId: { in: ids },
                },
                select: { discoverItemId: true },
              })
            : [],
          request.currentUser && !options.mode
            ? prisma.discoverLike.findMany({
                where: {
                  appId: request.appContext.id,
                  userId: request.currentUser.id,
                  discoverItemId: { in: ids },
                },
                select: { discoverItemId: true },
              })
            : [],
          request.currentUser
            ? prisma.discoverParticipant.findMany({
                where: {
                  appId: request.appContext.id,
                  userId: request.currentUser.id,
                  discoverItemId: { in: ids },
                  status: 'joined',
                },
                select: { discoverItemId: true },
              })
            : [],
          prisma.comment.findMany({
            where: { appId: request.appContext.id, discoverItemId: { in: ids }, deletedAt: null },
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
      const commentAuthorMap = new Map(commentAuthors.map((author) => [author.id, author]))
      const joinedUserMap = await joinedUsersByItem(request.appContext.id, joinedParticipants)
      const favoriteSet = new Set(viewerFavorites.map((item) => item.discoverItemId))
      const likeSet = new Set(viewerLikes.map((item) => item.discoverItemId))
      const participantSet = new Set(viewerParticipation.map((item) => item.discoverItemId))
      return {
        data: serialize(
          items.map((item) => ({
            ...item,
            joinedUsers: joinedUserMap.get(item.id) ?? [],
            comments: comments
              .filter((comment) => comment.discoverItemId === item.id)
              .map((comment) => ({ ...comment, author: commentAuthorMap.get(comment.authorId) ?? null })),
            engagement: {
              favoriteCount: item.favoriteCount,
              ...(!options.mode ? { liked: likeSet.has(item.id) } : {}),
              participantCount: joinedUserMap.get(item.id)?.length ?? 0,
              favorited: favoriteSet.has(item.id),
              joined: participantSet.has(item.id),
            },
          })),
        ),
        meta: pageMeta(page, pageSize, total),
      }
    },
  )

  if (options.mode !== 'activity') {
    app.post<{ Body: FeedPostBody }>('/', { preHandler: app.requireUser }, async (request, reply) => {
      if (!request.tenant.features.includes('feeds')) forbidden('此 App 暂不支持发布动态')
      const title = request.body?.title?.trim()
      if (!title) badRequest('动态标题不能为空')
      const mediaIds = [...new Set(stringArray(request.body.mediaIds))]
      const media = mediaIds.length
        ? await prisma.media.findMany({
            where: {
              appId: request.appContext.id,
              id: { in: mediaIds },
              OR: [{ ownerId: request.currentUser!.id }, { shared: true }],
              deletedAt: null,
            },
          })
        : []
      if (media.length !== mediaIds.length || media.some((file) => !file.mime.startsWith('image/')))
        badRequest('包含无效或跨 App 的图片')
      const orderedMedia = mediaIds.map((id) => media.find((file) => file.id === id)!)
      const created = await prisma.$transaction(async (tx) => {
        const item = await tx.discoverItem.create({
          data: {
            appId: request.appContext.id,
            ownerId: request.currentUser!.id,
            kind: 'discover',
            title,
            description: request.body?.description?.trim() || null,
            coverUrl: orderedMedia[0]?.publicUrl ?? null,
            tags: stringArray(request.body?.tags).slice(0, 3) as Prisma.InputJsonValue,
            attributes: {},
            publishedAt: new Date(),
          },
        })
        if (mediaIds.length)
          await tx.discoverMedia.createMany({
            data: mediaIds.map((mediaId, index) => ({
              appId: request.appContext.id,
              discoverItemId: item.id,
              mediaId,
              role: 'gallery',
              sortOrder: index,
            })),
          })
        return item
      })
      return reply
        .code(201)
        .send({
          data: serialize({
            ...created,
            media: orderedMedia,
            comments: [],
            engagement: {
              favoriteCount: 0,
              participantCount: 0,
              favorited: false,
              joined: false,
              liked: false,
            },
          }),
          meta: {},
        })
    })

    app.delete<{ Params: { id: string } }>('/:id', { preHandler: app.requireUser }, async (request) => {
      if (!request.tenant.features.includes('feeds')) forbidden('此 App 暂不支持删除动态')
      const item = await prisma.discoverItem.findFirst({
        where: { id: request.params.id, appId: request.appContext.id, kind: 'discover', deletedAt: null },
      })
      if (!item) notFound('动态不存在')
      if (item.ownerId !== request.currentUser!.id) forbidden('只能删除自己的动态')
      const deletedAt = new Date()
      await prisma.discoverItem.update({ where: { id: item.id }, data: { deletedAt, status: 'deleted' } })
      return { data: { deletedAt }, meta: {} }
    })
  }

  if (options.mode === 'activity') {
    app.post<{ Body: ActivityCreateBody }>('/', { preHandler: app.requireUser }, async (request, reply) => {
      const body = request.body ?? {}
      const title = body.title?.trim()
      if (!title) badRequest('活动标题不能为空')
      const startAt = requiredDate(body.startAt, '活动开始时间')
      const endAt = requiredDate(body.endAt, '活动结束时间')
      if (endAt <= startAt) badRequest('活动结束时间必须晚于开始时间')
      const mediaIds = [...new Set(stringArray(body.mediaIds))]
      const media = mediaIds.length
        ? await prisma.media.findMany({
            where: {
              appId: request.appContext.id,
              id: { in: mediaIds },
              OR: [{ ownerId: request.currentUser!.id }, { shared: true }],
              deletedAt: null,
            },
          })
        : []
      if (media.length !== mediaIds.length || media.some((item) => !item.mime.startsWith('image/')))
        badRequest('活动图片包含无效、跨 App 或非图片媒体')
      const mediaMap = new Map(media.map((item) => [item.id, item]))
      const orderedMedia = mediaIds.map((id) => mediaMap.get(id)!)
      const attributes = jsonObject(body.attributes)
      const schemaVersion = body.schemaVersion ?? 1
      if (
        attributes.capacity !== undefined &&
        (!Number.isSafeInteger(attributes.capacity) || Number(attributes.capacity) < 1)
      )
        badRequest('活动人数上限无效')
      await validateAttributes(request.appContext.id, 'discover', 'activity', schemaVersion, attributes)
      const item = await prisma.$transaction(async (tx) => {
        const created = await tx.discoverItem.create({
          data: {
            appId: request.appContext.id,
            ownerId: request.currentUser!.id,
            kind: 'activity',
            section: body.section?.trim() || null,
            title,
            subtitle: body.subtitle?.trim() || null,
            description: body.description?.trim() || null,
            coverUrl: orderedMedia[0]?.publicUrl ?? null,
            locationName: body.locationName?.trim() || null,
            locationAddress: body.locationAddress?.trim() || null,
            startAt,
            endAt,
            tags: stringArray(body.tags) as Prisma.InputJsonValue,
            isPaid: body.isPaid ?? false,
            price: Math.max(0, body.price ?? 0),
            currency: body.currency?.trim() || 'COIN',
            schemaVersion,
            attributes: attributes as Prisma.InputJsonValue,
            publishedAt: new Date(),
          },
        })
        if (mediaIds.length)
          await tx.discoverMedia.createMany({
            data: mediaIds.map((mediaId, index) => ({
              appId: request.appContext.id,
              discoverItemId: created.id,
              mediaId,
              role: 'gallery',
              sortOrder: index,
            })),
          })
        await tx.discoverParticipant.create({
          data: { appId: request.appContext.id, discoverItemId: created.id, userId: request.currentUser!.id },
        })
        return created
      })
      return reply
        .code(201)
        .send({
          data: serialize({
            ...item,
            media: orderedMedia,
            comments: [],
            joinedUsers: [publicUser(request.currentUser!)],
            engagement: { favoriteCount: 0, participantCount: 1, favorited: false, joined: true },
          }),
          meta: {},
        })
    })
  }

  app.get<{ Params: { id: string } }>('/:id', { preHandler: app.optionalUser }, async (request) => {
    const item = await prisma.discoverItem.findFirst({
      where: {
        id: request.params.id,
        appId: request.appContext.id,
        deletedAt: null,
        status: 'published',
        ...kindFilter(options.mode),
      },
    })
    if (!item) notFound('Discover 数据不存在')
    const excludedCommentAuthors = request.currentUser
      ? await blockedUserIds(request.appContext.id, request.currentUser.id)
      : []
    const [media, comments, joinedParticipants, favorite, like, participant] = await Promise.all([
      prisma.discoverMedia.findMany({
        where: { appId: request.appContext.id, discoverItemId: item.id },
        orderBy: { sortOrder: 'asc' },
      }),
      prisma.comment.findMany({
        where: {
          appId: request.appContext.id,
          discoverItemId: item.id,
          deletedAt: null,
          authorId: { notIn: excludedCommentAuthors },
        },
        orderBy: { createdAt: 'asc' },
      }),
      prisma.discoverParticipant.findMany({
        where: { appId: request.appContext.id, discoverItemId: item.id, status: 'joined' },
        orderBy: { createdAt: 'asc' },
      }),
      request.currentUser
        ? prisma.discoverFavorite.findUnique({
            where: {
              appId_discoverItemId_userId: {
                appId: request.appContext.id,
                discoverItemId: item.id,
                userId: request.currentUser.id,
              },
            },
          })
        : null,
      request.currentUser && !options.mode
        ? prisma.discoverLike.findUnique({
            where: {
              appId_discoverItemId_userId: {
                appId: request.appContext.id,
                discoverItemId: item.id,
                userId: request.currentUser.id,
              },
            },
          })
        : null,
      request.currentUser
        ? prisma.discoverParticipant.findUnique({
            where: {
              appId_discoverItemId_userId: {
                appId: request.appContext.id,
                discoverItemId: item.id,
                userId: request.currentUser.id,
              },
            },
          })
        : null,
    ])
    const mediaFiles = media.length
      ? await prisma.media.findMany({
          where: {
            appId: request.appContext.id,
            id: { in: media.map((entry) => entry.mediaId) },
            deletedAt: null,
          },
        })
      : []
    const commentAuthors = comments.length
      ? await prisma.user.findMany({
          where: {
            appId: request.appContext.id,
            id: { in: [...new Set(comments.map((comment) => comment.authorId))] },
          },
          select: { id: true, displayName: true, avatarUrl: true },
        })
      : []
    const authorMap = new Map(commentAuthors.map((author) => [author.id, author]))
    const joinedUsers =
      (await joinedUsersByItem(request.appContext.id, joinedParticipants)).get(item.id) ?? []
    return {
      data: serialize({
        ...item,
        media: mediaFiles,
        joinedUsers,
        comments: comments.map((comment) => ({
          ...comment,
          author: authorMap.get(comment.authorId) ?? null,
        })),
        engagement: {
          favoriteCount: item.favoriteCount,
          participantCount: joinedUsers.length,
          favorited: !!favorite,
          joined: participant?.status === 'joined',
          ...(!options.mode ? { liked: !!like } : {}),
        },
      }),
      meta: {},
    }
  })

  app.put<{ Params: { id: string } }>('/:id/like', { preHandler: app.requireUser }, async (request) => {
    if (!request.tenant.features.includes('feeds') || options.mode === 'activity')
      forbidden('此 App 暂不支持动态点赞')
    await ensureItem(request.appContext.id, request.params.id, options.mode)
    const where = {
      appId_discoverItemId_userId: {
        appId: request.appContext.id,
        discoverItemId: request.params.id,
        userId: request.currentUser!.id,
      },
    }
    const existing = await prisma.discoverLike.findUnique({ where })
    if (!existing)
      await prisma.$transaction([
        prisma.discoverLike.create({
          data: {
            appId: request.appContext.id,
            discoverItemId: request.params.id,
            userId: request.currentUser!.id,
          },
        }),
        prisma.discoverItem.update({
          where: { id: request.params.id },
          data: { likeCount: { increment: 1 } },
        }),
      ])
    return { data: { liked: true }, meta: {} }
  })

  app.delete<{ Params: { id: string } }>('/:id/like', { preHandler: app.requireUser }, async (request) => {
    if (!request.tenant.features.includes('feeds') || options.mode === 'activity')
      forbidden('此 App 暂不支持动态点赞')
    const result = await prisma.discoverLike.deleteMany({
      where: {
        appId: request.appContext.id,
        discoverItemId: request.params.id,
        userId: request.currentUser!.id,
      },
    })
    if (result.count)
      await prisma.discoverItem.updateMany({
        where: { appId: request.appContext.id, id: request.params.id, likeCount: { gt: 0 } },
        data: { likeCount: { decrement: 1 } },
      })
    return { data: { liked: false }, meta: {} }
  })

  app.post<{ Params: { id: string }; Body: { body?: string; parentId?: string } }>(
    '/:id/comments',
    { preHandler: app.requireUser },
    async (request, reply) => {
      const item = await ensureItem(request.appContext.id, request.params.id, options.mode)
      const body = request.body?.body?.trim()
      if (!body) badRequest('评论内容不能为空')
      const comment = await prisma.$transaction(async (tx) => {
        const created = await tx.comment.create({
          data: {
            appId: request.appContext.id,
            discoverItemId: item.id,
            authorId: request.currentUser!.id,
            parentId: request.body.parentId,
            body,
            attributes: {},
          },
        })
        await tx.discoverItem.update({ where: { id: item.id }, data: { commentCount: { increment: 1 } } })
        return created
      })
      return reply.code(201).send({ data: serialize(comment), meta: {} })
    },
  )

  app.delete<{ Params: { id: string; commentId: string } }>(
    '/:id/comments/:commentId',
    { preHandler: app.requireUser },
    async (request) => {
      const comment = await prisma.comment.findFirst({
        where: {
          appId: request.appContext.id,
          id: request.params.commentId,
          discoverItemId: request.params.id,
          deletedAt: null,
        },
      })
      if (!comment) notFound('评论不存在')
      if (comment.authorId !== request.currentUser!.id) forbidden('只能删除自己的评论')
      await prisma.$transaction([
        prisma.comment.update({ where: { id: comment.id }, data: { deletedAt: new Date() } }),
        prisma.discoverItem.updateMany({
          where: { appId: request.appContext.id, id: request.params.id, commentCount: { gt: 0 } },
          data: { commentCount: { decrement: 1 } },
        }),
      ])
      return { data: { success: true }, meta: {} }
    },
  )

  app.put<{ Params: { id: string } }>('/:id/favorite', { preHandler: app.requireUser }, async (request) => {
    await ensureItem(request.appContext.id, request.params.id, options.mode)
    const exists = await prisma.discoverFavorite.findUnique({
      where: {
        appId_discoverItemId_userId: {
          appId: request.appContext.id,
          discoverItemId: request.params.id,
          userId: request.currentUser!.id,
        },
      },
    })
    if (!exists)
      await prisma.$transaction([
        prisma.discoverFavorite.create({
          data: {
            appId: request.appContext.id,
            discoverItemId: request.params.id,
            userId: request.currentUser!.id,
          },
        }),
        prisma.discoverItem.update({
          where: { id: request.params.id },
          data: { favoriteCount: { increment: 1 } },
        }),
      ])
    return { data: { favorited: true }, meta: {} }
  })

  app.delete<{ Params: { id: string } }>(
    '/:id/favorite',
    { preHandler: app.requireUser },
    async (request) => {
      const result = await prisma.discoverFavorite.deleteMany({
        where: {
          appId: request.appContext.id,
          discoverItemId: request.params.id,
          userId: request.currentUser!.id,
        },
      })
      if (result.count)
        await prisma.discoverItem.update({
          where: { id: request.params.id },
          data: { favoriteCount: { decrement: 1 } },
        })
      return { data: { favorited: false }, meta: {} }
    },
  )

  app.put<{ Params: { id: string } }>(
    '/:id/participation',
    { preHandler: app.requireUser },
    async (request) => {
      const item = await prisma.discoverItem.findFirst({
        where: {
          id: request.params.id,
          appId: request.appContext.id,
          status: 'published',
          deletedAt: null,
          ...kindFilter(options.mode),
        },
        select: { id: true, ownerId: true, isPaid: true, price: true, currency: true },
      })
      if (!item) notFound('Discover 数据不存在')
      try {
        await prisma.$transaction(async (tx) => {
          await tx.$queryRaw`SELECT id FROM discover_items WHERE id=${item.id} AND app_id=${request.appContext.id} FOR UPDATE`
          const latest = await tx.discoverItem.findFirst({
            where: { appId: request.appContext.id, id: item.id, deletedAt: null, status: 'published' },
          })
          if (!latest) notFound('活动已关闭')
          const existingParticipant = await tx.discoverParticipant.findUnique({
            where: {
              appId_discoverItemId_userId: {
                appId: request.appContext.id,
                discoverItemId: item.id,
                userId: request.currentUser!.id,
              },
            },
          })
          if (existingParticipant?.status === 'joined') return

          const capacity = Number(jsonObject(latest.attributes).capacity)
          if (latest.endAt && latest.endAt <= new Date()) badRequest('活动已结束')
          if (
            capacity > 0 &&
            (await tx.discoverParticipant.count({
              where: { appId: request.appContext.id, discoverItemId: item.id, status: 'joined' },
            })) >= capacity
          )
            badRequest('活动已满员')
          if (latest.isPaid && !request.tenant.features.includes('wallet')) forbidden('钱包未启用')
          if (existingParticipant) {
            const changed = await tx.discoverParticipant.updateMany({
              where: { id: existingParticipant.id, status: { not: 'joined' } },
              data: { status: 'joined' },
            })
            if (!changed.count) return
          } else {
            await tx.discoverParticipant.create({
              data: {
                appId: request.appContext.id,
                discoverItemId: item.id,
                userId: request.currentUser!.id,
              },
            })
          }

          const price = item.price
          if (!item.isPaid || !price || !price.greaterThan(0) || item.ownerId === request.currentUser!.id)
            return
          const previousPayment = await tx.walletTransaction.findFirst({
            where: {
              appId: request.appContext.id,
              userId: request.currentUser!.id,
              referenceType: 'activity_participation',
              referenceId: item.id,
            },
          })
          if (previousPayment) return
          const currency = item.currency || 'COIN'
          const changedWallet = await tx.wallet.updateMany({
            where: {
              appId: request.appContext.id,
              userId: request.currentUser!.id,
              currency,
              balance: { gte: price },
            },
            data: { balance: { decrement: price } },
          })
          if (!changedWallet.count) insufficientBalance(`余额不足，需要 ${price.toString()} ${currency}`)
          const wallet = await tx.wallet.findUniqueOrThrow({
            where: {
              appId_userId_currency: {
                appId: request.appContext.id,
                userId: request.currentUser!.id,
                currency,
              },
            },
          })
          await tx.walletTransaction.create({
            data: {
              appId: request.appContext.id,
              userId: request.currentUser!.id,
              type: 'activity_entry',
              amount: price.negated(),
              balanceAfter: wallet.balance,
              currency,
              referenceType: 'activity_participation',
              referenceId: item.id,
              metadata: {},
            },
          })
        })
      } catch (error) {
        // 并发报名时唯一索引只允许一个事务实际扣款，其余请求按已报名处理。
        if ((error as { code?: string }).code !== 'P2002') throw error
      }
      const joinedUsers =
        (
          await joinedUsersByItem(
            request.appContext.id,
            await prisma.discoverParticipant.findMany({
              where: { appId: request.appContext.id, discoverItemId: request.params.id, status: 'joined' },
              orderBy: { createdAt: 'asc' },
            }),
          )
        ).get(request.params.id) ?? []
      return { data: { joined: true, participantCount: joinedUsers.length, joinedUsers }, meta: {} }
    },
  )

  app.delete<{ Params: { id: string } }>(
    '/:id/participation',
    { preHandler: app.requireUser },
    async (request) => {
      await prisma.discoverParticipant.updateMany({
        where: {
          appId: request.appContext.id,
          discoverItemId: request.params.id,
          userId: request.currentUser!.id,
        },
        data: { status: 'left' },
      })
      const joinedUsers =
        (
          await joinedUsersByItem(
            request.appContext.id,
            await prisma.discoverParticipant.findMany({
              where: { appId: request.appContext.id, discoverItemId: request.params.id, status: 'joined' },
              orderBy: { createdAt: 'asc' },
            }),
          )
        ).get(request.params.id) ?? []
      return { data: { joined: false, participantCount: joinedUsers.length, joinedUsers }, meta: {} }
    },
  )
}

async function ensureItem(appId: string, id: string, mode: DiscoverRouteOptions['mode']) {
  const item = await prisma.discoverItem.findFirst({
    where: { appId, id, status: 'published', deletedAt: null, ...kindFilter(mode) },
    select: { id: true },
  })
  if (!item) notFound('Discover 数据不存在')
  return item
}

function kindFilter(
  mode: DiscoverRouteOptions['mode'],
  requestedKind?: string,
): Prisma.DiscoverItemWhereInput {
  if (mode === 'activity') return { kind: { in: ['activity', 'event'] } }
  return {
    AND: [
      { kind: { notIn: ['activity', 'event', 'geo_place'] } },
      ...(requestedKind ? [{ kind: requestedKind }] : []),
    ],
  }
}

function requiredDate(value: unknown, label: string): Date {
  if (typeof value !== 'string' || !value.trim()) badRequest(`${label}不能为空`)
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) badRequest(`${label}格式不正确`)
  return date
}

function creatorIdQuery(query: Record<string, string | undefined>) {
  const ownerId = query.ownerId?.trim()
  const userId = query.userId?.trim()
  if (ownerId && userId && ownerId !== userId) badRequest('ownerId 与 userId 不能指定不同的用户')
  return ownerId || userId
}

async function joinedUsersByItem(
  appId: string,
  participants: Array<{ discoverItemId: string; userId: string }>,
) {
  const users = participants.length
    ? await prisma.user.findMany({
        where: {
          appId,
          id: { in: [...new Set(participants.map((item) => item.userId))] },
          status: 'active',
          deletedAt: null,
        },
      })
    : []
  const userMap = new Map(users.map((user) => [user.id, publicUser(user)]))
  const result = new Map<string, ReturnType<typeof publicUser>[]>()
  for (const participant of participants) {
    const user = userMap.get(participant.userId)
    if (!user) continue
    const itemUsers = result.get(participant.discoverItemId) ?? []
    itemUsers.push(user)
    result.set(participant.discoverItemId, itemUsers)
  }
  return result
}
