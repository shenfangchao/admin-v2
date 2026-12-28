import { grantDetectiveReward } from '../src/business/services/detective-rewards.js'
import { oceanReward } from '../src/business/services/ocean-rewards.js'
import { generateKeyPairSync } from 'node:crypto'
import { SignedDataVerifier, Type } from '@apple/app-store-server-library'
import { subscribe, type Change } from '../src/business/services/realtime-events.js'
import { notificationViews } from '../src/business/services/notification-view.js'
import { businessSections } from '../src/business/management.js'
import { drainPush } from '../src/business/services/push-worker.js'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { WebSocket } from 'ws'
import { once } from 'node:events'
import { settings } from '../src/config.js'
import { buildApp } from '../src/app.js'
import { token, digest, hashPassword } from '../src/auth.js'
import { catalog } from '../src/catalog.js'
import { periodStart } from '../src/business/services/business-fees.js'

test('自然日和自然月按北京时间重置', () => {
  const now = new Date('2026-12-31T16:00:00Z')
  for (const period of ['daily', 'monthly']) assert.deepEqual(periodStart(period, now), now)
  assert.equal(periodStart('lifetime', now), undefined)
})

test('多用户、实时、交易和各模块集成测试', async (t) => {
  process.env.PUSH_TRANSPORT = 'mock'
  process.env.PUSH_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64')
  const cfg = settings()
  assert.equal(cfg.dbName, 'admin_v2_test')
  const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
  const app = await buildApp(cfg, db)
  const base = await app.listen({ host: '127.0.0.1', port: 0 })
  t.after(() => app.close())
  const key = token(),
    publicId = token().slice(0, 16),
    password = token()
  const rules: Record<string, string> = {
    policy: 'on',
    moderation: 'on',
    wallet: 'on',
    shop: 'on',
    places: 'all',
    feeds: 'on',
    activities: 'on',
    rooms: 'user',
    records: 'on',
    content: 'on',
    realtime: 'on',
    profile: 'all',
    direct: 'all',
    calls: 'all',
  }
  const { id: appId } = await db.app.create({
    data: {
      publicId,
      name: '业务验收',
      locale: 'zh-CN',
      keys: { create: { keyHash: digest(key), prefix: key.slice(0, 6) } },
      features: {
        create: Object.keys(catalog).map((key) => ({
          key,
          enabled: true,
          config: { value: rules[key] || Object.keys(catalog[key].choices)[0] },
        })),
      },
    },
  })
  const headers = { 'x-app-key': key, 'x-app-id': publicId }
  // 每个测试账号使用独立客户端地址，避免把多端流量算在同一台设备上。
  const clients = new Map<string, string>()
  async function api(access: string, path: string, payload?: object, status?: number, method?: string) {
    if (!clients.has(access)) clients.set(access, '192.0.2.' + (clients.size + 1))
    const res = await app.inject({
      remoteAddress: clients.get(access),
      method: method || (payload ? 'POST' : 'GET'),
      url: '/api/v2/' + path,
      payload,
      headers: { ...headers, ...(access ? { authorization: 'Bearer ' + access } : {}) },
    })
    assert.ok(
      status ? res.statusCode === status : res.statusCode < 300,
      path + ' ' + res.statusCode + ' ' + res.body.slice(0, 210),
    )
    return res.json().data
  }
  async function register(name: string) {
    const auth = await api('', 'auth/register', { email: name + '@example.com', displayName: name, password })
    await api(auth.accessToken, 'onboarding/complete', { revision: 0, displayName: name, interestIds: [] })
    return { id: auth.user.id, access: auth.accessToken }
  }
  const a = await register('Andy'),
    b = await register('Bella'),
    c = await register('Chris')
  const send = (path: string, body?: object, status?: number) => api(a.access, path, body, status)
  const document = { appId, locale: 'en', userAgreement: 'Terms', privacyPolicy: 'Privacy' }
  await db.legalDocument.create({ data: { ...document, revision: 1 } })
  assert.equal((await send('legal-documents?locale=en')).needsAcceptance, true)
  await send('legal-documents/accept', { locale: 'en', revision: 1 })
  assert.equal((await send('legal-documents?locale=en')).needsAcceptance, false)
  await db.legalDocument.create({ data: { ...document, revision: 2 } })
  assert.equal((await send('legal-documents?locale=en')).needsAcceptance, true)
  await send('legal-documents/accept', { locale: 'en', revision: 1 }, 409)
  await api('', 'feedback', { content: 'Privacy question' }, 201)
  const place = await db.discoverItem.create({
    data: { appId, title: '公园', section: 'Shanghai', kind: 'geo_place', latitude: 31, longitude: 121, tags: [], attributes: {} },
  })
  assert.equal((await send('places')).list[0].placeId, place.id)
  const note = await send('notes', { placeId: place.id, status: 'Visited', text: '今天去了公园' })
  assert.equal((await send('notes?city=Shanghai')).list[0].noteId, note.noteId)
  assert.equal((await send('notes?city=London')).list.length, 0)
  const list = { title: '周末', placeIds: [place.id], visibility: 'private', requestId: token() }
  const initialList = await send('lists', list)
  for (const peer of [b, c]) {
    const request = await send('users/' + peer.id + '/requests', {})
    await api(peer.access, 'users/me/requests/' + request.id + '/accept', {})
  }
  const friendResults = (await send('notifications')).filter((item: any) => item.type === 'connection_request_result')
  assert.equal(friendResults.length, 2)
  assert.deepEqual(friendResults.map((item: any) => item.actor.displayName).sort(), ['Bella', 'Chris'])
  for (const item of friendResults) {
    assert.equal(item.body, 'accepted')
    assert.equal(item.targetType, 'connection_request')
    assert.equal(item.display.body, item.actor.displayName + ' accepted your friend request.')
    assert.deepEqual(item.destination, { type: 'user', id: item.actor.id })
  }
  const first = friendResults[0]
  const readPath = 'notifications/' + first.id + '/read'
  const lookup = () => db.notification.findUniqueOrThrow({ where: { id: first.id } })
  await api(b.access, readPath, {})
  assert.equal((await lookup()).readAt, null)
  await send(readPath, {})
  const read = await lookup()
  assert.ok(read.readAt)
  await send(readPath, {})
  assert.deepEqual((await lookup()).readAt, read.readAt)
  const [privateView] = await notificationViews(appId, a.id, 'self', [read])
  assert.equal(privateView.actor, null)
  assert.equal(privateView.destination, null)
  await send('notifications/read-all', {})
  assert.equal(await db.notification.count({ where: { appId, userId: a.id, readAt: null } }), 0)

  const notePath = 'notes/' + note.noteId
  await api(b.access, notePath + '/like', { liked: true })
  const countLikes = () => db.notification.count({ where: { appId, type: 'note_like' } })
  assert.equal(await countLikes(), 0)
  await db.appSetting.create({
    data: { appId, key: 'inbox_events', value: ['note_like', 'note_comment', 'list_accepted', 'list_declined'] },
  })
  for (const peer of [a, c, c]) await api(peer.access, notePath + '/like', { liked: true })
  assert.equal(await countLikes(), 1)
  const comment = await api(b.access, notePath + '/comments', { text: '很棒' })
  const notice = (await send('notifications')).find((item: any) => item.type === 'note_comment')
  assert.equal(notice.actor.id, b.id)
  assert.equal(notice.data.commentId, comment.commentId)
  assert.deepEqual(notice.destination, { type: 'note', id: note.noteId })
  const listPath = 'lists/' + initialList.listId
  await api(c.access, listPath, undefined, 404)
  await send(listPath, { invite: [b.id] })
  await send(listPath, { removeMemberId: b.id })
  await api(b.access, listPath + '/invitation', { accepted: true }, 404)
  await send(listPath, { invite: [b.id, c.id] })
  await api(b.access, listPath + '/invitation', { accepted: false })
  await api(c.access, listPath + '/invitation', { accepted: true })
  for (const type of ['list_accepted', 'list_declined']) {
    assert.equal(await db.notification.count({ where: { appId, userId: a.id, type, targetId: initialList.listId } }), 1)
  }
  const ticket = await api(b.access, 'realtime/ticket', { deviceId: 'test' })
  const ws = new WebSocket(base.replace('http', 'ws') + ticket.path, 'rt.' + ticket.ticket)
  t.after(() => ws.terminate())
  await once(ws, 'open')
  const conversation = await send('conversations', { userId: b.id })
  const path = 'conversations/' + conversation.id + '/messages'
  const message = { body: '你好', externalId: token() }
  await Promise.all([send(path, message), send(path, message)])
  ws.close()
  await once(ws, 'close')
  const summary = 'conversations?source=direct&includeState=true&conversationId=' + conversation.id
  const matching = await api(b.access, summary)
  assert.equal(matching.length, 1)
  assert.equal(matching[0].id, conversation.id)
  assert.equal(matching[0].unreadCount, 1)
  assert.deepEqual(await api(c.access, summary), [])
  assert.deepEqual(await api(b.access, summary.replace(conversation.id, token().slice(0, 32))), [])
  assert.equal((await api(b.access, path)).length, 1)
  const group = await send('groups', { name: '出行', memberIds: [b.id, c.id], requestId: token() })
  const chat = 'groups/' + (group.id || group.groupId) + '/messages'
  const text = { text: '周日见', externalId: token() }
  await send(chat, text)
  await send(chat, text)
  await t.test('停用群聊时角标排除该模块，恢复后保留旧消息', async () => {
    const where = { appId_key: { appId, key: 'groups' } }
    const before = (await api(b.access, 'realtime/unread')).groups
    assert.ok(before > 0)
    await db.appFeature.update({ where, data: { enabled: false } })
    try {
      assert.equal((await api(b.access, 'push/unread-count')).groups, 0)
      await api(b.access, chat, undefined, 403)
    } finally {
      await db.appFeature.update({ where, data: { enabled: true } })
    }
    assert.equal((await api(b.access, 'push/unread-count')).groups, before)
  })
  assert.equal((await api(b.access, chat)).list.length, 1)
  assert.ok((await api(b.access, 'notifications')).length)
  await db.appSetting.create({
    data: { appId, key: 'apple_iap', value: { enabled: true, bundleId: 'test.local', allowSandbox: true } },
  })
  const productId = 'coins100'
  await db.storeProduct.create({
    data: {
      appId,
      productId,
      name: '100 金币',
      price: 1,
      priceCurrency: 'USD',
      grantAmount: 100,
      grantCurrency: 'COIN',
      attributes: {},
    },
  })
  const order = { transactionId: '100001', productId, receiptData: 'YWJj' }
  let unavailable = true
  t.mock.method(globalThis, 'fetch', async (input: string) => {
    assert.match(String(input), /^https:\/\/(sandbox|buy).itunes.apple.com/)
    if (unavailable) throw Error('timeout')
    if (input.includes('buy.')) return Response.json({ status: 21007 })
    return Response.json({
      status: 0,
      environment: 'Sandbox',
      receipt: {
        bundle_id: 'test.local',
        in_app: [
          {
            transaction_id: order.transactionId,
            product_id: productId,
            quantity: '1',
            app_account_token: a.id,
          },
        ],
      },
    })
  })
  const purchase = 'wallet/apple/purchases'
  const fakeSignedOrder = { transactionId: order.transactionId, productId, signedTransaction: 'eyJhbGciOiJFUzI1NiJ9.e30.ZmFrZQ' }
  await send(purchase, fakeSignedOrder, 400)
  assert.equal(await db.walletTransaction.count({ where: { appId, userId: a.id } }), 0)
  await send(purchase, order, 503)
  unavailable = false
  await Promise.all([send(purchase, order), send(purchase, order)])
  await api(b.access, purchase, order, 403)
  const ledger = { appId, userId: a.id }
  assert.equal(await db.walletTransaction.count({ where: ledger }), 1)
  await db.businessFee.create({
    data: {
      appId,
      businessType: 'create_place_list',
      enabled: true,
      price: 80,
      period: 'daily',
      name: '清单',
      description: '',
    },
  })
  const buy = () => send('lists', { ...list, expectedPrice: 80, requestId: token() })
  const results = await Promise.allSettled([buy(), buy()])
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1, JSON.stringify(results))
  assert.equal((await db.wallet.findFirstOrThrow({ where: ledger })).balance.toNumber(), 20)
  await send('wallet/rewards/daily-check-in', {})
  await buy()
  await send('records', { recordType: 'journal', title: '记录', payload: {} })
  for (const route of [
    'records',
    'budgets',
    'expenses',
    'leaderboards',
    'wallet/transactions',
    'shop/products',
    'rooms',
    'contents',
    'discover',
    'activities',
    'push/preferences',
    'realtime/unread',
    'users/me/friends',
  ])
    await send(route)
  const sid = token()
  const admin = await db.admin.create({
    data: { email: token() + '@example.test', role: 'PLATFORM', passwordHash: await hashPassword(password) },
  })
  await db.adminSession.create({
    data: { adminId: admin.id, hash: digest(sid), appId, expiresAt: new Date(Date.now() + 600000) },
  })
  const adminHeaders = { cookie: 'sid=' + sid, origin: cfg.origin }
  async function post(module: string, body: Record<string, string>, expected = 303) {
    const res = await app.inject({
      method: 'POST',
      url: (body.action === 'options' ? '/admin/modules/' : '/admin/manage/') + module,
      headers: { ...adminHeaders, 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({
        csrf: digest('csrf:' + sid),
        appId,
        revision: '1',
        version: '1',
        ...body,
      }).toString(),
    })
    assert.equal(res.statusCode, expected, module + ' ' + body.action + ' ' + res.body.slice(-260))
  }
  for (const module of ['games', 'profile', 'rooms', 'places']) {
    const html = await app.inject({ url: '/admin/modules/' + module, headers: adminHeaders })
    assert.equal(html.statusCode, 200)
    assert.match(html.body, /保存扩展规则/)
  }
  const ratings = { action: 'options', optionVersion: 'new', Liked: 'on' }
  await post('places', ratings)
  await post('places', ratings, 409)
  await send('notes/' + note.noteId + '/rating', { rating: 'Favorite' }, 400)
  await send('notes/' + note.noteId + '/rating', { rating: 'Liked' })
  await db.appSetting.delete({ where: { appId_key: { appId, key: 'place_options' } } })
  const roomForm = { action: 'roomRuntime', runtimeVersion: 'new' }
  await post('rooms', roomForm)
  await post('rooms', roomForm, 409)
  const settingsPage = await app.inject({ url: '/admin/manage/rooms', headers: adminHeaders })
  assert.match(settingsPage.body, /name="rtcEnabled"/)
  const runtimeVersion = settingsPage.body.match(/name="runtimeVersion" value="([^"]+)"/)?.[1]
  assert.ok(runtimeVersion)
  await post('rooms', { ...roomForm, runtimeVersion })
  assert.match((await app.inject({ url: '/admin/manage/rooms', headers: adminHeaders })).body, /name="rtcEnabled"/)
  const changes: Change[] = []
  const unsubscribe = subscribe(event => {
    if (event.appId === appId && event.type === 'notification.created') changes.push(event)
  })
  try {
    await post('realtime', { action: 'addRecord', userId: b.id, title: '系统消息', text: '测试内容' })
  } finally {
    unsubscribe()
  }
  assert.equal(changes.length, 1)
  assert.deepEqual(changes[0].users, [b.id])
  const system = await db.notification.findFirstOrThrow({ where: { appId, type: 'system', userId: b.id } })
  assert.equal(changes[0].data.notificationId, system.id)

  async function inbox(query = '') {
    const page = await app.inject({ url: '/admin/manage/inbox' + query, headers: adminHeaders })
    assert.equal(page.statusCode, 200, page.body.slice(-200))
    return page.body
  }
  assert.match(await inbox(), /查看详情/)
  assert.match(await inbox('?resource=templates'), /好友申请通过/)
  assert.match(await inbox('?resource=stats'), /阅读率/)
  const compose = await inbox('?resource=send')
  const batchId = compose.match(/name="batchId" value="([^"]+)"/)?.[1]
  assert.ok(batchId)
  const batch = {
    action: 'send', batchId, scope: 'selected', recipients: [a.id, b.id, a.id].join(','),
    title: '批量通知', text: '测试正文', targetType: 'user', targetId: c.id,
  }
  const sent = () => db.notification.count({ where: { appId, title: batch.title } })
  await post('inbox', { ...batch, targetId: crypto.randomUUID() }, 422)
  await post('inbox', { ...batch, recipients: b.id + ',' + crypto.randomUUID() }, 422)
  assert.equal(await sent(), 0)
  await post('inbox', batch)
  await post('inbox', batch, 409)
  assert.equal(await sent(), 2)
  const delivered = (await send('notifications')).find((item: any) => item.title === batch.title)
  assert.equal(delivered.actor, null)
  assert.deepEqual(delivered.destination, { type: 'user', id: c.id })
  await send('notifications/' + delivered.id + '/read', {})
  assert.match(await inbox('?status=read&q=' + delivered.id), /共 1 条通知/)
  const all = { ...batch, scope: 'all', recipients: '', batchId: crypto.randomUUID(), count: '3' }
  await post('inbox', all, 422)
  await post('inbox', { ...all, confirmAll: 'yes', count: '2' }, 409)
  await post('inbox', { ...all, confirmAll: 'yes' })
  assert.equal(await sent(), 5)
  assert.match(await inbox('?resource=stats&facet=' + batchId), /50.0%/)
  assert.match(await inbox('?resource=stats&facet=' + all.batchId), /0.0%/)
  const batchPath = 'notifications/batch'
  const own = await db.notification.findFirstOrThrow({ where: { appId, userId: a.id, title: batch.title, readAt: null } })
  await send(batchPath, { action: 'delete', ids: [] }, 400)
  await send(batchPath, { action: 'other', ids: [own.id] }, 400)
  const unreadBefore = (await send('push/unread-count')).notifications
  assert.equal((await send(batchPath, { action: 'delete', ids: [own.id, own.id, system.id] })).changed, 1)
  assert.equal((await send('push/unread-count')).notifications, unreadBefore - 1)
  assert.ok(!(await send('notifications')).some((row: any) => row.id === own.id))
  assert.equal((await send(batchPath, { action: 'delete', ids: [own.id] })).changed, 0)
  assert.equal((await send(batchPath, { action: 'read', ids: [own.id, system.id] })).changed, 0)
  assert.equal(await sent(), 5)
  assert.equal((await api(b.access, batchPath, { action: 'read', ids: [system.id, system.id] })).changed, 1)
  assert.equal((await api(b.access, batchPath, { action: 'read', ids: [system.id] })).changed, 0)
  const rule = { action: 'rule', ruleVersion: 'new', type: 'connection_accepted', enabled: 'on',
    title: '申请通过', text: '{{actorName}} 已同意' }
  await post('inbox', { ...rule, text: '{{unknown}}' }, 422)
  await post('inbox', rule)
  await post('inbox', rule, 409)
  const rendered = (await send('notifications')).find((item: any) => item.id === first.id)
  assert.equal(rendered.display.body, first.actor.displayName + ' 已同意')
  assert.equal(rendered.body, 'accepted')
  const ruleVersion = (await inbox('?resource=templates')).match(/name="ruleVersion" value="([^"]+)"/)?.[1]
  assert.ok(ruleVersion)
  await post('inbox', { action: 'rule', type: 'note_comment', ruleVersion })
  await api(b.access, notePath + '/comments', { text: '关闭通知后仍可评论' })
  assert.equal(await db.notification.count({ where: { appId, type: 'note_comment' } }), 1)

  await post('wallet', {
    action: 'product',
    code: 'coins100',
    name: '100 金币',
    price: '1',
    grant: '100',
    enabled: 'on',
  })
  await post('wallet', { action: 'payment', bundleId: 'test.local', enabled: 'on', sandbox: 'on' })
  await post('games', { action: 'board', code: 'runner', name: '跑步', source: 'score' })
  await post('shop', {
    action: 'goods',
    code: 'frame',
    name: '头像框',
    type: 'avatar_frame',
    price: '5',
    imageUrl: '/sample.png',
  })
  await post('places', {
    action: 'place',
    name: '花园',
    lat: '31',
    lng: '120',
    category: '公园',
    city: '上海',
    address: '测试路',
  })
  await post('records', {
    action: 'schema',
    code: 'journal',
    schemaVersion: '1',
    schema: JSON.stringify({ type: 'object', required: ['day'] }),
  })
  process.env.PUSH_TRANSPORT = 'apns'
  const keyPair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const pem = keyPair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const setup = { action: 'push', sandbox: 'on', bundleId: 'test.local', teamId: 'AB12345678', keyId: 'CD12345678' }
  try {
    await post('push', { ...setup, enabled: 'on' }, 422)
    await post('push', { ...setup, privateKey: pem })
    const saved = await db.pushConfig.findUniqueOrThrow({ where: { appId } })
    assert.ok(saved.secret && !saved.secret.includes('PRIVATE KEY'))
    await post('push', { ...setup, enabled: 'on', keyId: 'ZY12345678' }, 422)
    await post('push', { ...setup, enabled: 'on' })
    const options = await api(b.access, 'push/preferences?includeDelivery=true')
    assert.equal(options.delivery.provider, 'apns')
    assert.equal(options.delivery.sandbox, true)
    assert.equal(options.delivery.production, false)
    assert.deepEqual(Object.keys(options.delivery).sort(), ['bundleId', 'events', 'production', 'provider', 'sandbox'])
    const page = await app.inject({ url: '/admin/manage/push', headers: adminHeaders })
    assert.equal(page.statusCode, 200)
    assert.match(page.body, /data-key-file/)
    assert.ok(!page.body.includes(saved.secret) && !page.body.includes(pem))
    assert.equal((await db.pushConfig.findUniqueOrThrow({ where: { appId } })).secret, saved.secret)
  } finally {
    process.env.PUSH_TRANSPORT = 'mock'
  }
  assert.equal((await api(b.access, 'push/preferences?includeDelivery=true')).delivery, null)
  assert.equal((await api(b.access, 'push/preferences')).delivery, undefined)
  await post('push', { action: 'push', sandbox: 'on', enabled: 'on', bundleId: 'test.local' })
  await api(b.access, 'push/devices/register', {
    deviceToken: 'ab'.repeat(32),
    deviceId: 'ios',
    environment: 'sandbox',
    platform: 'ios',
    provider: 'apns',
    permissionStatus: 'authorized',
  })
  await send(path, { body: '推送', externalId: token() })
  await db.pushJob.updateMany({ where: { appId }, data: { dueAt: new Date(0) } })
  for (let i = 0; i < 3; i++) await drainPush(async () => ({ status: 200 }), appId)
  assert.ok(
    await db.pushJob.count({ where: { appId, status: 'simulated' } }),
    JSON.stringify(await db.pushJob.findMany({ where: { appId }, select: { status: true, reason: true } })),
  )
  await t.test('停用私信后保留历史，排队推送、频道和角标遵循当前应用开关', async () => {
    await send(path, { body: '停用前入队', externalId: token() })
    const pending = await db.pushJob.findFirstOrThrow({ where: { appId, status: 'pending', eventType: 'message.created' } })
    const before = (await api(b.access, 'realtime/unread')).direct
    assert.ok(before > 0)
    const where = { appId_key: { appId, key: 'direct' } }
    await db.appFeature.update({ where, data: { enabled: false } })
    try {
      await db.pushJob.update({ where: { id: pending.id }, data: { dueAt: new Date(0) } })
      await drainPush(async () => { throw Error('关闭后不应投递') }, appId)
      assert.equal((await db.pushJob.findUniqueOrThrow({ where: { id: pending.id } })).reason, 'ConfigChanged')
      assert.equal((await api(b.access, 'push/unread-count')).direct, 0)
      assert.equal((await api(b.access, 'realtime/unread')).direct, 0)
      assert.ok(!(await api(b.access, 'realtime/ticket', { deviceId: 'off' })).channels.includes('direct'))
      await api(b.access, path, undefined, 403)
    } finally {
      await db.appFeature.update({ where, data: { enabled: true } })
    }
    assert.equal((await api(b.access, 'realtime/unread')).direct, before)
  })
  const preference = { enabled: true, preview: false, events: ['message.created'], muted: [conversation.id] }
  await api(b.access, 'push/preferences', preference, undefined, 'PUT')
  await send(path, { body: '静音消息', externalId: token() })
  async function drainAndVerify(reason: string) {
    await db.pushJob.updateMany({ where: { appId, status: 'pending' }, data: { dueAt: new Date(0) } })
    for (let i = 0; i < 3; i++) await drainPush(async () => ({ status: 200 }), appId)
    assert.ok(await db.pushJob.count({ where: { appId, userId: b.id, reason } }), reason)
  }
  await drainAndVerify('Muted')
  await api(b.access, 'push/preferences', { ...preference, muted: [] }, undefined, 'PUT')
  const reconnect = await api(b.access, 'realtime/ticket', { deviceId: 'ios' })
  const second = new WebSocket(base.replace('http', 'ws') + reconnect.path, 'rt.' + reconnect.ticket)
  t.after(() => second.terminate())
  const acknowledged = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('没有收到私信事件')), 3000)
    second.on('message', (raw) => {
      const event = JSON.parse(String(raw))
      second.send(JSON.stringify({ type: 'ack', foreground: true, eventId: event.eventId }))
      if (event.type === 'message.created') {
        clearTimeout(timer)
        resolve()
      }
    })
  })
  await once(second, 'open')
  assert.ok((await api(b.access, path)).some((row: { body: string }) => row.body === '静音消息'))
  await send(path, { body: '前台消息', externalId: token() })
  await acknowledged
  second.close()
  await once(second, 'close')
  await drainAndVerify('Foreground')
  await api(c.access, 'push/devices/register', {
    deviceToken: 'ab'.repeat(32),
    deviceId: 'ios',
    environment: 'sandbox',
    platform: 'ios',
    provider: 'apns',
    permissionStatus: 'authorized',
  })
  assert.equal(await db.pushDevice.count({ where: { appId, userId: b.id, enabled: true } }), 0)
  const pageFor = (path: string, cookie = adminHeaders.cookie) =>
    app.inject({ url: '/admin/' + path, headers: { cookie } })
  const loginPage = await pageFor('modules/loginMethods')
  assert.equal(loginPage.statusCode, 200)
  assert.match(loginPage.body, /action="\/admin\/modules\/phoneLogin"/)
  assert.match(loginPage.body, /href="\/admin\/modules\/appleLogin"/)
  const loginNav = await pageFor('navigation?q=appleLogin')
  assert.match(loginNav.body, /name="label_loginMethods"/)
  assert.doesNotMatch(loginNav.body, /name="label_(appleLogin|phoneLogin)"/)
  const feePage = await pageFor('manage/fees')
  assert.match(feePage.body, /创建群聊/)
  assert.match(feePage.body, /创建地点清单/)
  assert.doesNotMatch(feePage.body, /href="\/admin\/manage\/(groupFee|listFee)"/)
  const nav = await pageFor('navigation?q=fees')
  assert.match(nav.body, /name="label_fees"/)
  assert.doesNotMatch(nav.body, /name="label_(groupFee|listFee)"/)
  const records = await pageFor('manage/fees?resource=records&facet=create_place_list&q=Andy&status=paid')
  assert.equal(records.statusCode, 200)
  assert.match(records.body, /Andy/)
  assert.match(records.body, /共 2 条/)
  assert.equal(
    (await pageFor('manage/listFee')).headers.location,
    '/admin/manage/fees?resource=records&facet=create_place_list',
  )
  const viewer = await db.admin.create({
    data: { email: token() + '@example.test', role: 'MEMBER', passwordHash: admin.passwordHash },
  })
  await db.membership.create({
    data: { appId, adminId: viewer.id, role: 'viewer', modules: ['groupFee', 'places', 'appleLogin'] },
  })
  const viewerSid = token()
  const viewerCookie = 'sid=' + viewerSid
  await db.adminSession.create({
    data: { appId, adminId: viewer.id, hash: digest(viewerSid), expiresAt: new Date(Date.now() + 600000) },
  })
  const singleLogin = await pageFor('modules/loginMethods', viewerCookie)
  assert.match(singleLogin.body, /action="\/admin\/modules\/appleLogin"/)
  assert.doesNotMatch(singleLogin.body, /phoneLogin|发布规则/)
  assert.equal((await pageFor('modules/phoneLogin', viewerCookie)).statusCode, 404)
  const limited = await pageFor('manage/fees', viewerCookie)
  assert.match(limited.body, /创建群聊/)
  assert.doesNotMatch(limited.body, /创建地点清单|保存规则/)
  assert.equal(
    (await pageFor('manage/fees?resource=records&facet=create_place_list', viewerCookie)).statusCode,
    404,
  )
  assert.equal((await pageFor('manage/places?resource=profiles', viewerCookie)).statusCode, 403)
  assert.equal((await pageFor('manage/places?resource=notes', viewerCookie)).statusCode, 200)
  const feeForm = {
    action: 'fee',
    businessType: 'create_group',
    price: '12',
    freeLimit: '1',
    period: 'daily',
    updatedAt: 'new',
    mode: 'once',
  }
  await post('fees', { ...feeForm, businessType: 'invalid' }, 403)
  await post('fees', feeForm)
  await post('fees', feeForm, 409)
  const preserved = await db.businessFee.findFirstOrThrow({
    where: { appId, businessType: 'create_place_list' },
  })
  assert.equal(preserved.price, 80)
  assert.equal(preserved.enabled, true)
  for (const section of Object.keys(businessSections)) {
    const page = await app.inject({ url: '/admin/manage/' + section, headers: adminHeaders })
    assert.equal(page.statusCode, 200, section + ' ' + page.body.slice(-220))
    assert.ok(page.body.includes('class="panel section"'))
    assert.match(page.body, /<table [^>]*data-paged[^>]*>\s*<thead>/, section)
    const filtered = await app.inject({
      url: '/admin/manage/' + section + '?q=12&pageSize=50&page=999',
      headers: adminHeaders,
    })
    assert.equal(filtered.statusCode, 200, section)
    assert.match(filtered.body, /name="q"[^>]*value="12"/)
    assert.match(filtered.body, /value="50" selected/)
    assert.ok(!filtered.body.includes('本页筛选'))
  }
  await send('records', { recordType: 'journal', payload: {} }, 400)
  await api(a.access, 'users/me/game-score', { gameKey: 'runner', score: 20 }, undefined, 'PUT')
  await send('leaderboards/runner/entries')
  const product = await db.catalogProduct.findFirstOrThrow({ where: { appId } })
  const goods = { productId: product.id, requestId: token(), expectedPrice: '5' }
  await Promise.all([send('shop/orders', goods), send('shop/orders', goods)])
  assert.equal(await db.shopOrder.count({ where: ledger }), 1)
  const paid = await api(b.access, 'contents', { kind: 'video', body: 'hidden', isPaid: true, price: 5 })
  assert.equal((await send('contents/' + paid.id)).body, null)
  await Promise.all([send('wallet/unlock/' + paid.id, {}), send('wallet/unlock/' + paid.id, {})])
  assert.equal((await send('contents/' + paid.id)).body, 'hidden')
  assert.equal(await db.walletTransaction.count({ where: { ...ledger, type: 'unlock' } }), 1)
  const refund = {
    action: 'refund',
    transactionId: order.transactionId,
    password,
    note: '已核实',
    confirm: 'yes',
  }
  await post('wallet', refund, 409)
  order.transactionId = '100002'
  await send(purchase, order)
  await post('wallet', refund)
  await post('wallet', refund, 409)
  order.transactionId = refund.transactionId
  await send(purchase, order, 409)
  const balance = await db.wallet.findFirstOrThrow({ where: ledger })
  const sum = await db.walletTransaction.aggregate({ where: ledger, _sum: { amount: true } })
  assert.equal(sum._sum.amount?.toString(), balance.balance.toString())
  await post('places', {
    action: 'resetRule',
    rule: JSON.stringify({ enabled: true, visited: [], lists: [] }),
  })
  const preview = await send('places/reset/preview')
  await send('notes', { placeId: place.id, status: 'Visited', text: '变更' })
  await send('places/reset', { token: preview.token, confirm: true }, 409)
  for (const currency of ['USD', 'CNY']) await send('expenses', { category: 'food', amount: 12, currency })
  assert.equal((await send('expenses/summary')).length, 2)
  const bottle = await send('bottles', { text: '你好', requestId: token() })
  assert.equal((await api(b.access, 'bottles/pick', { requestId: token() })).id, bottle.id)
  const activity = await send('activities', {
    title: '周末',
    startAt: new Date(Date.now() + 3600000),
    endAt: new Date(Date.now() + 7200000),
    attributes: { capacity: 2 },
  })
  const join = (access: string) =>
    api(access, 'activities/' + activity.id + '/participation', {}, undefined, 'PUT')
  assert.equal(
    (await Promise.allSettled([join(b.access), join(c.access)])).filter((r) => r.status === 'fulfilled')
      .length,
    1,
  )
  const room = await api(b.access, 'rooms', {
    name: '聊天',
    scheduledAt: new Date(Date.now() + 3600000),
    isPaid: true,
    price: 1,
  })
  await api(a.access, 'rooms/' + room.id + '/reservation', {}, undefined, 'PUT')
  await db.room.update({ where: { id: room.id }, data: { scheduledAt: new Date(Date.now() - 1000) } })
  await api(a.access, 'rooms/' + room.id + '/membership', {}, undefined, 'PUT')
  assert.equal(await db.roomAccessPass.count({ where: { appId, roomId: room.id, userId: a.id } }), 1)
  await post('shop', {
    action: 'goods',
    code: 'gift',
    name: '礼物',
    type: 'room_gift',
    price: '1',
    imageUrl: '/sample.png',
  })
  const gift = {
    productId: (await send('room-gifts'))[0].id,
    requestId: crypto.randomUUID(),
    expectedPrice: '1',
  }
  await t.test('商城停用和禁止购买均阻止赠礼，恢复后原商品可用', async () => {
    const where = { appId_key: { appId, key: 'shop' } }
    await db.appFeature.update({ where, data: { enabled: false } })
    try {
      await send('room-gifts', undefined, 403)
      await send('direct-gifts', undefined, 403)
      await send('rooms/' + room.id + '/gifts', gift, 403)
      await db.appFeature.update({ where, data: { enabled: true, config: { value: 'off' } } })
      await send('rooms/' + room.id + '/gifts', gift, 403)
      await send('conversations/' + conversation.id + '/gifts', gift, 403)
      assert.equal(await db.shopOrder.count({ where: { appId, requestId: gift.requestId } }), 0)
    } finally {
      await db.appFeature.update({ where, data: { enabled: true, config: { value: 'on' } } })
    }
  })
  await send('rooms/' + room.id + '/gifts', gift)
  await send('rooms/' + room.id + '/gifts', gift)
  assert.equal(await db.shopOrder.count({ where: { appId, requestId: gift.requestId } }), 1)
  process.env.AGORA_VIDEO_APP_ID = 'a'.repeat(32)
  process.env.AGORA_VIDEO_CERTIFICATE = 'b'.repeat(32)
  const dial = () => send('calls', { calleeId: b.id, requestId: crypto.randomUUID() })
  async function callsPage(query = '') {
    const res = await app.inject({ url: '/admin/manage/calls' + query, headers: adminHeaders })
    assert.equal(res.statusCode, 200, res.body.slice(-170))
    return res.body
  }
  async function videoChange(fields: Record<string, string>, status = 303) {
    const html = await callsPage('?resource=policy')
    assert.ok(!html.includes('a'.repeat(32)) && !html.includes('b'.repeat(32)))
    const version = html.match(/name="policyVersion" value="([^"]+)"/)?.[1]
    assert.ok(version)
    await post('calls', { policyVersion: version, ...fields }, status)
  }
  const staff = await db.admin.create({
    data: { email: token() + '@example.test', role: 'MEMBER', passwordHash: 'disabled' },
  })
  const staffSid = token()
  await db.membership.create({ data: { adminId: staff.id, appId, role: 'operator', modules: ['calls'] } })
  await db.adminSession.create({
    data: { adminId: staff.id, hash: digest(staffSid), appId, expiresAt: new Date(Date.now() + 600000) },
  })
  const staffHeaders = { cookie: 'sid=' + staffSid, origin: cfg.origin }
  for (const resource of ['policy', 'members']) {
    const res = await app.inject({ url: '/admin/manage/calls?resource=' + resource, headers: staffHeaders })
    assert.equal(res.statusCode, 403)
  }
  const restricted = await app.inject({
    method: 'POST', url: '/admin/manage/calls', headers: staffHeaders,
    payload: { csrf: digest('csrf:' + staffSid), appId, version: '1', revision: '1', action: 'policy', mode: 'all', policyVersion: 'new' },
  })
  assert.equal(restricted.statusCode, 403)
  const outside = await db.app.create({ data: { publicId: token().slice(0,16), name: '通话隔离', locale: 'zh-CN' } })
  const stranger = await db.user.create({ data: { appId: outside.id, displayName: 'Other tenant' } })
  await videoChange({ action: 'allow', memberId: stranger.id }, 404)
  assert.doesNotMatch(await callsPage('?resource=members'), /Other tenant/)
  await db.user.delete({ where: { id: stranger.id } })
  await db.app.delete({ where: { id: outside.id } })
  await videoChange({ action: 'policy', mode: 'invalid' }, 422)
  assert.equal((await send('calls/heartbeat', {})).enabled, false)
  await videoChange({ action: 'policy', mode: 'selected' })
  await post('calls', { action: 'policy', policyVersion: 'new', mode: 'all' }, 409)
  await videoChange({ action: 'allow', memberId: a.id })
  assert.match(await callsPage('?resource=members&status=listed'), /共 1 条/)
  assert.equal((await send('calls/heartbeat', {})).enabled, true)
  assert.equal((await api(b.access, 'calls/heartbeat', {})).enabled, false)
  await send('calls', { calleeId: b.id, requestId: crypto.randomUUID() }, 403)
  await videoChange({ action: 'allow', memberId: b.id })
  await videoChange({ action: 'remove', memberId: b.id })
  assert.equal((await api(b.access, 'calls/heartbeat', {})).enabled, false)
  await videoChange({ action: 'allow', memberId: b.id })
  assert.equal((await send('calls/availability/' + b.id)).available, false)
  assert.equal((await api(b.access, 'calls/heartbeat', {})).enabled, true)
  assert.equal((await send('calls/availability/' + b.id)).available, true)
  const rejected = await dial()
  assert.equal((await api(b.access, 'calls/' + rejected.id + '/reject', {})).status, 'rejected')
  const cancelled = await dial()
  assert.equal((await send('calls/' + cancelled.id + '/cancel', {})).status, 'cancelled')
  const connected = await dial()
  const callPath = 'calls/' + connected.id
  await send(callPath + '/token', {}, 409)
  await send('calls', { calleeId: b.id, requestId: crypto.randomUUID() }, 409)
  assert.equal((await api(b.access, callPath + '/accept', {})).status, 'accepted')
  for (const [peer, uid] of [[a, 1], [b, 2], [a, 1]] as const) {
    const rtc = await api(peer.access, callPath + '/token', {})
    assert.equal(rtc.uid, uid)
    assert.equal(rtc.channelName, 'video_' + connected.id)
    assert.equal(rtc.expiresIn, 300)
    assert.ok(rtc.token.length > 50)
    assert.ok(!JSON.stringify(rtc).includes(process.env.AGORA_VIDEO_CERTIFICATE))
  }
  await videoChange({ action: 'policy', mode: 'off' })
  await send(callPath + '/token', {}, 403)
  assert.equal((await send(callPath + '/end', {})).status, 'ended')
  await videoChange({ action: 'policy', mode: 'all' })
  await send(callPath + '/token', {}, 409)
  const dropped = await dial()
  await api(b.access, 'calls/' + dropped.id + '/accept', {})
  await db.videoCall.update({ where: { id: dropped.id }, data: { callerSeenAt: new Date(Date.now() - 21000) } })
  assert.equal((await send('calls/' + dropped.id)).status, 'disconnected')
  await api(b.access, 'calls/heartbeat', {})
  await send('calls/heartbeat', {})
  const call = await send('calls', { calleeId: b.id, requestId: crypto.randomUUID() })
  const race = await Promise.allSettled([
    send('calls/' + call.id + '/cancel', {}),
    api(b.access, 'calls/' + call.id + '/accept', {}),
  ])
  assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1)
  if ((await send('calls/' + call.id)).status === 'accepted') await send('calls/' + call.id + '/end', {})
  const missed = await send('calls', { calleeId: b.id, requestId: crypto.randomUUID() })
  await db.videoCall.update({ where: { id: missed.id }, data: { createdAt: new Date(Date.now() - 61000) } })
  assert.match(await callsPage('?status=missed&q=Andy'), /共 1 条通话记录/)
  assert.equal((await db.videoCall.findUniqueOrThrow({ where: { id: missed.id } })).endedAt, null)
  assert.equal((await send('calls/' + missed.id)).status, 'missed')
  assert.match(await callsPage('?resource=members&status=listed'), /共 2 条/)
  assert.match(await callsPage('?resource=stats&status=week'), /呼叫总数<strong>6<\/strong>/)
  assert.match(await callsPage('?resource=stats'), /拒接率<strong>16\.7%/)
  assert.match(await callsPage('?q=' + dropped.id), /已断线/)
  assert.ok(await db.auditLog.count({ where: { appId, action: 'calls.remove' } }))
  await api(b.access, 'rooms/' + room.id + '/end', {})
  await send('pool-master/host-room', {}, 404)
  await send('mine-party/host-room', {}, 404)
  for (const code of ['pool-master', 'mine-party'])
    await post('games', { action: 'board', name: code, code, source: 'score' })
  const creationRule = { appId_key: { appId, key: 'rooms' } }
  await db.appFeature.update({ where: creationRule, data: { config: { value: 'admin' } } })
  for (const path of ['rooms', 'pool-master/host-room', 'mine-party/host-room']) await send(path, {}, 403)
  await db.appFeature.update({ where: creationRule, data: { config: { value: 'user' } } })
  const pool = await send('pool-master/host-room', {})
  await api(b.access, 'rooms/' + pool.id + '/membership', {}, undefined, 'PUT')
  const requestId = crypto.randomUUID()
  await api(b.access, 'pool-master/rooms/' + pool.id + '/matches', { requestId, mode: 'play' })
  const match = await db.poolMatch.findFirstOrThrow({ where: { appId, requestId } })
  await db.poolMatch.update({ where: { id: match.id }, data: { createdAt: new Date(Date.now() - 3000) } })
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await api(b.access, 'pool-master/matches/' + match.id + '/result', { winnerId: b.id })).points,
      100,
    )
  await send('rooms/' + pool.id + '/end', {})
  const mine = await send('mine-party/host-room', {})
  const game = 'rooms/' + mine.id + '/mine-party'
  await api(b.access, 'rooms/' + mine.id + '/membership', {}, undefined, 'PUT')
  const { roundId } = await send(game)
  await api(b.access, game + '/side', { roundId, side: 'lose' })
  await send(game + '/action', { roundId, action: 'start' })
  await send(game + '/action', { roundId, action: 'reveal', index: 0 })
  // 重新建服务，按持久化棋盘验证同一局恢复及幂等结算。
  const afterRestart = await buildApp(cfg, db)
  await afterRestart.ready()
  t.after(() => afterRestart.close())
  const stored = await db.room.findUniqueOrThrow({ where: { id: mine.id } })
  const state = (
    stored.settings as unknown as { _mineParty: import('../src/business/services/mine-party.js').MineState }
  )._mineParty
  assert.equal(state.id, roundId)
  if (state.phase !== 'result') {
    const index = state.engine.tiles.findIndex((tile) => tile.mine)
    const reveal = await afterRestart.inject({
      url: '/api/v2/' + game + '/action',
      method: 'POST',
      headers: { ...headers, authorization: 'Bearer ' + a.access },
      payload: { roundId, action: 'reveal', index },
    })
    assert.equal(reveal.statusCode, 200, reveal.body.slice(0, 120))
  }
  await send(game)
  assert.equal(
    await db.userRecord.count({ where: { appId, userId: b.id, recordType: 'mine-party-settlement' } }),
    1,
  )
  await send('rooms/' + mine.id + '/end', {})
  await db.appFeature.update({ where: { appId_key: { appId, key: 'groups' } }, data: { enabled: false } })
  await send('groups', undefined, 403)
  await db.appFeature.update({ where: { appId_key: { appId, key: 'groups' } }, data: { enabled: true } })
  await api(b.access, 'groups/' + (group.id || group.groupId) + '/leave', {})
  const denied = await app.inject({
    url: '/api/v2/' + chat,
    headers: { ...headers, authorization: 'Bearer ' + b.access },
  })
  assert.ok([403, 404].includes(denied.statusCode))
  const follow = 'users/' + b.id + '/follow'
  const setMode = (value: string) =>
    db.appFeature.update({ where: { appId_key: { appId, key: 'social' } }, data: { config: { value } } })
  await setMode('request')
  await api(a.access, follow, {}, 403, 'PUT')
  await setMode('follow')
  await api(b.access, 'calls/heartbeat', {})
  await send('calls/heartbeat', {})
  const ringing = await send('calls', { calleeId: b.id, requestId: crypto.randomUUID() })
  await api(a.access, follow, undefined, undefined, 'DELETE')
  await api(b.access, 'calls/' + ringing.id + '/accept', {}, 409)
  await send('calls/' + ringing.id + '/token', {}, 409)
  await send('calls', { calleeId: b.id, requestId: crypto.randomUUID() }, 403)
  assert.equal((await send('calls/availability/' + b.id)).available, false)
  assert.equal(
    (await send('users/me/friends')).some((u: { id: string }) => u.id === b.id),
    false,
  )
  await send('users/' + b.id + '/requests', {}, 403)
  await send('social/' + b.id + '/requests', {}, 403)
  await send('conversations', { userId: b.id }, 403)
  await send(path, { body: '无权限', externalId: token() }, 403)
  await send(path)
  await api(a.access, follow, {}, undefined, 'PUT')
  await send(path, { body: '重新互关', externalId: token() })
  assert.equal(
    (await send('users/me/friends')).some((u: { id: string }) => u.id === b.id),
    true,
  )
  await setMode('open')
  await api(a.access, follow, undefined, undefined, 'DELETE')
  const pending = await send('users/' + b.id + '/requests', {})
  assert.equal(pending.status, 'pending')
  await setMode('follow')
  await api(b.access, 'users/me/requests/' + pending.id + '/accept', {}, 403)
  await setMode('hybrid')
  await send(path, { body: '待确认', externalId: token() }, 403)
  await api(a.access, follow, {}, undefined, 'PUT')
  assert.equal(
    (await db.connectionRequest.findUniqueOrThrow({ where: { id: pending.id } })).status,
    'accepted',
  )
  await api(a.access, 'users/' + b.id + '/block', {}, undefined, 'PUT')
  const hidden = await notificationViews(appId, a.id, 'all', await db.notification.findMany({
    where: { appId, userId: a.id, id: { in: [notice.id, friendResults.find((item: any) => item.actor.id === b.id).id] } },
  }))
  assert.equal(hidden.length, 2)
  for (const item of hidden) {
    assert.equal(item.actor, null)
    assert.ok(!JSON.stringify(item.data).includes(b.id))
    assert.ok(!item.display.body.includes('Bella'))
    assert.notEqual(item.destination?.type, 'user')
  }
  const blocked = await app.inject({
    method: 'POST',
    url: '/api/v2/' + path,
    payload: { body: 'x', externalId: token() },
    headers: { ...headers, authorization: 'Bearer ' + b.access },
  })
  assert.ok([400, 403, 404].includes(blocked.statusCode))
  const invitation = (await send('referrals/me')).inviteCode
  assert.ok(invitation)
  await api('', 'auth/register', {
    email: 'reward@example.com',
    displayName: 'Robin',
    password,
    inviteCode: invitation,
  })
  assert.equal(await db.userReferral.count({ where: { appId, inviterId: a.id } }), 1)
  const sandbox = { ...fakeSignedOrder, transactionId: '100003' }
  const signedCheck = t.mock.method(SignedDataVerifier.prototype, 'verifyAndDecodeTransaction', async () => ({
    transactionId: sandbox.transactionId,
    productId,
    type: Type.CONSUMABLE,
    quantity: 1,
    appAccountToken: a.id,
  }))
  await api(b.access, purchase, sandbox, 403)
  const signedLedgerCount = await db.walletTransaction.count({ where: { ...ledger, type: 'purchase' } })
  await Promise.all([send(purchase, sandbox), send(purchase, sandbox)])
  assert.equal(await db.walletTransaction.count({ where: { ...ledger, type: 'purchase' } }), signedLedgerCount + 1)
  signedCheck.mock.restore()
  await t.test('头像框免费领取、规格校验、并发续费、到期重购及自动佩戴', async () => {
    const buyer = await register('FrameBuyer')
    const where = { appId, userId: buyer.id }
    const orderFrame = (body: object, status?: number) => api(buyer.access, 'shop/orders', body, status)
    const list = () => api(buyer.access, 'shop/products?type=avatar_frame')
    const form = { action: 'goods', type: 'avatar_frame', name: '免费框', imageUrl: '/free.png', autoEquip: 'on' }
    await post('shop', { ...form, code: 'free', price: '0' })
    await post('shop', { ...form, code: 'bad', frameTerms: '1=5,1=7' }, 422)
    await post('shop', { ...form, code: 'terms', name: '付费框', frameTerms: '1=5,7=20,30=50', renewable: 'on' })
    const catalog = await list()
    const free = catalog.find((p: any) => p.code === 'free')
    const paid = catalog.find((p: any) => p.code === 'terms')
    assert.deepEqual(paid.terms.map((t: any) => t.price), [5, 20, 50])
    const page = await app.inject({ url: '/admin/manage/shop', headers: adminHeaders })
    assert.match(page.body, /name="termId0"[^>]*value="legacy-86400"/)
    assert.match(page.body, /name="termPrice2"[^>]*value="50"/)
    assert.equal(paid.terms[0].termId, 'legacy-86400')
    await post('shop', { action: 'editRecord', id: paid.id, editVersion: paid.updatedAt, name: '付费框',
      sortOrder: '2', frameTerms: '1=5,7=20,30=55', renewable: 'on', autoEquip: 'on' })
    const claim = { productId: free.id, expectedPrice: '0', requestId: token() }
    const lookup = 'shop/orders/' + claim.requestId
    assert.deepEqual(await api(buyer.access, lookup), { found: false })
    await api(buyer.access, 'shop/orders/short', undefined, 400)
    const claimed = await orderFrame(claim, 201)
    const receipt = await api(buyer.access, lookup)
    assert.equal(receipt.found, true)
    assert.equal(receipt.productId, free.id)
    assert.equal(receipt.requestId, claim.requestId)
    assert.deepEqual(await api(b.access, lookup), { found: false })
    assert.equal(claimed.item.expiresAt, null)
    assert.equal((await orderFrame(claim, 200)).idempotent, true)
    await orderFrame({ ...claim, requestId: token() }, 409)
    const wearing = async () => (await api(buyer.access, 'users/me')).avatarFrame?.productId
    assert.equal(await wearing(), free.id)
    const buy = { productId: paid.id, expectedPrice: '5', requestId: token(), durationSeconds: 86400 }
    await orderFrame(buy, 400)
    await db.wallet.updateMany({ where, data: { balance: 100 } })
    await orderFrame({ ...buy, durationSeconds: 42 }, 400)
    await orderFrame({ ...buy, durationSeconds: 2592000, expectedPrice: '50' }, 409)
    const first = await orderFrame(buy, 201)
    assert.equal(await wearing(), paid.id)
    await orderFrame({ ...buy, requestId: token() }, 409)
    const renew = { ...buy, requestId: token(), renew: true, durationSeconds: 604800, expectedPrice: '20' }
    await orderFrame({ ...renew, requestId: buy.requestId }, 409)
    const [one, two] = await Promise.all([orderFrame(renew), orderFrame(renew)])
    assert.equal(one.order.id, two.order.id)
    assert.equal(Date.parse(one.item.expiresAt) - Date.parse(first.item.expiresAt), 604800000)
    assert.equal(Number(one.balance), 75)
    const slot = 'shop/equipment/avatar_frame'
    await api(buyer.access, slot, undefined, 200, 'DELETE')
    assert.equal(await wearing(), undefined)
    await api(buyer.access, slot, { inventoryItemId: first.item.id }, 200, 'PUT')
    assert.equal(await wearing(), paid.id)
    await db.inventoryItem.update({ where: { id: first.item.id }, data: { expiresAt: new Date(0) } })
    assert.equal(await wearing(), undefined)
    const expired = (await list()).find((p: any) => p.id === paid.id)
    assert.deepEqual([expired.owned, expired.equipped, expired.expired], [false, false, true])
    await api(buyer.access, slot, { inventoryItemId: first.item.id }, 409, 'PUT')
    const again = await orderFrame({ ...buy, requestId: token(), durationSeconds: 2592000, expectedPrice: '55' }, 201)
    assert.equal(Date.parse(again.item.expiresAt) - Date.parse(again.order.createdAt), 2592000000)
    assert.equal(again.item.id, first.item.id)
    assert.equal(Number(again.balance), 20)
    await orderFrame({ ...buy, termId: 'legacy-86400' }, 200)
    await orderFrame({ ...buy, termId: 'wrong' }, 409)
    const rows = new FormData()
    for (const [key, value] of Object.entries({
      ...form, code: 'sameDays', termRows: '1', autoEquip: '', csrf: digest('csrf:' + sid),
      appId, revision: '1', version: '1',
    })) rows.set(key, value)
    for (let i = 0; i < 20; i++) {
      rows.set('days' + i, i < 2 ? '2' : '')
      rows.set('termPrice' + i, ['6', '7'][i] ?? '')
      rows.set('termId' + i, ['a', 'b'][i] ?? '')
    }
    const request = new Request('http://localhost', { method: 'POST', body: rows })
    const created = await app.inject({
      url: '/admin/manage/shop', method: 'POST', payload: Buffer.from(await request.arrayBuffer()),
      headers: { ...adminHeaders, 'content-type': request.headers.get('content-type')! },
    })
    assert.equal(created.statusCode, 303)
    const multi = (await list()).find((p: any) => p.code === 'sameDays')
    const choice = { productId: multi.id, expectedPrice: '7', requestId: token() }
    await orderFrame({ ...choice, durationSeconds: 172800 }, 400)
    await orderFrame({ ...choice, termId: 'b', durationSeconds: 86400 }, 400)
    await orderFrame({ ...choice, termId: 'b' }, 201)
    await orderFrame({ ...choice, termId: 'a' }, 409)
    await orderFrame({ ...choice, termId: 'b' }, 200)
    assert.equal(await wearing(), paid.id)
    assert.equal(await db.inventoryItem.count({ where }), 3)
    const orderIds = async () => (await db.shopOrder.findMany({ where, select: { id: true } })).map(o => o.id).sort()
    const beforeDeletion = await orderIds()
    assert.equal(beforeDeletion.length, 5)
    const reward = { action: 'options', optionVersion: 'new', detective: multi.id, detectiveScore: '60',
      detectiveDays: '3', ocean: 'off', oceanScore: '200', oceanDays: '2' }
    await post('games', { ...reward, detective: token() }, 422)
    await post('games', reward)
    const grant = (score: number) => db.$transaction(tx => grantDetectiveReward(tx, appId, c.id, score))
    assert.equal((await grant(50)).status, 'locked')
    const earned = await grant(60)
    assert.equal(earned.productId, multi.id)
    assert.equal(earned.durationSeconds, 259200)
    assert.equal(earned.status, 'awarded')
    await db.catalogProduct.update({ where: { id: multi.id }, data: { active: false } })
    assert.deepEqual(await grant(100), earned)
    assert.equal((await db.$transaction(tx => grantDetectiveReward(tx, appId, b.id, 100))).status, 'unavailable')
    assert.equal((await db.$transaction(tx => oceanReward(tx, appId, c.id))).status, 'unavailable')
    const alerts = { ...preference, events: [...preference.events, 'friend.request.accepted'] }
    await api(buyer.access, 'push/preferences', alerts, 200, 'PUT')
    assert.deepEqual(await api(buyer.access, 'push/preferences'), alerts)
    await api(buyer.access, 'push/preferences', preference, 200, 'PUT')
    assert.deepEqual(await api(buyer.access, 'push/preferences'), preference)
    await db.userInteraction.create({ data: { appId, ownerId: a.id, targetId: buyer.id, kind: 'favorite' } })
    await db.userBlock.create({ data: { appId, blockerId: buyer.id, blockedId: b.id } })
    await api(buyer.access, 'users/me', { confirm: true }, 200, 'DELETE')
    assert.deepEqual(await orderIds(), beforeDeletion)
    assert.equal(await db.inventoryItem.count({ where }), 0)
    assert.equal(await db.userEquipment.count({ where }), 0)
    assert.equal(await db.pushPreference.count({ where }), 0)
    assert.equal(await db.userInteraction.count({ where: { appId, targetId: buyer.id } }), 0)
    assert.equal(await db.userBlock.count({ where: { appId, blockerId: buyer.id } }), 0)
  })
  const oldLedger = await db.walletTransaction.count({ where: ledger })
  await api(a.access, 'users/me', { confirm: true }, undefined, 'DELETE')
  assert.equal(await db.walletTransaction.count({ where: ledger }), oldLedger)
  assert.equal(await db.identity.count({ where: ledger }), 0)
  await send('wallet', undefined, 401)
})
