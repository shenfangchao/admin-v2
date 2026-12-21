import { notificationViews } from '../services/notification-view.js'
import { publish } from '../services/realtime-events.js'
import type { FastifyInstance } from 'fastify'
import { badRequest } from '../lib/errors.js'
import { pageMeta, pagination, jsonObject, stringArray } from '../lib/http.js'
import { prisma } from '../lib/prisma.js'
import { loadTagCatalog } from '../services/tag-catalog.js'
import { dailyRewardDate } from './wallet.js'
import { rewardSettings } from '../services/rewards.js'
import { createNotification } from '../services/notifications.js'

export default async function miscRoutes(app: FastifyInstance) {
  app.get('/room-topics', async (request) => {
    return { data: await loadTagCatalog(request.appContext.id, 'room'), meta: {} }
  })

  app.get('/discover-tags', async (request) => {
    return { data: await loadTagCatalog(request.appContext.id, 'discover'), meta: {} }
  })

  app.get('/video-tags', async (request) => {
    return { data: await loadTagCatalog(request.appContext.id, 'video'), meta: {} }
  })

  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/notifications',
    { preHandler: app.requireUser },
    async (request) => {
      const appId = request.appContext.id
      const userId = request.currentUser!.id
      const today = dailyRewardDate(new Date())
      const [claim, existingCheckIn] = await Promise.all([
        prisma.dailyRewardClaim.findUnique({
          where: { appId_userId_rewardDate: { appId, userId, rewardDate: today } },
        }),
        prisma.notification.findFirst({
          where: { appId, userId, type: 'daily_check_in', createdAt: { gte: today } },
        }),
      ])
      if (request.tenant.rules.wallet === 'on' && !claim && !existingCheckIn) {
        const settings = await rewardSettings(appId)
        await createNotification(prisma, {
          appId,
          userId,
          type: 'daily_check_in',
          title: request.tenant.name,
          body: `Daily check-in ready · +${settings.dailyCheckInReward.toString()} coins`,
          data: {
            reward: settings.dailyCheckInReward.toString(),
            rewardDate: today.toISOString().slice(0, 10),
          },
        })
      }
      const { page, pageSize, skip } = pagination(request.query)
      const where = { appId, userId, dismissedAt: null }
      const [items, total] = await prisma.$transaction([
        prisma.notification.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip, take: pageSize }),
        prisma.notification.count({ where }),
      ])
      const data = await notificationViews(appId, userId, request.tenant.rules.profile, items)
      return { data, meta: pageMeta(page, pageSize, total) }
    },
  )

  app.post('/notifications/batch', { preHandler: app.requireUser }, async (request) => {
    const body = jsonObject(request.body)
    const ids = [...new Set(stringArray(body.ids))]
    if (!ids.length || ids.length > 200 || ids.some(id => id.length !== 36)) badRequest('请指定 1 到 200 条通知')
    if (body.action !== 'read' && body.action !== 'delete') badRequest('不支持的通知操作')
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const reading = body.action === 'read'
    // 用户移除通知不影响后台统计、原始邀请和签到防重。
    const changed = await prisma.notification.updateMany({
      where: { appId, userId, id: { in: ids }, dismissedAt: null, readAt: reading ? null : undefined },
      data: reading ? { readAt: new Date() } : { dismissedAt: new Date() },
    })
    if (changed.count) {
      publish({
        appId, channel: 'notifications', type: reading ? 'notification.read' : 'notification.deleted',
        users: [userId], data: {},
      })
    }
    return { data: { changed: changed.count }, meta: {} }
  })

  app.post('/notifications/read-all', { preHandler: app.requireUser }, async (request) => {
    const changed = await prisma.notification.updateMany({
      where: { appId: request.appContext.id, userId: request.currentUser!.id, dismissedAt: null, readAt: null },
      data: { readAt: new Date() },
    })
    if (changed.count)
      publish({
        appId: request.appContext.id,
        channel: 'notifications',
        type: 'notification.read',
        users: [request.currentUser!.id],
        data: {},
      })
    return { data: { success: true }, meta: {} }
  })

  app.post<{ Params: { id: string } }>(
    '/notifications/:id/read',
    { preHandler: app.requireUser },
    async (request) => {
      const changed = await prisma.notification.updateMany({
        where: { id: request.params.id, appId: request.appContext.id, userId: request.currentUser!.id, dismissedAt: null, readAt: null },
        data: { readAt: new Date() },
      })
      if (changed.count)
        publish({
          appId: request.appContext.id,
          channel: 'notifications',
          type: 'notification.read',
          users: [request.currentUser!.id],
          data: {},
        })
      return { data: { read: true }, meta: {} }
    },
  )
}
