import { profileVoiceTag } from './business/services/user-discovery.js'
import { guestRouteAllowed } from './guest-permissions.js'
import { supportOptions, supportHistory } from './support.js'
import { lockActiveUsers, socialTransaction } from './business/services/social-common.js'
import { profileVoice, requireVoice, selectedRecording, voiceCategories } from './profile-voice.js'
import { equippedAvatarFrame } from './business/services/shop.js'
import { eraseUserMessages } from './admin-delete.js'
import { leaveRoomsOnDeletion } from './business/services/room-live.js'
import { bindGuest, recoverPassword, setRecovery } from './account-recovery.js'
import {
  normalizeInviteCode,
  rewardRegistrationReferral,
  rewardSettings,
} from './business/services/rewards.js'
import { business } from './business/index.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { Prisma, PrismaClient, User, UserSession } from '@prisma/client'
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
  onboardingStatus,
  needsOnboarding,
  saveDraft,
  signupConfig,
  textField,
  updateUser,
} from './accounts.js'
import { mediaFields, readMedia, removeMedia, upload } from './media.js'

type Application = NonNullable<Awaited<ReturnType<typeof bootstrap>>>
declare module 'fastify' {
  interface FastifyRequest {
    guestPreview?: boolean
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
// 使用匹配后的路由模板，避免将好友、钱包等其他只读接口一起开放。
const guestAccountRoutes = new Set([
  'POST /auth/login', 'POST /auth/register', 'POST /auth/guest', 'POST /auth/bind-email',
  'POST /auth/logout', 'POST /auth/reset-password', 'POST /auth/phone/send-code',
  'POST /auth/apple', 'POST /auth/apple/nonce',
  'GET /bootstrap', 'GET /users/me', 'DELETE /users/me', 'GET /onboarding/config',
  'GET /onboarding/me', 'POST /onboarding/draft', 'GET /legal-documents',
  'POST /legal-documents/accept', 'GET /reports/options', 'GET /reports/history',
  'POST /reports', 'POST /feedback',
])

async function checkGuestPreview(req: FastifyRequest, db: PrismaClient) {
  const appId = req.tenant.id
  const userId = req.login!.userId
  const guest = await db.identity.findUnique({
    where: { appId_userId_provider: { appId, userId, provider: 'guest' } }, select: { userId: true },
  })
  if (!guest) return
  const cfg = await signupConfig(db, appId)
  if (!cfg.guestReadOnly) return
  req.guestPreview = true
  const route = req.routeOptions.url!.replace(/^\/api\/v2/, '').replace(/\/$/, '')
  const key = req.method + ' ' + route
  if (guestAccountRoutes.has(key)) return
  const permissions = req.tenant.options.guestPermissions
  if (!permissions.includes('voices.play')) {
    req.tenant.options = { ...req.tenant.options, voiceIntro: false, recordings: false }
  }
  if (!guestRouteAllowed(permissions, key)) throw new FormError(403, '请先登录或注册', 'GUEST_BIND_REQUIRED')
  if ((key === 'GET /users' || key === 'GET /social') && (req.query as { favoritesOnly?: string }).favoritesOnly === 'true'
      && !permissions.includes('users.favorite')) throw new FormError(403, '请先登录或注册', 'GUEST_BIND_REQUIRED')
  if (key === 'GET /rooms' && (req.query as { status?: string }).status !== 'active')
    throw new FormError(403, '仅可浏览开放房间')
  if (cfg.steps.includes('ageConfirmed')) {
    const profile = await db.signupProfile.findUnique({
      where: { appId_userId: { appId, userId } }, select: { ageConfirmedAt: true },
    })
    if (!profile?.ageConfirmedAt) throw new FormError(403, '请先确认年龄')
  }
  if (req.tenant.features.includes('policy')) {
    const documents = await db.legalDocument.findMany({
      where: { appId }, select: { locale: true, revision: true }, orderBy: { revision: 'desc' }, distinct: ['locale'],
    })
    if (documents.length) {
      const accepted = await db.acceptance.findFirst({
        where: { appId, userId, ...(req.tenant.rules.policy === 'on' ? { OR: documents } : {}) },
      })
      if (!accepted) throw new FormError(403, '请先确认协议')
    }
  }
}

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
      if (tenant.options.guestPreview) await checkGuestPreview(req, db)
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
    if (cfg.registration && cfg.guestLogin) loginMethods.push('guest')
    if (cfg.email) loginMethods.push('email')
    if (data.rules.phoneLogin && (data.rules.phoneLogin === 'password' || localCodes))
      loginMethods.push('phone')
    if (data.rules.appleLogin && appleClients(data.publicId).length) loginMethods.push('apple')
    return ok(req, {
      ...data,
      loginMethods,
      recoveryEnabled: cfg.email && cfg.recoveryEnabled,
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

  api.post('/auth/guest', throttle, async (req, reply) => {
    enabled(req, 'profile')
    const appId = req.tenant.id
    const cfg = await signupConfig(db, appId)
    if (!cfg.registration || !cfg.guestLogin) throw new FormError(403, '游客注册未开放')
    const body = req.body == null ? {} : bodyOf(req)
    const result = await db.$transaction(async (tx) => {
      let user = await newUser(tx, appId, 'guest', token(), { displayName: 'Guest' }, false)
      if (req.tenant.options.guestPreview && cfg.guestReadOnly) {
        user = await tx.user.update({ where: { id: user.id }, data: { username: 'guest_' + user.id.slice(0, 12).replace('-', '') } })
      }
      return issue(tx, user, 'guest', body.deviceId)
    })
    return reply.code(201).send(ok(req, result))
  })
  api.post('/auth/bind-email', throttle, async (req) => {
    const user = current(req)
    const cfg = await signupConfig(db, user.appId)
    if (!cfg.email) throw new FormError(403, '邮箱登录已关闭')
    const result = await db.$transaction(async (tx) => {
      await bindGuest(tx, user.appId, user.id, bodyOf(req))
      return setRecovery(tx, user.appId, user.id, cfg.recoveryEnabled)
    })
    return ok(req, { ...result, isGuest: false, user: publicUser(user) })
  })
  api.post('/auth/reset-password', throttle, async (req) => {
    enabled(req, 'profile')
    const appId = req.tenant.id
    const cfg = await signupConfig(db, appId)
    if (!cfg.email || !cfg.recoveryEnabled) throw new FormError(403, '恢复码找回未开启')
    const result = await db.$transaction((tx) => recoverPassword(tx, appId, bodyOf(req)))
    for (const session of result.sessions) api.server.emit('sessionRevoked', appId, session.id)
    return ok(req, { recoveryCode: result.recoveryCode })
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
          const recovery = await setRecovery(tx, appId, user.id, !phone && cfg.recoveryEnabled)
          return { ...(await issue(tx, user, provider, body.deviceId)), ...recovery }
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
    const guest = await db.identity.findFirst({
      where: { appId: user.appId, userId: user.id, provider: 'guest' },
      select: { userId: true },
    })
    const badges = (user.attributes as Record<string, unknown> | null)?.unreadBadges
    return ok(req, {
      ...publicUser(user),
      username: user.username,
      ...(req.tenant.options.voiceTag
        ? { voiceTag: profileVoiceTag(user.attributes, new Set((await signupConfig(db, user.appId)).tags)) }
        : {}),
      avatarFrame: await equippedAvatarFrame(user.appId, user.id),
      selectedRecording: req.tenant.options.recordings && req.tenant.features.includes('media')
        ? await selectedRecording(db, user.appId, user.id)
        : null,
      voiceIntro: req.tenant.options.voiceIntro && req.tenant.features.includes('media')
        ? await profileVoice(db, user.appId, user.id, user.voiceIntroId)
        : null,
      isGuest: !!guest,
      ...(req.guestPreview ? { guestPreview: true } : {}),
      ...(await onboardingStatus(db, user)),
      unreadBadges: typeof badges === 'boolean' ? badges : undefined,
    })
  })
  api.patch('/users/me', async (req) => {
    const user = current(req),
      body = bodyOf(req)
    if (body.avatarId) enabled(req, 'media')
    const tag = body.voiceTag
    if (tag === undefined && body.unreadBadges === undefined)
      return ok(req, await updateUser(db, user.appId, user.id, body))
    if (body.unreadBadges !== undefined && typeof body.unreadBadges !== 'boolean')
      throw new FormError(422, '角标选项无效')
    if (tag !== undefined && !req.tenant.options.voiceTag) throw new FormError(403, '语音标签未开启')
    const { appId, id: userId } = user
    const result = await db.$transaction(async (tx) => {
      await lockActiveUsers(tx, appId, [userId])
      const where = { appId_id: { appId, id: userId } }
      const current = await tx.user.findUniqueOrThrow({ where, select: { attributes: true } })
      const attributes = { ...(current.attributes as Record<string, Prisma.InputJsonValue>) }
      if (typeof body.unreadBadges === 'boolean') attributes.unreadBadges = body.unreadBadges
      if (tag !== undefined) {
        const cfg = await signupConfig(tx, appId)
        if (cfg.minInterests > 1 || typeof tag !== 'string' || !cfg.tags.includes(tag))
          throw new FormError(422, '语音标签无效')
        // 只替换当前配置中的标签，保留其他来源的兴趣和资料属性。
        const interests = Array.isArray(attributes.interests) ? attributes.interests : []
        attributes.interests = [tag, ...interests.filter(value => !cfg.tags.includes(value))]
        const key = { appId_userId: { appId, userId } }
        const profile = await tx.signupProfile.findUnique({ where: key })
        if (profile?.completedAt) {
          const draft = { ...(profile.draft as Record<string, Prisma.InputJsonValue>), interestIds: [tag] }
          await tx.signupProfile.update({ where: key, data: { draft, revision: { increment: 1 } } })
        }
      }
      await tx.user.update({ where, data: { attributes } })
      const updated = await updateUser(tx, appId, userId, body)
      return tag === undefined ? updated : { ...updated, voiceTag: tag }
    })
    return ok(req, result)
  })
  api.route<{ Querystring: { voiceIntroId?: string } }>({
    method: ['PUT', 'DELETE'],
    url: '/users/me/voice-intro',
    handler: async (req) => {
      const user = current(req)
      const { appId, id: userId } = user
      const publishing = req.method === 'PUT'
      if (!req.tenant.options.voiceIntro) throw new FormError(403, '语音介绍未开启')
      if (publishing && req.tenant.rules.media !== 'all') throw new FormError(403, '音视频上传未开启')
      const input = publishing ? bodyOf(req) : null
      const next = input ? textField(input.voiceIntroId, 36) : null
      const expected = input ? input.previousVoiceIntroId : req.query.voiceIntroId
      const result = await db.$transaction(async (tx) => {
        await lockActiveUsers(tx, appId, [userId])
        const where = { appId_id: { appId, id: userId } }
        const { voiceIntroId: old } = await tx.user.findUniqueOrThrow({
          where,
          select: { voiceIntroId: true },
        })
        if (old === next) return { voiceIntroId: old, voiceIntro: await profileVoice(tx, appId, userId, old) }
        if (expected !== undefined && expected !== old)
          throw new FormError(409, '语音介绍已变化，请刷新后重试')
        const cfg = await signupConfig(tx, appId)
        const profile = await tx.signupProfile.findUnique({ where: { appId_userId: { appId, userId } } })
        if (publishing && needsOnboarding(cfg, profile?.completedAt))
          throw new FormError(403, '请先完成注册引导')
        const voiceIntro = next ? await requireVoice(tx, appId, userId, next) : null
        await tx.user.update({ where, data: { voiceIntroId: next } })
        // 同步完成后的引导快照，移除介绍不重置引导完成时间。
        if (profile?.completedAt) {
          const draft = { ...(profile.draft as Record<string, Prisma.InputJsonValue>) }
          if (next) draft.voiceIntroId = next
          else delete draft.voiceIntroId
          await tx.signupProfile.update({
            where: { appId_userId: { appId, userId } },
            data: { draft, revision: { increment: 1 } },
          })
        }
        if (old) await removeMedia(tx, appId, old, userId, { keepReferenced: true })
        return { voiceIntroId: next, voiceIntro }
      })
      return ok(req, result)
    },
  })
  api.delete('/users/me', async (req) => {
    const user = current(req)
    if (bodyOf(req).confirm !== true) throw new FormError(422, '请确认注销')
    const sessions = await socialTransaction(async (tx) => {
      await lockActiveUsers(tx, user.appId, [user.id])
      const sessions = await tx.userSession.findMany({
        where: { appId: user.appId, userId: user.id, revokedAt: null },
        select: { id: true },
      })
      await leaveRoomsOnDeletion(tx, user.appId, user.id)
      await eraseUserMessages(tx, user.appId, user.id)
      await deleteUser(tx, user.appId, user.id)
      return sessions
    })
    for (const session of sessions) api.server.emit('sessionRevoked', user.appId, session.id)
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
      if (req.guestPreview && Object.keys(bodyOf(req)).some(key => !['ageConfirmed', 'revision'].includes(key)))
        throw new FormError(403, '请先登录或注册', 'GUEST_BIND_REQUIRED')
      return ok(
        req,
        await db.$transaction((tx) =>
          saveDraft(tx, user, bodyOf(req), step === 'complete', req.tenant.features.includes('media'), req.tenant.options.voiceIntro),
        ),
      )
    })
  }
  api.post('/media/upload', async (req, reply) => {
    enabled(req, 'media')
    const user = current(req)
    const category = String((req.query as { category?: string }).category ?? 'content')
    if (!['content', 'avatar', 'message', ...voiceCategories].includes(category))
      throw new FormError(422, '未知媒体用途')
    const body = bodyOf(req)
    const audio = voiceCategories.includes(category)
    if (audio && !req.tenant.options.voiceIntro && !req.tenant.options.recordings)
      throw new FormError(403, '个人语音功能未开启')
    // 时长仅供展示，缺失或无法存储时留空，不影响上传和发布。
    const ms = Number(body.durationMs)
    const voice = audio
      ? {
          requestId: textField(body.requestId, 96, true) || undefined,
          durationMs: Number.isInteger(ms) && ms > 0 && ms <= 2147483647 ? ms : undefined,
        }
      : undefined
    const file = await db.$transaction(
      (tx) =>
        upload(tx, user.appId, user.id, body.file, req.tenant.rules.media, audio ? 'voice' : category, voice),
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
    return readMedia(db, user.appId, req.params.id, user.id, req.headers.range, reply, req.guestPreview ? req.tenant.options.guestPermissions : undefined)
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
    let document = await db.legalDocument.findFirst({
      where: { appId, locale },
      orderBy: { revision: 'desc' },
      omit: { appId: true },
    })
    if (!document && req.guestPreview) {
      document = await db.legalDocument.findFirst({
        where: { appId }, orderBy: [{ revision: 'desc' }, { locale: 'asc' }], omit: { appId: true },
      })
    }
    if (!document) throw new FormError(404, '该语言尚未发布协议')
    const accepted =
      req.login &&
      (await db.acceptance.findFirst({
        where: { appId, locale: document.locale, userId: req.login.userId },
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
  api.get('/reports/options', async (req) => {
    enabled(req, 'moderation')
    const user = current(req)
    return ok(req, await supportOptions(db, user.appId))
  })
  api.get<{ Querystring: Record<string, string> }>('/reports/history', async (req) => {
    enabled(req, 'moderation')
    const user = current(req)
    const result = await db.$transaction((tx) => supportHistory(tx, user.appId, user.id, req.query))
    return { data: result.data, meta: { ...result.meta, requestId: req.id } }
  })
  api.post('/reports', async (req, reply) => {
    enabled(req, 'moderation')
    const user = current(req)
    const body = bodyOf(req)
    const targetType = textField(body.targetType, 20),
      targetId = textField(body.targetId, 36)
    const options = await supportOptions(db, user.appId)
    const reason = textField(body.reason, 160)
    if (options.userOnly && targetType !== 'user') throw new FormError(422, '该应用仅支持举报用户')
    if (targetType === 'user' && options.reasons.length && !options.reasons.includes(reason))
      throw new FormError(422, '请选择有效举报原因')
    const where = { appId: user.appId, id: targetId }
    let valid = false
    if (targetType === 'user' && targetId.toLowerCase() !== user.id)
      valid = !!(await db.user.findFirst({ where: { ...where, status: 'active', deletedAt: null } }))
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
    const detail = textField(body.detail, options.detailLimit, true)
    const data = await db.$transaction(async (tx) => {
      await lockActiveUsers(tx, user.appId, targetType === 'user' ? [user.id, targetId] : [user.id])
      return tx.ticket.create({
        data: { appId: user.appId, reporterId: user.id, kind: 'report', targetType, targetId, reason, detail },
        select: { id: true, status: true },
      })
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
    const appId = req.tenant.id
    const reporterId = req.login?.userId
    const options = await supportOptions(db, appId)
    const topic = textField(body.topic, 160, true)
    if (options.topics.length && !options.topics.includes(topic))
      throw new FormError(422, '请选择有效客服分类')
    const detail = textField(body.content, options.detailLimit, Boolean(topic))
    const contact = textField(body.contact, 190, true)
    const data = await db.$transaction(async (tx) => {
      if (reporterId) await lockActiveUsers(tx, appId, [reporterId])
      return tx.ticket.create({
        data: { appId, reporterId, kind: 'feedback', reason: topic || '用户反馈', detail, contact },
        select: { id: true, status: true },
      })
    })
    return reply.code(201).send(ok(req, data))
  })
  api.register(async (child) => business(child, db))
}

function textFieldPassword(value: unknown) {
  if (typeof value !== 'string' || value.length > 128) invalid()
  return value
}
