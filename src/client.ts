import {
  normalizeInviteCode,
  rewardRegistrationReferral,
  rewardSettings,
} from './business/services/rewards.js'
import { business } from './business/index.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { PrismaClient, User, UserSession } from '@prisma/client'
import { randomInt } from 'node:crypto'
import { bootstrap } from './platform.js'
import { digest, matches, token } from './auth.js'
import { FormError } from './catalog.js'
import {
  type Body,
  appleClients,
  appleSubject,
  credentials,
  deleteUser,
  invalid,
  issue,
  newUser,
  normalize,
  publicUser,
  saveDraft,
  signupConfig,
  textField,
  updateUser,
} from './accounts.js'
import { mediaFields, readMedia, removeMedia, upload } from './media.js'

type Application = NonNullable<Awaited<ReturnType<typeof bootstrap>>>
declare module 'fastify' {
  interface FastifyRequest {
    tenant: Application
    login?: UserSession & { user: User }
  }
}
function ok(req: FastifyRequest, data: unknown) {
  return { data, meta: { requestId: req.id } }
}
function enabled(req: FastifyRequest, key: string) {
  if (!req.tenant.features.includes(key)) throw new FormError(403, '功能未开启')
}
function current(req: FastifyRequest) {
  enabled(req, 'profile')
  if (!req.login) invalid()
  return req.login.user
}
function bodyOf(req: FastifyRequest): Body {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body))
    throw new FormError(422, '请求体应为对象')
  return req.body as Body
}
const throttle = { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }
export function clientRoutes(api: FastifyInstance, db: PrismaClient, localCodes: boolean) {
  api.decorateRequest('tenant')
  api.decorateRequest('login')
  api.addHook('onRequest', async (req, reply) => {
    const id = req.headers['x-app-id'],
      key = req.headers['x-app-key']
    const meta = { requestId: req.id }
    if (typeof id !== 'string' || typeof key !== 'string' || !id || !key)
      return reply
        .code(401)
        .send({ error: { code: 'APP_CREDENTIALS_REQUIRED', message: '缺少应用凭证' }, meta })
    const tenant = await bootstrap(db, id, key)
    if (!tenant)
      return reply.code(403).send({ error: { code: 'INVALID_APP', message: '应用凭证无效' }, meta })
    req.tenant = tenant
    if (req.headers.authorization && req.routeOptions.url !== '/api/v2/auth/refresh') {
      const access = req.headers.authorization.match(/^Bearer ([\w-]{43})$/)?.[1]
      if (!access) invalid()
      const login = await db.userSession.findFirst({
        where: {
          appId: tenant.id,
          accessHash: digest(access),
          revokedAt: null,
          accessUntil: { gt: new Date() },
          expiresAt: { gt: new Date() },
          user: { status: 'active' },
        },
        include: { user: true },
      })
      if (!login) invalid()
      req.login = login
    }
    if (req.routeOptions.url === '/api/v2/media/upload') {
      enabled(req, 'media')
      current(req)
    }
  })
  api.get('/bootstrap', async (req) => {
    const { id, ...data } = req.tenant
    if (!data.features.includes('profile')) return ok(req, data)
    const cfg = await signupConfig(db, id)
    const loginMethods = []
    if (cfg.email) loginMethods.push('email')
    if (data.rules.phoneLogin && (data.rules.phoneLogin === 'password' || localCodes))
      loginMethods.push('phone')
    if (data.rules.appleLogin && appleClients(data.publicId).length) loginMethods.push('apple')
    return ok(req, {
      ...data,
      loginMethods,
      registration: cfg.registration,
      user: req.login ? publicUser(req.login.user) : null,
    })
  })
  api.get<{ Params: { key: string } }>('/features/:key', async (req, reply) => {
    const key = req.params.key
    if (!req.tenant.features.includes(key))
      return reply
        .code(403)
        .send({ error: { code: 'FEATURE_DISABLED', message: '功能未开启' }, meta: { requestId: req.id } })
    return ok(req, { key, value: req.tenant.rules[key], revision: req.tenant.revision })
  })

  function allowSMS(req: FastifyRequest) {
    enabled(req, 'profile')
    if (req.tenant.rules.phoneLogin !== 'sms') throw new FormError(403, '未启用短信登录')
    if (!localCodes || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.ip))
      throw new FormError(503, '短信服务未配置')
  }
  api.post('/auth/phone/send-code', throttle, async (req) => {
    allowSMS(req)
    const appId = req.tenant.id
    const subject = normalize('phone', bodyOf(req).phoneNumber)
    const code = String(randomInt(100000, 1000000))
    const data = { hash: digest(code), attempts: 0, expiresAt: new Date(Date.now() + 300000) }
    await db.challenge.upsert({
      where: { appId_subject: { appId, subject } },
      create: { appId, subject, ...data },
      update: data,
    })
    return ok(req, { testMode: true, code, expiresIn: 300 })
  })

  for (const action of ['register', 'login']) {
    api.post('/auth/' + action, throttle, async (req, reply) => {
      enabled(req, 'profile')
      const { id: appId, rules } = req.tenant
      const body = bodyOf(req)
      const cfg = await signupConfig(db, appId)
      const phone = body.phoneNumber !== undefined
      if (phone && body.email !== undefined) throw new FormError(422, '请选择一种登录方式')
      if (phone) enabled(req, 'phoneLogin')
      else if (!cfg.email) throw new FormError(403, '邮箱登录已关闭')
      if (action === 'register' && !cfg.registration) throw new FormError(403, '暂不开放注册')
      const provider = phone ? 'phone' : 'email'
      const subject = normalize(provider, phone ? body.phoneNumber : body.email)
      const sms = phone && rules.phoneLogin === 'sms'
      if (sms) {
        allowSMS(req)
        const code = textField(body.code, 6)
        const result = await db.challenge.deleteMany({
          where: { appId, subject, hash: digest(code), attempts: { lt: 5 }, expiresAt: { gt: new Date() } },
        })
        if (!result.count) {
          await db.challenge.updateMany({ where: { appId, subject }, data: { attempts: { increment: 1 } } })
          invalid()
        }
      }
      if (action === 'register') {
        const result = await db.$transaction(async (tx) => {
          const user = await newUser(tx, appId, provider, subject, body, !sms)
          const inviteCode = normalizeInviteCode(body.inviteCode)
          if (inviteCode) {
            enabled(req, 'wallet')
            const rewards = await rewardSettings(appId, tx)
            await rewardRegistrationReferral(tx, {
              appId,
              inviteeId: user.id,
              inviteCode,
              currency: rewards.currency,
              reward: rewards.referralReward,
            })
          }
          return issue(tx, user, provider, body.deviceId)
        })
        return reply.code(201).send(ok(req, result))
      }
      const identity = await db.identity.findUnique({
        where: { appId_provider_subject: { appId, provider, subject } },
        include: { user: true },
      })
      if (!sms && !(await matches(textFieldPassword(body.password), identity?.passwordHash ?? undefined)))
        invalid()
      if (!identity) invalid()
      return ok(
        req,
        await db.$transaction(async (tx) => {
          // 密码校验期间可能发生后台重置，签发会话前在同一用户锁下复核。
          await tx.$queryRaw`SELECT id FROM User WHERE appId=${appId} AND id=${identity.userId} FOR UPDATE`
          const current = await tx.identity.findUnique({
            where: { appId_provider_subject: { appId, provider, subject } },
          })
          if (
            !current ||
            current.userId !== identity.userId ||
            current.passwordHash !== identity.passwordHash
          )
            invalid()
          return issue(tx, identity.user, provider, body.deviceId)
        }),
      )
    })
  }
  api.post('/auth/apple/nonce', throttle, async (req) => {
    enabled(req, 'profile')
    enabled(req, 'appleLogin')
    const appId = req.tenant.id
    if (!appleClients(req.tenant.publicId).length) throw new FormError(503, '当前应用未配置 Apple 登录')
    const nonce = token(),
      hash = digest(nonce)
    await db.challenge.deleteMany({ where: { appId, expiresAt: { lte: new Date() } } })
    await db.challenge.create({
      data: { appId, subject: 'apple:' + hash, hash, expiresAt: new Date(Date.now() + 300000) },
    })
    return ok(req, { nonce, expiresIn: 300 })
  })
  api.post('/auth/apple', throttle, async (req) => {
    enabled(req, 'profile')
    enabled(req, 'appleLogin')
    const { id: appId, publicId, rules } = req.tenant
    const body = bodyOf(req)
    const subject = await appleSubject(publicId, body)
    const result = await db.$transaction(async (tx) => {
      const consumed = await tx.challenge.deleteMany({
        where: { appId, subject: 'apple:' + digest(String(body.nonce)), expiresAt: { gt: new Date() } },
      })
      if (!consumed.count) invalid()
      const row = await tx.identity.findUnique({
        where: { appId_provider_subject: { appId, provider: 'apple', subject } },
        include: { user: true },
      })
      if (!row && (rules.appleLogin !== 'register' || !(await signupConfig(tx, appId)).registration))
        throw new FormError(403, '未开放 Apple 新用户注册')
      const user = row?.user ?? (await newUser(tx, appId, 'apple', subject, body, false))
      return issue(tx, user, 'apple', body.deviceId)
    })
    return ok(req, result)
  })
  api.post('/auth/refresh', throttle, async (req) => {
    enabled(req, 'profile')
    const pair = credentials()
    const result = await db.userSession.updateMany({
      where: {
        appId: req.tenant.id,
        refreshHash: digest(textField(bodyOf(req).refreshToken, 128)),
        expiresAt: { gt: new Date() },
        revokedAt: null,
        user: { status: 'active' },
      },
      data: pair.record,
    })
    if (result.count !== 1) invalid()
    return ok(req, pair.tokens)
  })
  api.post('/auth/logout', async (req) => {
    if (!req.login) invalid()
    await db.userSession.update({ where: { id: req.login.id }, data: { revokedAt: new Date() } })
    api.server.emit('sessionRevoked', req.tenant.id, req.login.id)
    return ok(req, { loggedOut: true })
  })
  api.get('/users/me', async (req) => {
    const user = current(req)
    const profile = await db.signupProfile.findUnique({
      where: { appId_userId: { appId: user.appId, userId: user.id } },
    })
    const badges = (user.attributes as Record<string, unknown> | null)?.unreadBadges
    return ok(req, { ...publicUser(user), onboardingCompleted: !!profile?.completedAt,
      unreadBadges: typeof badges === 'boolean' ? badges : undefined })
  })
  api.patch('/users/me', async (req) => {
    const user = current(req),
      body = bodyOf(req)
    if (body.avatarId) enabled(req, 'media')
    if (body.unreadBadges !== undefined) {
      if (typeof body.unreadBadges !== 'boolean') throw new FormError(422, '角标选项无效')
      const flag = body.unreadBadges ? 'true' : 'false'
      return ok(req, await db.$transaction(async tx => {
        await tx.$executeRaw`UPDATE User SET attributes = JSON_SET(attributes, '$.unreadBadges', CAST(${flag} AS JSON)) WHERE appId = ${user.appId} AND id = ${user.id}`
        return updateUser(tx, user.appId, user.id, body)
      }))
    }
    return ok(req, await updateUser(db, user.appId, user.id, body))
  })
  api.delete('/users/me', async (req) => {
    const user = current(req)
    if (bodyOf(req).confirm !== true) throw new FormError(422, '请确认注销')
    await db.$transaction((tx) => deleteUser(tx, user.appId, user.id))
    return ok(req, { deleted: true })
  })
  api.get('/onboarding/config', async (req) => {
    enabled(req, 'profile')
    return ok(req, await signupConfig(db, req.tenant.id))
  })
  api.get('/users/interests', async (req) => {
    enabled(req, 'profile')
    return ok(req, (await signupConfig(db, req.tenant.id)).tags)
  })
  api.get('/onboarding/me', async (req) => {
    const user = current(req)
    const profile = await db.signupProfile.findUnique({
      where: { appId_userId: { appId: user.appId, userId: user.id } },
      select: { draft: true, revision: true, completedAt: true },
    })
    return ok(req, profile ?? { draft: {}, revision: 0, completedAt: null })
  })
  for (const step of ['draft', 'complete']) {
    api.post('/onboarding/' + step, async (req) => {
      const user = current(req)
      return ok(
        req,
        await db.$transaction((tx) =>
          saveDraft(tx, user, bodyOf(req), step === 'complete', req.tenant.features.includes('media')),
        ),
      )
    })
  }
  api.post('/media/upload', async (req, reply) => {
    enabled(req, 'media')
    const user = current(req)
    const category = String((req.query as { category?: string }).category ?? 'content')
    if (!['content', 'avatar', 'message'].includes(category)) throw new FormError(422, '未知媒体用途')
    const file = await db.$transaction(
      (tx) => upload(tx, user.appId, user.id, bodyOf(req).file, req.tenant.rules.media, category),
      { timeout: 45000 },
    )
    return reply.code(201).send(ok(req, file))
  })
  api.get<{ Params: { id: string } }>('/media/:id', async (req) => {
    enabled(req, 'media')
    const user = current(req)
    const file = await db.media.findFirst({
      where: { appId: user.appId, id: req.params.id, OR: [{ ownerId: user.id }, { shared: true }] },
      select: mediaFields,
    })
    if (!file) throw new FormError(404, '媒体不存在')
    return ok(req, file)
  })
  api.get<{ Params: { id: string } }>('/media/:id/content', async (req, reply) => {
    enabled(req, 'media')
    const user = current(req)
    return readMedia(db, user.appId, req.params.id, user.id, req.headers.range, reply)
  })
  api.delete<{ Params: { id: string } }>('/media/:id', async (req) => {
    enabled(req, 'media')
    const user = current(req)
    await db.$transaction((tx) => removeMedia(tx, user.appId, req.params.id, user.id))
    return ok(req, { deleted: true })
  })
  api.get<{ Querystring: { locale?: string } }>('/legal-documents', async (req) => {
    enabled(req, 'policy')
    const { id: appId } = req.tenant
    const locale = textField(req.query.locale ?? req.tenant.locale, 24)
    const document = await db.legalDocument.findFirst({
      where: { appId, locale },
      orderBy: { revision: 'desc' },
      omit: { appId: true },
    })
    if (!document) throw new FormError(404, '该语言尚未发布协议')
    const accepted =
      req.login &&
      (await db.acceptance.findFirst({
        where: { appId, locale, userId: req.login.userId },
        orderBy: { revision: 'desc' },
      }))
    const needsAcceptance =
      !accepted || (req.tenant.rules.policy === 'on' && accepted.revision !== document.revision)
    return ok(req, { ...document, needsAcceptance })
  })
  api.post('/legal-documents/accept', async (req) => {
    enabled(req, 'policy')
    const { id: userId, appId } = current(req)
    const body = bodyOf(req)
    const locale = textField(body.locale ?? req.tenant.locale, 24)
    const latest = await db.legalDocument.findFirst({
      where: { appId, locale },
      orderBy: { revision: 'desc' },
    })
    if (!latest || latest.revision !== body.revision) throw new FormError(409, '请重新阅读最新协议')
    const data = { appId, userId, locale, revision: latest.revision }
    await db.acceptance.upsert({ where: { appId_userId_locale_revision: data }, create: data, update: {} })
    return ok(req, { accepted: true })
  })
  api.post('/reports', async (req, reply) => {
    enabled(req, 'moderation')
    const user = current(req)
    const body = bodyOf(req)
    const targetType = textField(body.targetType, 20),
      targetId = textField(body.targetId, 36)
    const where = { appId: user.appId, id: targetId }
    let valid = false
    if (targetType === 'user' && targetId.toLowerCase() !== user.id)
      valid = !!(await db.user.findFirst({ where }))
    if (targetType === 'media' && req.tenant.features.includes('media'))
      valid = !!(await db.media.findFirst({ where: { ...where, shared: true } }))
    if (targetType === 'room' && req.tenant.features.includes('rooms'))
      valid = !!(await db.room.findFirst({ where: { ...where, deletedAt: null } }))
    if (targetType === 'content' && req.tenant.features.includes('content'))
      valid = !!(await db.content.findFirst({
        where: { ...where, visibility: 'public', status: 'published', deletedAt: null },
      }))
    if (targetType === 'activity' && req.tenant.features.includes('activities'))
      valid = !!(await db.discoverItem.findFirst({
        where: { ...where, kind: { in: ['activity', 'event'] }, status: 'published', deletedAt: null },
      }))
    if (targetType === 'discover' && req.tenant.features.includes('feeds'))
      valid = !!(await db.discoverItem.findFirst({
        where: {
          ...where,
          kind: { notIn: ['activity', 'event', 'geo_place'] },
          status: 'published',
          deletedAt: null,
        },
      }))
    if (targetType === 'comment')
      valid = !!(await db.comment.findFirst({
        where: {
          ...where,
          deletedAt: null,
          OR: [
            { contentIdRelation: { visibility: 'public', deletedAt: null, status: 'published' } },
            { discoverItemIdRelation: { status: 'published', deletedAt: null } },
          ],
        },
      }))
    if (!valid) throw new FormError(404, '举报对象不存在')
    const data = await db.ticket.create({
      data: {
        appId: user.appId,
        reporterId: user.id,
        kind: 'report',
        targetType,
        targetId,
        reason: textField(body.reason, 160),
        detail: textField(body.detail, 3000, true),
      },
      select: { id: true, status: true },
    })
    return reply.code(201).send(ok(req, data))
  })
  api.get<{ Querystring: { page?: string } }>('/reports', async (req) => {
    enabled(req, 'moderation')
    const user = current(req)
    const page = Math.min(10000, Math.max(1, parseInt(req.query.page ?? '1', 10) || 1))
    return ok(
      req,
      await db.ticket.findMany({
        where: { appId: user.appId, reporterId: user.id, kind: 'report' },
        omit: { appId: true, contact: true },
        orderBy: { createdAt: 'desc' },
        take: 20,
        skip: (page - 1) * 20,
      }),
    )
  })
  api.post('/feedback', async (req, reply) => {
    enabled(req, 'moderation')
    if (req.login) current(req)
    else if (req.tenant.rules.moderation !== 'on') invalid()
    const body = bodyOf(req)
    const data = await db.ticket.create({
      data: {
        appId: req.tenant.id,
        reporterId: req.login?.userId,
        kind: 'feedback',
        reason: '用户反馈',
        detail: textField(body.content, 3000),
        contact: textField(body.contact, 190, true),
      },
      select: { id: true, status: true },
    })
    return reply.code(201).send(ok(req, data))
  })
  api.register(async (child) => business(child, db))
}

function textFieldPassword(value: unknown) {
  if (typeof value !== 'string' || value.length > 128) invalid()
  return value
}
