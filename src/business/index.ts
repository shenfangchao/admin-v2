import { signupConfig } from '../accounts.js'
import { friends } from './services/social-common.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import type { User, PrismaClient } from '@prisma/client'
import { bind } from './lib/prisma.js'
import routes from './routes/public.js'
import { installRealtime } from './routes/realtime.js'
import { installPush } from './routes/push.js'
import { FormError } from '../catalog.js'

declare module 'fastify' {
  interface FastifyRequest {
    appContext: { id: string; appid: string; name: string; defaultLocale: string }
    currentUser?: User
    authToken?: { sessionId: string }
  }
  interface FastifyInstance {
    requireUser(req: FastifyRequest): Promise<void>
    optionalUser(req: FastifyRequest): Promise<void>
    resolveApp(req: FastifyRequest): Promise<void>
  }
}

export async function business(app: FastifyInstance, db: PrismaClient) {
  bind(db)
  app.decorate('requireUser', async (req: FastifyRequest) => {
    if (!req.login) throw new FormError(401, '请先登录')
  })
  app.decorate('optionalUser', async () => {})
  app.decorate('resolveApp', async () => {})
  app.addHook('onRequest', async (req) => {
    await app.requireUser(req)

    const tenant = req.tenant
    if (!tenant.features.includes('profile')) throw new FormError(403, '用户资料未开启')
    const cfg = await signupConfig(db, tenant.id)
    const userId = req.login!.userId
    if (!req.guestPreview && cfg.enforceOnboarding && (cfg.steps.length || cfg.minInterests)) {
      const profile = await db.signupProfile.findUnique({
        where: { appId_userId: { appId: tenant.id, userId } }, select: { completedAt: true },
      })
      if (!profile?.completedAt) throw new FormError(403, '请先完成注册引导')
    }
    if (!req.guestPreview && cfg.guestReadOnly && !['GET', 'HEAD'].includes(req.method)) {
      const guest = await db.identity.findUnique({
        where: { appId_userId_provider: { appId: tenant.id, userId, provider: 'guest' } },
        select: { userId: true },
      })
      if (guest) {
        const { guestFavorites, guestTicket, guestRecommendations } = tenant.options
        const route = req.routeOptions.url
        const allowed =
          (guestFavorites && ['PUT', 'DELETE'].includes(req.method) &&
            ['/api/v2/users/:id/favorite', '/api/v2/social/:id/favorite'].includes(route!)) ||
          (guestTicket && req.method === 'POST' && route === '/api/v2/realtime/ticket') ||
          (guestRecommendations && req.method === 'POST' && route === '/api/v2/places/recommendations')
        if (!allowed) throw new FormError(403, '请先绑定邮箱', 'GUEST_BIND_REQUIRED')
      }
    }
    req.appContext = { ...tenant, appid: tenant.publicId, defaultLocale: tenant.locale }
    req.currentUser = req.login!.user
    req.authToken = { sessionId: req.login!.id }
  })
  app.addHook('preHandler', async (req) => checkAccess(req, db))
  installRealtime(app)
  installPush(app)
  await app.register(routes)
}

const modules: Record<string, string> = {
  wallet: 'wallet',
  referrals: 'wallet',
  shop: 'shop',
  social: 'social',
  users: 'social',
  groups: 'groups',
  conversations: 'direct',
  'direct-gifts': 'direct',
  'direct-gift-orders': 'direct',
  rooms: 'rooms',
  'room-gifts': 'rooms',
  'room-gift-orders': 'rooms',
  'room-topics': 'rooms',
  calls: 'calls',
  discover: 'feeds',
  'discover-tags': 'feeds',
  activities: 'activities',
  contents: 'content',
  'video-tags': 'content',
  bottles: 'bottles',
  games: 'games',
  leaderboards: 'games',
  'pool-master': 'games',
  'mine-party': 'games',
  places: 'places',
  notes: 'places',
  lists: 'places',
  friends: 'places',
  budgets: 'records',
  expenses: 'records',
  recordings: 'profile',
  records: 'records',
  push: 'push',
  realtime: 'realtime',
  notifications: 'profile',
  search: 'profile',
  'business-fees': 'wallet',
}

async function checkAccess(req: FastifyRequest, db: PrismaClient) {
  const route = req.routeOptions.url!.slice('/api/v2/'.length)
  const base = route.split('/')[0]
  const { features, rules, id: appId } = req.tenant
  const requireFeature = (key: string) => {
    if (!features.includes(key)) throw new FormError(403, '功能未开启')
  }
  let key = modules[base]
  if (route.startsWith('users/:id/place')) key = 'places'
  if (route.endsWith('-score')) key = 'games'
  if (route.includes('/mine-party')) requireFeature('games')
  if (route.includes('/reservations')) requireFeature('rooms')
  if (route === 'rooms' && req.method === 'POST' && (req.body as { discoverItemId?: string })?.discoverItemId)
    requireFeature('activities')
  if (route.includes('/gifts') || route.includes('-gift') || route.includes('/unlock/'))
    requireFeature('wallet')
  requireFeature(key)
  if (base === 'recordings') {
    requireFeature('media')
    if (!req.tenant.options.recordings) throw new FormError(403, '个人录音未开启')
  }
  if (base === 'direct-gifts' || base === 'room-gifts' || route.endsWith('/gifts'))
    requireFeature('shop')
  const post = req.method === 'POST'
  const data = (req.body ?? {}) as Record<string, unknown>
  const params = req.params as Record<string, string>
  const userId = req.login!.userId
  if (req.guestPreview && base === 'conversations') {
    if (params.id) {
      const direct = await db.conversation.findFirst({
        where: { appId, id: params.id, type: 'direct', deletedAt: null }, select: { id: true },
      })
      if (!direct) throw new FormError(403, '仅允许好友私信')
    }
    if (post && route.endsWith('/messages') && !['text', 'sticker'].includes(String(data.type ?? 'text')))
      throw new FormError(403, '仅允许文字和表情')
  }
  if (base === 'pool-master' || base === 'mine-party') requireFeature('rooms')
  if (base === 'business-fees') requireFeature(params.type === 'create_group' ? 'groups' : 'places')
  if (data.isPaid === true || (data.expectedPrice && Number(data.expectedPrice) > 0)) requireFeature('wallet')
  if (
    data.audioMediaId ||
    data.mediaId ||
    data.coverId ||
    data.avatarId ||
    (Array.isArray(data.mediaIds) && data.mediaIds.length)
  )
    requireFeature('media')
  if (data.conversationId && route.endsWith('/share')) requireFeature('direct')
  if (base === 'groups' && (data.placeId || data.listId)) requireFeature('places')
  if (post && route === 'groups' && rules.groups === 'open' && data.memberIds === undefined)
    data.memberIds = []
  if (base === 'wallet' && route.startsWith('wallet/unlock/')) requireFeature('content')
  if (route.startsWith('rooms/') && route.includes('mine-party')) requireFeature('games')
  if (
    route.endsWith('/share') &&
    key === 'places' &&
    rules.places === 'friends' &&
    typeof data.conversationId === 'string'
  ) {
    const peer = await db.conversationMember.findFirst({
      where: { appId, conversationId: data.conversationId, userId: { not: userId } },
    })
    if (!peer || !(await friends(db, appId, userId, peer.userId))) throw new FormError(403, '只能分享给好友')
  }
  if (key === 'places' && rules.places !== 'all') {
    if (data.isPublic === true || data.visibility === 'public') throw new FormError(403, '应用未允许公开分享')
    if (Array.isArray(data.invite) && data.invite.length) {
      if (rules.places === 'private') throw new FormError(403, '清单仅本人可见')
      for (const peer of data.invite) {
        if (typeof peer !== 'string' || !(await friends(db, appId, userId, peer)))
          throw new FormError(403, '只能邀请好友')
      }
    }
  }
  if (
    (route.startsWith('users/:id/place') || /^(users|social)\/:id(\/(followers|following))?$/.test(route)) &&
    params.id !== userId && !(route.startsWith('users/:id/place') && params.id === 'me')
  ) {
    if (
      rules.profile === 'self' ||
      (rules.profile === 'friends' && !(await friends(db, appId, userId, params.id)))
    )
      throw new FormError(403, '当前资料不可见')
  }
  if (req.method === 'PUT' && route.endsWith('/:id/follow') && rules.social === 'request')
    throw new FormError(403, '请先发送好友申请')
  if (
    (post && ['discover', 'activities'].includes(route.replace(/\/$/, '')) && rules[key] !== 'on') ||
    (post && ['rooms', 'pool-master/host-room', 'mine-party/host-room'].includes(route) && rules.rooms !== 'user') ||
    (post && (route === 'shop/orders' || route.endsWith('/gifts')) && rules.shop !== 'on') ||
    (post && key === 'content' && route.endsWith('/comments') && rules.content !== 'on') ||
    (route.includes('daily-check-in') && rules.wallet !== 'on') ||
    (['expenses', 'budgets'].includes(base) && rules.records !== 'on') ||
    (route.endsWith('/share') && rules.places === 'private')
  )
    throw new FormError(403, '应用规则不允许此操作')
  if (
    post &&
    key === 'social' &&
    rules.social === 'follow' &&
    (route.endsWith('/:id/requests') || route.endsWith('/requests/:id/accept'))
  )
    throw new FormError(403, '关注模式请通过互相关注成为好友')
}
