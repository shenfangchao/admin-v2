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
  if (route.includes('/gifts') || route.includes('-gift') || route.includes('/unlock/'))
    requireFeature('wallet')
  requireFeature(key)
  const post = req.method === 'POST'
  const data = (req.body ?? {}) as Record<string, unknown>
  const params = req.params as Record<string, string>
  const userId = req.login!.userId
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
    ['users/:id', 'social/:id', 'users/:id/place-profile', 'users/:id/place-media'].includes(route) &&
    params.id !== userId
  ) {
    if (
      rules.profile === 'self' ||
      (rules.profile === 'friends' && !(await friends(db, appId, userId, params.id)))
    )
      throw new FormError(403, '当前资料不可见')
  }
  if (req.method === 'PUT' && route.endsWith('/:id/follow') && rules.social === 'request')
    throw new FormError(403, '请先发送好友申请')
  if (post && key === 'direct' && route.endsWith('/gifts') && !features.includes('shop'))
    throw new FormError(403, '商城未开启')
  if (
    (post && ['discover', 'activities'].includes(route.replace(/\/$/, '')) && rules[key] !== 'on') ||
    (post && route === 'rooms' && rules.rooms !== 'user') ||
    (post && route === 'shop/orders' && rules.shop !== 'on') ||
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
