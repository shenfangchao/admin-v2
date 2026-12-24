import { optionForm, saveOptions, readOptions } from './module-options.js'
import { checkSignupMedia, signupConfig } from './accounts.js'
import { mediaVersion } from './admin-edit.js'
import { callsPanel } from './admin-calls.js'
import { inboxPanel, saveInboxRule, sendInbox } from './admin-inbox.js'
import type { OnlineRow } from './business/routes/realtime.js'
import { publish as publishChange } from './business/services/realtime-events.js'
import { relationPanel, candidateFilter } from './admin-social.js'
import { friends } from './business/services/social-common.js'
import { feeItems } from './business/services/business-fees.js'
import { feePanel } from './admin-fees.js'
import { placePanel, placePages, readPlaceRows } from './admin-places.js'
import { related, relatedData, groupCandidates } from './admin-related.js'
import { removable } from './admin-delete.js'
import { Grid, type Query, savedQuery, statusNames, contains, matchingKeys, newest } from './grid.js'
import { loadPushRules } from './business/services/push-events.js'
import { sections, managementData, manage } from './management.js'
import { readMedia } from './media.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { digest, hashPassword, matches } from './auth.js'
import {
  catalog,
  features,
  keys,
  roles,
  ruleFor,
  navigation,
  checkDependencies,
  selected,
  FormError,
} from './catalog.js'
import { locales, scope, type Session } from './platform.js'

type Body = Record<string, unknown>
type Tx = Prisma.TransactionClient
const pages: Record<string, string> = {
  apps: '应用管理',
  dashboard: '应用概览',
  settings: '功能配置',
  navigation: '导航设置',
  members: '成员与权限',
  audit: '操作审计',
}
const actions: Record<string, string> = {
  'calls.policy': '设置视频通话范围',
  'calls.allow': '加入视频通话白名单',
  'calls.remove': '移出视频通话白名单',
  'inbox.send': '发送站内通知',
  'inbox.rule': '更新通知模板与开关',
  'profile.create': '创建用户',
  'direct.editRecord': '编辑会话名称',
  'media.editRecord': '编辑媒体',
  'places.editRecord': '编辑地点、笔记、清单或评论',
  'groups.editRecord': '编辑群组',
  'rooms.editRecord': '编辑房间',
  'content.editRecord': '编辑内容或评论',
  'feeds.editRecord': '编辑动态或评论',
  'activities.editRecord': '编辑活动或评论',
  'shop.editRecord': '编辑商品',
  'games.editRecord': '编辑排行榜',
  'records.editRecord': '编辑用户记录',
  'wallet.editRecord': '编辑充值商品',
  'profile.edit': '编辑用户',
  'profile.activate': '恢复用户',
  'profile.suspend': '停用用户',
  'profile.identity': '变更登录账号',
  'profile.avatar': '更换用户头像',
  'profile.balance': '校正金币余额',
  'profile.resetPassword': '重置用户密码',
  'profile.score': '校正游戏分数',
  'profile.addRelated': '新增用户关系',
  'profile.delete': '删除用户',
  'profile.signup': '调整注册引导',
  'media.upload': '上传共享媒体',
  'media.delete': '删除媒体',
  'policy.publish': '发布协议',
  'moderation.supportOptions': '配置客服分类和举报原因',
  'moderation.resolved': '解决工单',
  'moderation.pending': '重新打开工单',
  'moderation.dismissed': '驳回工单',
  'moderation.delete': '删除工单',
  'fees.fee': '调整业务收费',
  'app.create': '创建应用',
  'app.select': '切换应用',
  'members.update': '成员授权',
  'settings.update': '发布配置',
  'navigation.update': '调整导航',
  'module.update': '发布规则',
  'module.options': '保存扩展规则',
}
function deny(): never {
  throw new FormError(403, '当前账号没有此操作权限')
}
function conflict(): never {
  throw new FormError(409, '应用或配置已更新，请重新打开页面')
}
function field(value: unknown, max: number) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max || /[\r\n]/.test(value))
    throw new FormError(422, '请检查字段长度与格式')
  return value.trim()
}

const loginMethods = ['phoneLogin', 'appleLogin']
const combinedMenus = [
  { key: 'fees', label: '业务收费', rule: '收费规则', items: feeItems.map((item) => item.key) },
  { key: 'loginMethods', label: '登录管理', rule: '登录方式', items: loginMethods },
]
const menuFor = (key: string) => combinedMenus.find((menu) => menu.items.includes(key))

async function context(db: Tx, session: Session) {
  const platform = session.admin.role === 'PLATFORM'
  const app =
    session.appId &&
    (await db.app.findFirst({
      where: { id: session.appId, active: true, ...scope(session) },
      include: { features: true, members: { where: { adminId: session.adminId } } },
    }))
  if (!app) return null
  const membership = app.members[0]
  const role = platform ? 'platform' : membership?.role
  if (!platform && !Object.hasOwn(roles, role)) deny()
  const manager = platform || role === 'owner'
  const enabled = app.features
    .filter((row) => row.enabled && Object.hasOwn(catalog, row.key))
    .map((row) => row.key)
  const visible = enabled.filter(
    (key) =>
      manager ||
      membership.modules === null ||
      (Array.isArray(membership.modules) && membership.modules.includes(key)),
  )
  const nav = navigation(app.navigation)
  // 合并后台导航，保留客户端功能标识和逐项授权。
  const adminNav = nav.filter((row) => !menuFor(row.key))
  const adminVisible = visible.filter((key) => !menuFor(key))
  for (const entry of combinedMenus) {
    const available = entry.items.filter((key) => visible.includes(key))
    if (available.length) adminVisible.push(entry.key)
    const rows = nav.filter((row) => (available.length ? available : entry.items).includes(row.key))
    const anchor = rows.find((row) => !row.hidden) ?? rows[0]
    if (!anchor) continue
    const label = anchor.label === features[anchor.key] ? entry.label : anchor.label
    adminNav.push({ ...anchor, key: entry.key, label })
  }
  // 站内通知沿用实时消息授权，只扩展后台侧栏，不写入客户端功能目录。
  const sidebar = [...adminNav]
  const realtime = adminNav.find(row => row.key === 'realtime')
  if (realtime && visible.includes('realtime')) {
    adminVisible.push('inbox')
    sidebar.push({ ...realtime, key: 'inbox', label: '站内通知', order: realtime.order - 0.1 })
  }
  adminNav.sort((a, b) => a.order - b.order)
  const menu = Object.groupBy(
    sidebar.sort((a, b) => a.order - b.order).filter((row) => !row.hidden && adminVisible.includes(row.key)),
    (row) => row.group,
  )
  return { app, role, manager, platform, enabled, visible, nav, menu, adminNav, adminVisible }
}

type Context = NonNullable<Awaited<ReturnType<typeof context>>>
function authorize(ctx: Context, page: string, key: string, write: boolean) {
  if (page === 'module' || page === 'manage') {
    if (page === 'manage' && !Object.hasOwn(sections, key) && !feeItems.some((row) => row.key === key)) deny()
    const allowed = page === 'manage' && ['fees', 'inbox'].includes(key) ? ctx.adminVisible : ctx.visible
    if (!allowed.includes(key)) throw new FormError(404, '功能未开启或不可访问')
    if (write && !ctx.manager && ctx.role !== 'operator') deny()
    return
  }
  if (page === 'members' && !ctx.platform) deny()
  if (page !== 'dashboard' && !ctx.manager) deny()
}

// 成员权限与客户端配置独立变更，避免授权操作刷新客户端版本。
function membershipVersion(member: { adminId: string; role: string; modules: Prisma.JsonValue }) {
  return digest(JSON.stringify([member.adminId, member.role, member.modules]))
}

async function memberChange(tx: Tx, ctx: Context, body: Body, actor: string) {
  const appId = ctx.app.id
  const admin = await tx.admin.findUniqueOrThrow({ where: { id: actor } })
  if (typeof body.confirmPassword !== 'string' || !(await matches(body.confirmPassword, admin.passwordHash)))
    throw new FormError(403, '请确认当前管理员密码')
  const email = field(body.email, 190).toLowerCase()
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new FormError(422, '邮箱格式错误')
  const role = field(body.role, 20)
  if (!Object.hasOwn(roles, role) && role !== 'remove') throw new FormError(422, '角色无效')
  let user = await tx.admin.findUnique({ where: { email } })
  if (!user) {
    if (
      role === 'remove' ||
      typeof body.password !== 'string' ||
      body.password.length < 12 ||
      body.password.length > 128
    )
      throw new FormError(422, '新成员需要设置 12 至 128 位初始密码')
    user = await tx.admin.create({ data: { email, passwordHash: await hashPassword(body.password) } })
  } else if (body.password) throw new FormError(422, '已有账号请留空初始密码')
  if (user.role === 'PLATFORM' || !user.active) deny()
  const adminId = user.id
  const where = { adminId_appId: { adminId, appId } }
  const before = await tx.membership.findUnique({ where })
  if ((before ? membershipVersion(before) : 'new') !== body.memberVersion)
    throw new FormError(409, '成员权限已变化，请刷新后再提交')
  if (role !== 'owner' && role !== 'remove' && body.scope !== 'all' && body.scope !== 'custom')
    throw new FormError(422, '请选择模块范围')
  const modules = selected(body.modules)
  const restricted = role !== 'owner' && role !== 'remove' && body.scope === 'custom'
  if (restricted && !modules.length) throw new FormError(422, '至少选择一个授权模块')
  if (role === 'remove') {
    if (!before) throw new FormError(404, '该应用没有此成员')
    await tx.membership.delete({ where })
    await tx.adminSession.updateMany({
      where: { appId, adminId },
      data: { appId: null, version: { increment: 1 } },
    })
  } else {
    const data = { role, modules: restricted ? modules : Prisma.DbNull }
    await tx.membership.upsert({ where, create: { appId, adminId, ...data }, update: data })
  }
  return {
    target: adminId,
    previous: before?.role ?? null,
    previousModules: before?.modules ?? null,
    role,
    modules: restricted ? modules : null,
  }
}

async function publish(tx: Tx, ctx: Context, page: string, key: string, body: Body, adminId: string) {
  const { app } = ctx
  const appId = app.id
  let enabled = ctx.enabled
  let nav = ctx.nav
  let name = app.name
  let locale = app.locale
  if (page === 'settings') {
    enabled = selected(body.features)
    checkDependencies(enabled, ctx.enabled)
    name = field(body.name, 80)
    locale = field(body.locale, 24)
    if (!Object.hasOwn(locales, locale)) throw new FormError(422, '默认语言无效')
  }
  if (page === 'navigation') {
    nav = navigation(null)
    if (body.reset !== 'yes') {
      // 分页编辑只更新提交的行，其余导航沿用当前版本。
      nav = ctx.nav.map((row) => {
        const menu = menuFor(row.key)
        const fieldKey = menu && Object.hasOwn(body, 'label_' + menu.key) ? menu.key : row.key
        if (!Object.hasOwn(body, 'label_' + fieldKey)) return row
        const order = field(body['order_' + fieldKey], 4)
        if (!/^\d{1,4}$/.test(order)) throw new FormError(422, '排序须为 0 至 9999 的整数')
        return {
          key: row.key,
          label: field(body['label_' + fieldKey], 24),
          group: field(body['group_' + fieldKey], 16),
          order: Number(order),
          hidden: body['hide_' + fieldKey] === 'yes',
        }
      })
    }
  }
  const rows = keys.map((k) => {
    const previous = app.features.find((f) => f.key === k)
    const config = previous?.config
    const fields = config && typeof config === 'object' && !Array.isArray(config) ? config : {}
    let value = ruleFor(k, config)
    if (page === 'module' && key === k) {
      value = field(body.value, 32)
      if (!Object.hasOwn(catalog[k].choices, value)) throw new FormError(422, '规则值无效')
    }
    // 导航和开关不应重写规则，也保留旧版别名及扩展字段。
    const next = page === 'module' && key === k ? { ...fields, value } : config ?? { value }
    return { key: k, enabled: enabled.includes(k), config: next }
  })
  if (enabled.includes('profile') && (page === 'settings' || key === 'media')) {
    const cfg = await signupConfig(tx, appId)
    const media = rows.find(row => row.key === 'media')
    checkSignupMedia(cfg.steps, !!media?.enabled, ruleFor('media', media?.config))
  }
  const revision = app.revision + 1
  const changed = await tx.app.updateMany({
    where: { id: appId, revision: app.revision },
    data: { name, locale, navigation: nav, revision },
  })
  if (!changed.count) conflict()
  for (const row of rows) {
    const old = app.features.find((f) => f.key === row.key)
    if (page === 'navigation' || (page === 'module' && key !== row.key)) continue
    if (old && old.enabled === row.enabled && JSON.stringify(old.config) === JSON.stringify(row.config))
      continue
    await tx.appFeature.upsert({
      where: { appId_key: { appId, key: row.key } },
      create: { appId, ...row },
      update: page === 'settings' ? { enabled: row.enabled } : { config: row.config },
    })
  }
  await tx.appConfigRevision.create({
    data: { appId, adminId, revision, snapshot: { name, locale, features: rows, navigation: nav } },
  })
  const previous = app.features.find((f) => f.key === key)
  return {
    revision,
    key,
    added: enabled.filter((k) => !ctx.enabled.includes(k)),
    removed: ctx.enabled.filter((k) => !enabled.includes(k)),
    rule: page === 'module' ? [ruleFor(key, previous?.config), String(body.value)] : null,
    renamed: name !== app.name ? [app.name, name] : null,
    language: locale !== app.locale ? [app.locale, locale] : null,
    menu:
      page === 'navigation'
        ? nav
            .filter((item) => {
              const old = ctx.nav.find((r) => r.key === item.key)!
              return (
                old.hidden !== item.hidden ||
                old.label !== item.label ||
                old.order !== item.order ||
                old.group !== item.group
              )
            })
            .map((r) => r.key)
        : [],
  }
}

function layout(req: FastifyRequest, ctx: Context | null, page: string) {
  return {
    ctx,
    sections,
    placePages: ctx?.manager ? placePages : { lists: placePages.lists, notes: placePages.notes },
    membershipVersion,
    mediaVersion,
    digest,
    session: req.session,
    csrf: digest('csrf:' + req.cookies.sid),
    features,
    catalog,
    locales,
    groups: Object.groupBy(keys, (key) => menuFor(key)?.label ?? catalog[key].group),
    loginMethods,
    combinedMenus,
    feeItems,
    roles,
    pages,
    page,
  }
}

const userFields = [
  'userId',
  'hostId',
  'senderId',
  'recipientId',
  'callerId',
  'calleeId',
  'pickerId',
  'ownerId',
  'authorId',
  'reporterId',
]

// 只批量读取当前页涉及的用户，避免逐行查询。
async function pageNames(db: PrismaClient, appId: string, rows: object[], fields = userFields) {
  const ids = new Set<string>()
  for (const row of rows)
    for (const field of fields) {
      const id = (row as Record<string, unknown>)[field]
      if (typeof id === 'string' && id) ids.add(id)
    }
  const users = ids.size
    ? await db.user.findMany({
        where: { appId, id: { in: [...ids] } },
        select: { id: true, displayName: true },
      })
    : []
  const names = new Map(users.map((u) => [u.id, u.displayName]))
  return (id: string) => (id ? names.get(id) || '用户已注销' : '—')
}

export function consoleRoutes(admin: FastifyInstance, db: PrismaClient) {
  admin.get<{ Querystring: Query }>('/admin/user-options', async (req) => {
    const ctx = await context(db, req.session)
    if (!ctx?.manager || ctx.app.id !== req.query.appId || !ctx.enabled.includes('profile')) deny()
    const grid = new Grid(req.query)
    const term = contains(grid.q)
    const { scope, parentId } = req.query
    const membership: Prisma.UserWhereInput = {}
    if (scope) {
      if (!parentId || typeof parentId !== 'string' || !ctx.visible.includes(scope)) deny()
      const appId = ctx.app.id
      if (scope === 'social' || (scope === 'direct' && req.query.resource === 'peers')) {
        Object.assign(membership, await candidateFilter(db, appId, parentId, req.query.resource || ''))
      } else if (scope === 'direct') {
        const members = await db.conversationMember.findMany({
          where: { appId, conversationId: parentId },
          take: 3,
        })
        if (members.length !== 2 || !(await friends(db, appId, members[0].userId, members[1].userId)))
          return []
        membership.conversationMemberByUserId = {
          some: { appId, conversationId: parentId, conversationIdRelation: { appId, deletedAt: null } },
        }
      } else if (scope === 'rooms' && ['members', 'reservations'].includes(req.query.resource ?? '')) {
        const room = await db.room.findFirst({
          where: { appId, id: parentId, status: 'active', deletedAt: null },
          select: { hostId: true },
        })
        if (!room) return []
        membership.id = { not: room.hostId }
        membership.userBlockByBlockerId = { none: { appId, blockedId: room.hostId } }
        membership.userBlockByBlockedId = { none: { appId, blockerId: room.hostId } }
        if (req.query.resource === 'members') {
          membership.roomMemberByUserId = {
            none: { appId, leftAt: null, OR: [{ roomId: parentId }, { activeUserKey: { not: null } }] },
          }
        } else {
          membership.roomReservationByUserId = { none: { appId, roomId: parentId, status: 'reserved' } }
        }
      } else if (scope === 'rooms')
        membership.roomMemberByUserId = {
          some: {
            appId,
            roomId: parentId,
            leftAt: null,
            roomIdRelation: { appId, status: 'active', deletedAt: null },
          },
        }
      else if (scope === 'groups' && req.query.resource === 'members') {
        const candidates = await groupCandidates(db, appId, parentId)
        if (candidates.ids.length >= 100) return []
        Object.assign(membership, candidates.where)
      } else if (scope === 'groups')
        membership.chatMemberships = { some: { groupId: parentId, group: { appId, status: 'active' } } }
      else deny()
    }
    return db.user.findMany({
      where: {
        ...membership,
        appId: ctx.app.id,
        status: 'active',
        deletedAt: null,
        OR: grid.q
          ? [
              { id: term },
              { displayName: term },
              { identities: { some: { provider: { in: ['email', 'phone'] }, subject: term } } },
            ]
          : undefined,
      },
      select: { id: true, displayName: true },
      orderBy: newest,
      skip: (Math.min(grid.page, 100000) - 1) * 20,
      take: 20,
    })
  })
  admin.get<{ Querystring: Query }>('/admin/apps', async (req, reply) => {
    const grid = new Grid(req.query)
    grid.placeholder = '应用名称、App ID 或功能'
    const status = grid.filter({ on: '正常', off: '已停用' })
    const term = contains(grid.q)
    const where: Prisma.AppWhereInput = {
      ...scope(req.session),
      active: status ? status === 'on' : undefined,
    }
    if (grid.q) {
      where.OR = [{ name: term }, { publicId: term }, { locale: { in: matchingKeys(locales, grid.q) } }]
      // 限定模块成员不能通过搜索命中未授权功能。
      for (const key of matchingKeys(features, grid.q)) {
        const match: Prisma.AppWhereInput = { features: { some: { enabled: true, key } } }
        if (req.session.admin.role !== 'PLATFORM') {
          match.members = {
            some: {
              adminId: req.session.adminId,
              OR: [
                { role: 'owner' },
                { modules: { equals: Prisma.AnyNull } },
                { modules: { array_contains: key } },
              ],
            },
          }
        }
        where.OR.push(match)
      }
    }
    const apps = await db.app.findMany({
      where,
      orderBy: newest,
      ...grid.range(await db.app.count({ where })),
      include: {
        features: { where: { enabled: true } },
        keys: { where: { revokedAt: null }, select: { prefix: true } },
        members: { where: { adminId: req.session.adminId } },
      },
    })
    for (const app of apps) {
      const membership = app.members[0]
      if (req.session.admin.role === 'PLATFORM' || membership?.role === 'owner') continue
      app.keys = []
      const list = membership?.modules
      if (list !== null)
        app.features = app.features.filter((row) => Array.isArray(list) && list.includes(row.key))
    }
    const ctx = await context(db, req.session)
    return reply.viewAsync('apps.ejs', { ...layout(req, ctx, 'apps'), apps, grid })
  })
  admin.get<{ Params: { id: string; appId: string } }>('/admin/files/:appId/:id', async (req, reply) => {
    const ctx = await context(db, req.session)
    if (!ctx || req.params.appId !== ctx.app.id || ctx.role === 'viewer') deny()
    authorize(ctx, 'manage', 'media', false)
    return readMedia(db, ctx.app.id, req.params.id, null, req.headers.range, reply)
  })
  for (const page of ['dashboard', 'settings', 'navigation', 'members', 'audit', 'module', 'manage']) {
    const path =
      page === 'manage' ? '/admin/manage/:key' : page === 'module' ? '/admin/modules/:key' : '/admin/' + page
    admin.get<{
      Params: { key?: string }
      Querystring: Query
    }>(path, async (req, reply) => {
      const ctx = await context(db, req.session)
      if (!ctx) return reply.redirect('/admin/apps', 303)
      let key = req.params.key ?? ''
      if (page === 'module' && key === 'loginMethods') {
        const first = loginMethods.find((item) => ctx.visible.includes(item))
        if (!first) throw new FormError(404, '登录方式未开启或不可访问')
        key = first
      }
      authorize(ctx, page, key, false)
      const appId = ctx.app.id
      const grid = new Grid(req.query)
      const term = contains(grid.q)
      if (page === 'manage') {
        if (key === 'calls') {
          const panel = await callsPanel(db, appId, grid, ctx.manager)
          return reply.viewAsync('calls.ejs', {
            ...layout(req, ctx, page), key, grid, panel, saved: req.query.saved === '1',
          })
        }
        if (key === 'inbox' || key === 'realtime') {
          const common = { ...layout(req, ctx, page), key, grid, saved: req.query.saved === '1' }
          if (key === 'inbox') {
            const panel = await inboxPanel(db, appId, grid, ctx.manager, ctx.enabled)
            return reply.viewAsync('inbox.ejs', { ...common, panel })
          }
          let online: OnlineRow[] = []
          let backlog = 0
          admin.server.emit('realtimeStats', appId, (rows: OnlineRow[], queued: number) => {
            online = rows
            backlog = queued
          })
          grid.placeholder = '在线用户 ID'
          const rows = grid.slice(online.filter(row => row.userId.includes(grid.q)))
          const panel = { rows, backlog, count: online.length, userName: await pageNames(db, appId, rows) }
          return reply.viewAsync('inbox.ejs', { ...common, panel })
        }
        const legacy = feeItems.find((item) => item.key === key)
        if (legacy) return reply.redirect('/admin/manage/fees?resource=records&facet=' + legacy.type, 303)
        if (key === 'fees') {
          const panel = await feePanel(db, appId, grid, ctx.visible, ctx.app.features)
          return reply.viewAsync('fees.ejs', {
            ...layout(req, ctx, page),
            key,
            grid,
            panel,
            saved: req.query.saved === '1',
          })
        }
        const locale = Object.hasOwn(locales, req.query.locale ?? '')
          ? String(req.query.locale)
          : ctx.app.locale
        if (key === 'social') {
          const mode = ruleFor(key, ctx.app.features.find((r) => r.key === key)?.config)
          const panel = await relationPanel(db, appId, grid)
          return reply.viewAsync('social.ejs', {
            ...layout(req, ctx, page),
            key,
            grid,
            mode,
            panel,
            saved: req.query.saved === '1',
          })
        }
        if (grid.resource) {
          if (key === 'places' && !ctx.manager && ['lists', 'notes'].includes(grid.resource)) {
            const rows = await readPlaceRows(db, appId, grid)
            return reply.viewAsync('place-read.ejs', { ...layout(req, ctx, page), key, grid, rows })
          }
          if (!ctx.manager) deny()
          if (key === 'places' && Object.hasOwn(placePages, grid.resource)) {
            const panel = await placePanel(db, appId, grid)
            return reply.viewAsync('places.ejs', {
              allowedRatings: (await readOptions(db, appId)).ratings,
              ...layout(req, ctx, page),
              key,
              grid,
              panel,
              saved: req.query.saved === '1',
            })
          }
          const detail = await relatedData(db, appId, key, grid)
          return reply.viewAsync('related.ejs', {
            ...layout(req, ctx, page),
            key,
            grid,
            related,
            detail,
            userName: await pageNames(db, appId, detail.rows, ['target']),
            saved: req.query.saved === '1',
          })
        }
        const data = await managementData(db, appId, key, grid, locale, ctx.role === 'viewer', ctx.manager)
        return reply.viewAsync('manage.ejs', {
          ...layout(req, ctx, page),
          ...data,
          userName: await pageNames(db, appId, [
            ...data.rows,
            ...('devices' in data && Array.isArray(data.devices) ? data.devices : []),
            ...('inventory' in data && Array.isArray(data.inventory) ? data.inventory : []),
          ]),
          userFields,
          statusNames,
          related,
          removable,
          key,
          grid,
          saved: req.query.saved === '1',
        })
      }
      let items = ctx.nav
      if (page === 'dashboard' || page === 'navigation') {
        const overview = page === 'dashboard'
        grid.placeholder = '功能名称、标识或分组'
        const status = grid.filter(overview ? { on: '显示', off: '隐藏' } : { on: '已开启', off: '未开启' })
        items = grid.slice(
          ctx.adminNav.filter((row) => {
            if (overview && !ctx.adminVisible.includes(row.key)) return false
            const enabled = overview ? !row.hidden : ctx.adminVisible.includes(row.key)
            if (status && enabled !== (status === 'on')) return false
            const combined = combinedMenus.find((item) => item.key === row.key)
            const fields = [row.key, row.label, row.group, row.order, combined?.rule ?? catalog[row.key].rule]
            if (combined)
              fields.push(
                ...combined.items
                  .filter((k) => !overview || ctx.visible.includes(k))
                  .flatMap((k) => [k, features[k]]),
              )
            if (!overview) fields.push(combined?.label ?? features[row.key])
            return fields.join(' ').toLowerCase().includes(grid.q.toLowerCase())
          }),
        )
      }
      const memberWhere: Prisma.MembershipWhereInput = { appId, admin: { role: 'MEMBER' } }
      if (page === 'members') {
        grid.placeholder = '成员邮箱、角色或授权模块'
        memberWhere.role = grid.filter(roles, '角色')
        if (grid.q) {
          memberWhere.OR = [{ admin: { email: term } }, { role: { in: matchingKeys(roles, grid.q) } }]
          for (const key of matchingKeys(features, grid.q))
            memberWhere.OR.push({ modules: { array_contains: key } })
          if ('全部模块'.includes(grid.q)) memberWhere.OR.push({ modules: { equals: Prisma.AnyNull } })
        }
      }
      const members =
        page === 'members'
          ? await db.membership.findMany({
              where: memberWhere,
              orderBy: { adminId: 'asc' },
              ...grid.range(await db.membership.count({ where: memberWhere })),
              include: { admin: { select: { email: true } } },
            })
          : []
      const auditWhere: Prisma.AuditLogWhereInput = { appId }
      if (page === 'audit') {
        grid.placeholder = '操作、管理员或请求编号'
        if (grid.q) {
          const admins = await db.admin.findMany({ where: { email: term }, select: { id: true } })
          auditWhere.OR = [
            { action: term },
            { action: { in: matchingKeys(actions, grid.q) } },
            { requestId: term },
            { adminId: { in: admins.map((a) => a.id) } },
          ]
        }
      }
      const logs =
        page === 'audit'
          ? await db.auditLog.findMany({
              where: auditWhere,
              orderBy: newest,
              ...grid.range(await db.auditLog.count({ where: auditWhere })),
            })
          : []
      const actors = logs.length
        ? await db.admin.findMany({
            where: { id: { in: logs.map((l) => l.adminId) } },
            select: { id: true, email: true },
          })
        : []
      const value = key ? ruleFor(key, ctx.app.features.find((row) => row.key === key)?.config) : ''
      return reply.viewAsync('console.ejs', {
        ...layout(req, ctx, page),
        optionForm: page === 'module' && ctx.manager ? await optionForm(db, ctx.app.id, key) : null,
        key,
        value,
        members,
        logs,
        actors,
        grid,
        items,
        actions,
        saved: req.query.saved === '1',
      })
    })
    if (page === 'dashboard' || page === 'audit') continue
    admin.post<{ Params: { key?: string }; Body: Body; Querystring: Query }>(
      path,
      {
        bodyLimit: page === 'manage' ? 5000000 : 16384,
        // 商品规格表含 20 行、每行 3 个字段。客户端上传仍沿用原限制。
        config: page === 'manage' ? { multipartOptions: { limits: { fields: 96 } } } : {},
      },
      async (req, reply) => {
        const { session, body } = req
        const key = req.params.key ?? ''
        const adminId = session.adminId
        const notification = await db.$transaction(
          async (tx) => {
            if (!session.appId || body.appId !== session.appId) conflict()
            const appId = session.appId
            // 同应用的授权和发布串行处理，避免撤权与旧请求同时生效。
            await tx.$queryRaw`SELECT id FROM App WHERE id=${appId} FOR UPDATE`
            const active = await tx.adminSession.findFirst({
              where: {
                hash: session.hash,
                appId,
                version: session.version,
                revokedAt: null,
                expiresAt: { gt: new Date() },
                admin: { active: true, role: session.admin.role },
              },
            })
            if (!active) conflict()
            const ctx = await context(tx, session)
            if (!ctx) deny()
            authorize(ctx, page, key, true)
            if (
              body.action === 'addRelated' &&
              req.query.parentId &&
              (body.parentId !== req.query.parentId || body.resource !== req.query.resource)
            )
              conflict()
            if (body.revision !== String(ctx.app.revision)) conflict()
            if (page === 'module' && body.action === 'options') {
              if (!ctx.manager) deny()
              const detail = await saveOptions(tx, appId, key, body)
              await tx.auditLog.create({ data: { appId, adminId, action: 'module.options', detail, requestId: req.id } })
              return
            }
            if (page === 'manage') {
              if (key === 'inbox') {
                if (!ctx.manager) deny()
                if (body.action === 'rule') {
                  const detail = await saveInboxRule(tx, appId, body)
                  await tx.auditLog.create({ data: { appId, adminId, action: 'inbox.rule', detail, requestId: req.id } })
                  return
                }
                if (body.action !== 'send') deny()
                const batch = await sendInbox(tx, appId, ctx.enabled, body)
                await tx.auditLog.create({
                  data: { id: batch.batchId, appId, adminId, action: 'inbox.send', requestId: req.id,
                    detail: { scope: batch.scope, count: batch.receivers.length, batchId: batch.batchId } },
                })
                return batch
              }
              const legacy = feeItems.find((row) => row.key === key)
              if (legacy && body.action !== 'fee') deny()
              if (key === 'fees') {
                if (!ctx.manager || body.action !== 'fee') deny()
                const item = feeItems.find((row) => row.type === body.businessType)
                if (!item || !ctx.visible.includes(item.key)) deny()
                const existing = await tx.businessFee.findUnique({
                  where: { appId_businessType: { appId, businessType: item.type } },
                })
                if ((existing?.updatedAt.toISOString() ?? 'new') !== body.updatedAt) conflict()
                const previous = ruleFor(
                  item.key,
                  ctx.app.features.find((row) => row.key === item.key)?.config,
                )
                if (body.mode !== previous)
                  await publish(tx, ctx, 'module', item.key, { value: body.mode }, adminId)
              }
              const rule = ruleFor('media', ctx.app.features.find((row) => row.key === 'media')?.config)
              const detail = await manage(
                tx,
                appId,
                adminId,
                ctx.manager,
                legacy ? 'fees' : key,
                legacy ? { ...body, businessType: legacy.type } : body,
                rule,
                ctx.enabled,
              )
              await tx.auditLog.create({
                data: { appId, adminId, action: key + '.' + detail.action, detail, requestId: req.id },
              })
              if (key === 'realtime' && detail.action === 'addRecord' && 'id' in detail) {
                return { appId, userId: String(body.userId).trim(), id: String(detail.id) }
              }
              return
            }
            const detail =
              page === 'members'
                ? await memberChange(tx, ctx, body, adminId)
                : await publish(tx, ctx, page, key, body, adminId)
            await tx.auditLog.create({
              data: { appId, adminId, action: page + '.update', detail, requestId: req.id },
            })
          },
          {
            timeout: req.headers['content-type']?.startsWith('multipart/form-data')
              ? 150000
              : body.action === 'delete' || (key === 'inbox' && body.action === 'send')
                ? 60000
                : 5000,
            isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
          },
        )
        if (notification && 'receivers' in notification) {
          publishChange({
            appId: notification.appId, channel: 'notifications', type: 'notification.created',
            users: notification.receivers, data: { batchId: notification.batchId },
          })
          return reply.redirect('/admin/manage/inbox?saved=1', 303)
        }
        if (notification) {
          publishChange({
            appId: notification.appId,
            channel: 'notifications',
            type: 'notification.created',
            users: [notification.userId],
            data: { notificationId: notification.id },
          })
        }
        if (page === 'settings' && session.appId) await loadPushRules(session.appId)
        if (page === 'manage') {
          if (key === 'realtime') return reply.redirect('/admin/manage/inbox' + savedQuery(req.query), 303)
          if (key === 'push' && session.appId) await loadPushRules(session.appId)
          const locale = key === 'policy' ? '&locale=' + encodeURIComponent(String(body.locale)) : ''
          return reply.redirect('/admin/manage/' + key + savedQuery(req.query) + locale, 303)
        }
        return reply.redirect(
          (page === 'module' ? '/admin/modules/' + key : path) + savedQuery(req.query),
          303,
        )
      },
    )
  }
}
