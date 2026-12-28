import { lockActiveUsers } from '../services/social-common.js'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'node:crypto'
import { prisma } from '../lib/prisma.js'
import { sha256 } from '../lib/crypto.js'
import { badRequest, forbidden } from '../lib/errors.js'
import { jsonObject, stringArray } from '../lib/http.js'
import { requirePlaceSession } from '../services/place-session.js'
import { unreadCounts } from '../services/realtime-unread.js'
import { createProvider, seal, transport } from '../services/apns.js'
import { eventSettings, installation, loadPushRules, preferences, templates } from '../services/push-events.js'
import { drainPush } from '../services/push-worker.js'

function eventList(value: unknown) {
  if (!Array.isArray(value)) badRequest('请提供推送类型')
  const events = [...new Set(stringArray(value))]
  if (events.some((type) => !Object.hasOwn(templates, type))) badRequest('无效推送类型')
  return events
}

function deviceKey(appId: string, body: Record<string, unknown>) {
  const { environment, deviceId } = body
  if (environment !== 'sandbox' && environment !== 'production') badRequest('无效推送环境')
  if (typeof deviceId !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(deviceId)) badRequest('无效设备标识')
  return { appId, environment, installation: installation(appId, deviceId) }
}

export function installPush(app: FastifyInstance) {
  const provider = createProvider()
  let running: Promise<void> | undefined
  let timer: NodeJS.Timeout | undefined
  app.addHook('onReady', async () => {
    try {
      await loadPushRules()
    } catch {
      app.log.error('推送模块未就绪，请检查本地迁移')
    }
  })
  app.addHook('onListen', async () => {
    if (transport() === 'off' || process.env.NODE_ENV === 'test') return
    timer = setInterval(() => {
      if (running) return
      running = drainPush(provider.send)
        .catch(() => app.log.warn('推送任务处理失败'))
        .finally(() => {
          running = undefined
        })
    }, 1500)
    timer.unref()
  })
  app.addHook('preClose', async () => {
    clearInterval(timer)
    await running
    provider.close()
  })

  const path = '/push'
  const user = { preHandler: [app.resolveApp, app.requireUser, requirePlaceSession] }
  app.post(path + '/devices/register', user, async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const sessionId = request.authToken!.sessionId!
    const body = jsonObject(request.body)
    const keys = deviceKey(appId, body)
    const { platform, provider, permissionStatus, deviceToken } = body
    if (platform !== 'ios' || provider !== 'apns') badRequest('仅支持 iOS APNs')
    if (permissionStatus === 'denied' || permissionStatus === 'notDetermined') {
      await prisma.pushDevice.updateMany({
        where: { ...keys, userId },
        data: { enabled: false, permission: permissionStatus, token: '' },
      })
      return { data: { enabled: false }, meta: {} }
    }
    if (permissionStatus !== 'authorized' && permissionStatus !== 'provisional') badRequest('无效授权状态')
    if (typeof deviceToken !== 'string' || !/^(?:[0-9a-fA-F]{2}){16,256}$/.test(deviceToken))
      badRequest('无效设备令牌')
    const tokenHash = sha256(appId + ':' + deviceToken.toLowerCase())
    const device = await prisma.$transaction(async (tx) => {
      await lockActiveUsers(tx, appId, [userId])
      // 串行处理安装标识或 Token 换绑。重复注册同一个会话保留已有任务。
      await tx.$queryRaw`SELECT app_id FROM push_configs WHERE app_id = ${appId} FOR UPDATE`
      const rule = await tx.pushConfig.findUnique({ where: { appId } })
      if (
        !rule?.enabled ||
        rule.transport !== transport() ||
        !(keys.environment === 'sandbox' ? rule.sandbox : rule.production)
      ) {
        forbidden('当前应用未开启该推送环境')
      }
      const where = { appId_environment_installation: keys }
      const old = await tx.pushDevice.findUnique({ where })
      const unchanged =
        old?.enabled &&
        old.userId === userId &&
        old.sessionId === sessionId &&
        old.tokenHash === tokenHash &&
        old.transport === rule.transport &&
        old.bundleId === rule.bundleId
      const binding = unchanged ? old.binding : randomUUID()
      const data = {
        userId,
        sessionId,
        tokenHash,
        binding,
        permission: permissionStatus,
        enabled: true,
        token: seal(deviceToken.toLowerCase(), appId + ':' + binding),
        registeredAt: unchanged ? old.registeredAt : new Date(),
        bundleId: rule.bundleId,
        transport: rule.transport,
      }
      await tx.pushDevice.deleteMany({
        where: { appId, environment: keys.environment, tokenHash, installation: { not: keys.installation } },
      })
      return tx.pushDevice.upsert({
        where,
        create: { ...keys, ...data },
        update: data,
        select: { id: true, enabled: true },
      })
    })
    return { data: device, meta: {} }
  })
  app.post(path + '/devices/unregister', user, async (request) => {
    const keys = deviceKey(request.appContext.id, jsonObject(request.body))
    await prisma.pushDevice.deleteMany({
      where: { ...keys, userId: request.currentUser!.id, sessionId: request.authToken!.sessionId },
    })
    return { data: { enabled: false }, meta: {} }
  })
  app.get(path + '/unread-count', user, async (request) => ({
    data: await unreadCounts(request.appContext.id, request.currentUser!.id, request.tenant.features),
    meta: {},
  }))
  app.get<{ Querystring: { includeDelivery?: string } }>(path + '/preferences', user, async (request) => {
    const appId = request.appContext.id
    const data = await preferences(appId, request.currentUser!.id)
    if (request.query.includeDelivery !== 'true') return { data, meta: {} }
    const rule = await prisma.pushConfig.findUnique({
      where: { appId },
      select: { enabled: true, transport: true, sandbox: true, production: true, events: true, bundleId: true },
    })
    const available = rule?.enabled && rule.transport === transport() && transport() !== 'off'
    const delivery = available ? {
      provider: rule.transport, bundleId: rule.bundleId, sandbox: rule.sandbox, production: rule.production,
      events: eventSettings(rule.events).events,
    } : null
    return { data: { ...data, delivery }, meta: {} }
  })
  app.put(path + '/preferences', user, async (request) => {
    const keys = { appId: request.appContext.id, userId: request.currentUser!.id }
    const body = jsonObject(request.body)
    const { enabled, preview } = body
    if (typeof enabled !== 'boolean' || typeof preview !== 'boolean' || !Array.isArray(body.muted))
      badRequest('请提供完整通知偏好')
    const muted = [...new Set(stringArray(body.muted).map((id) => id.toLowerCase()))]
    if (muted.length > 500 || muted.some((id) => !/^[a-f0-9-]{36}$/.test(id)))
      badRequest('免打扰会话编号无效')
    const data = { enabled, preview, events: eventList(body.events), muted }
    await prisma.$transaction(async (tx) => {
      await lockActiveUsers(tx, keys.appId, [keys.userId])
      await tx.pushPreference.upsert({
        where: { appId_userId: keys },
        create: { ...keys, ...data },
        update: data,
      })
    })
    return { data, meta: {} }
  })
}
