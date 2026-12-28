import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { buildApp } from '../src/app.js'
import { digest, token } from '../src/auth.js'
import { settings } from '../src/config.js'
import { guestCatalog, guestRouteAllowed, effectiveGuestPermissions } from '../src/guest-permissions.js'
import { checkDependencies } from '../src/catalog.js'
import { businessChange } from '../src/business/management.js'

test('游客权限编号和路由不得重复，未登记的功能默认关闭', () => {
  const keys = guestCatalog.map(item => item.key)
  assert.equal(new Set(keys).size, keys.length)
  const routes = guestCatalog.flatMap(item => item.routes)
  assert.equal(new Set(routes).size, routes.length)
  for (const item of guestCatalog) {
    for (const dependency of item.requires ?? []) assert.ok(keys.includes(dependency))
    for (const route of item.routes) {
      assert.equal(guestRouteAllowed([], route), false)
      assert.equal(guestRouteAllowed([item.key], route), true)
    }
  }
  assert.deepEqual(effectiveGuestPermissions(['rooms.join'], ['rooms']), [])
  assert.equal(guestRouteAllowed(keys, 'POST /future/publish'), false)
  assert.equal(guestRouteAllowed(keys, 'POST /rooms/:id/mic'), false)
})

test('新增依赖不追溯旧组合，已满足的依赖不能移除', () => {
  checkDependencies(['calls'], ['calls'])
  assert.throws(() => checkDependencies(['calls', 'profile'], ['calls', 'profile', 'social']))
  assert.throws(() => checkDependencies(['rooms']))
  checkDependencies(['profile', 'direct', 'bottles'])
  checkDependencies(['profile', 'social', 'calls'])
})

test('多应用配置、资料范围、功能启停及旧数据兼容', async (t) => {
  const cfg = settings()
  assert.equal(cfg.dbName, 'admin_v2_test')
  const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
  const server = await buildApp(cfg, db)
  t.after(() => server.close())

  async function tenant(rules: Record<string, string>) {
    const publicId = token().slice(0, 16)
    const key = token()
    const app = await db.app.create({
      data: {
        publicId, locale: 'en', name: '隔离测试',
        keys: { create: { keyHash: digest(key), prefix: key.slice(0, 6) } },
        features: { create: Object.entries(rules).map(([key, value]) => ({ key, enabled: true, config: { value } })) },
      },
    })
    const headers = { 'x-app-id': publicId, 'x-app-key': key }
    const result = await server.inject({
      url: '/api/v2/auth/register', method: 'POST', headers,
      payload: { displayName: 'Viewer', email: 'viewer@example.test', password: token() },
    })
    assert.equal(result.statusCode, 201)
    const { user, accessToken } = result.json().data
    const peer = await db.user.create({ data: { appId: app.id, displayName: 'Peer', bio: '同名不同用户' } })
    async function get(path: string, status = 200, access = accessToken) {
      const response = await server.inject({
        url: '/api/v2/' + path,
        headers: { ...headers, authorization: 'Bearer ' + access },
      })
      assert.equal(response.statusCode, status, path + ' ' + response.statusCode)
      return response.json()
    }
    async function feature(key: string, value: string, enabled = true) {
      await db.appFeature.update({
        where: { appId_key: { appId: app.id, key } }, data: { enabled, config: { value } },
      })
    }
    return { headers, appId: app.id, viewer: user.id, peer: peer.id, get, feature, accessToken }
  }

  const common = { profile: 'all', social: 'request', direct: 'friends', wallet: 'off', realtime: 'on', push: 'off' }
  const a = await tenant({ ...common, media: 'all', rooms: 'user', shop: 'on' })
  const b = await tenant({ ...common, media: 'image', places: 'all', groups: 'invite', calls: 'friends' })
  const baseline = (await b.get('bootstrap')).data
  await t.test('游客浏览按应用隔离，绑定后恢复完整注册校验', async () => {
    const preview = await tenant({ ...common, media: 'all', rooms: 'user', policy: 'on' })
    const legacy = await tenant({ ...common, media: 'all', rooms: 'user' })
    for (const tenant of [preview, legacy]) {
      await db.signupConfig.create({ data: {
        appId: tenant.appId, registration: true, email: true, guestLogin: true, guestReadOnly: true,
        revision: 1, enforceOnboarding: true, steps: ['ageConfirmed', 'username'], tags: [], minInterests: 0,
      } })
    }
    await db.appSetting.create({ data: {
      appId: preview.appId, key: 'profile_options', value: { guestPreview: true },
    } })
    async function guest(tenant: typeof preview) {
      const response = await server.inject({ method: 'POST', url: '/api/v2/auth/guest', headers: tenant.headers, payload: {} })
      assert.equal(response.statusCode, 201)
      return response.json().data
    }
    const old = await guest(legacy)
    await legacy.get('users?withVoice=true', 403, old.accessToken)
    const result = await guest(preview)
    assert.match(result.user.username, /^guest_[a-z0-9]+$/)
    const access = result.accessToken
    const headers = { ...preview.headers, authorization: 'Bearer ' + access }
    async function post(route: string, payload: Record<string, unknown>, status = 200) {
      const response = await server.inject({ method: 'POST', url: '/api/v2/' + route, headers, payload })
      assert.equal(response.statusCode, status, route + ' ' + response.statusCode)
    }
    await preview.get('users?withVoice=true', 403, access)
    await post('onboarding/draft', { revision: 0, username: 'guest' }, 403)
    await post('onboarding/draft', { revision: 0, ageConfirmed: true })
    assert.equal((await preview.get('users/me', 200, access)).data.guestPreview, true)
    await db.legalDocument.create({ data: {
      appId: preview.appId, locale: 'en', revision: 1, userAgreement: 'Terms', privacyPolicy: 'Privacy',
    } })
    await preview.get('users?withVoice=true', 403, access)
    assert.equal((await preview.get('legal-documents?locale=ja', 200, access)).data.locale, 'en')
    await post('legal-documents/accept', { locale: 'en', revision: 1 })
    await preview.get('users?withVoice=true', 200, access)
    await preview.get('users/' + preview.peer, 200, access)
    await preview.get('rooms?status=active&includePractice=true', 200, access)
    await preview.get('users/me/friends', 403, access)
    await preview.get('recordings', 403, access)
    await preview.get('users?withVoice=true', 403)
    await post('onboarding/complete', { revision: 1, username: 'done' }, 403)
    await post('rooms', {}, 403)
    const configure = async (guestPermissions: string[]) => {
      await db.appSetting.update({ where: { appId_key: { appId: preview.appId, key: 'profile_options' } },
        data: { value: { guestPreview: true, guestPermissions } } })
      return (await preview.get('bootstrap')).data.options.guestPermissions
    }
    const favorite = () => server.inject({ method: 'PUT', url: '/api/v2/users/' + preview.peer + '/favorite', headers, payload: {} })
    assert.equal((await favorite()).statusCode, 403)
    assert.deepEqual(await configure(['users.list', 'users.favorite', 'future.write', 'rooms.join', 'posts.list']),
      ['users.list', 'users.favorite'])
    await preview.get('users?withVoice=true', 200, access)
    await preview.get('users/' + preview.peer, 403, access)
    await preview.get('rooms?status=active', 403, access)
    assert.equal((await favorite()).statusCode, 200)
    await preview.get('users/me/friends', 403, access)
    await preview.feature('social', 'request', false)
    assert.deepEqual((await preview.get('bootstrap')).data.options.guestPermissions, [])
    await preview.feature('social', 'request')
    assert.deepEqual(await configure([]), [])
    await preview.get('users?withVoice=true', 403, access)
    assert.equal((await favorite()).statusCode, 403)
    await post('auth/bind-email', { email: 'upgrade@example.test', password: token() })
    const me = (await preview.get('users/me', 200, access)).data
    assert.equal(me.isGuest, false)
    assert.deepEqual(me.pendingSteps, ['username'])
    await preview.get('users?withVoice=true', 403, access)
    await post('onboarding/complete', { revision: 1, username: 'upgraded' })
    await preview.get('users?withVoice=true', 200, access)
    await legacy.get('users?withVoice=true', 403, old.accessToken)
  })
  await t.test('历史公开清单按当前分享范围读取，恢复后保留原记录', async () => {
    const list = await db.placeList.create({ data: {
      appId: b.appId, ownerId: b.peer, title: 'Sample', visibility: 'public',
    } })
    const path = 'lists/' + list.id
    await b.get(path)
    for (const scope of ['private', 'friends']) {
      await b.feature('places', scope)
      await b.get(path, 404)
      assert.equal((await b.get('lists?scope=recommended')).meta.total, 0)
    }
    await b.feature('places', 'all')
    await b.get(path)
  })
  await t.test('游客白名单只开放指定动作及当前应用', async () => {
    await db.identity.create({ data: { appId: a.appId, userId: a.viewer, provider: 'guest', subject: token() } })
    const act = async (kind: string) => server.inject({
      method: 'PUT', url: '/api/v2/users/' + a.peer + '/' + kind, payload: {},
      headers: { ...a.headers, authorization: 'Bearer ' + a.accessToken },
    })
    assert.equal((await act('favorite')).statusCode, 403)
    await db.appSetting.create({ data: {
      appId: a.appId, key: 'profile_options', value: { guestFavorites: true, recordings: false },
    } })
    assert.equal((await act('favorite')).statusCode, 200)
    assert.equal((await act('like')).statusCode, 403)
    await a.get('recordings', 403)
    await b.get('recordings')
    assert.equal((await b.get('bootstrap')).data.options.guestFavorites, false)
    await db.identity.deleteMany({ where: { appId: a.appId, provider: 'guest' } })
  })
  await t.test('旧游戏房改名后保留玩法，普通房无法用主题和设置切换玩法', async () => {
    for (const [topic, kind] of [['Mine Party', 'mine-party'], ['Pool Master', 'pool-master'], ['Chat', 'standard']]) {
      const room = await db.room.create({ data: { appId: a.appId, hostId: a.viewer, name: 'Room', topic,
        settings: { custom: true }, tags: [] } })
      const path = 'rooms/' + room.id
      const result = await server.inject({
        method: 'PATCH', url: '/api/v2/' + path, headers: { ...a.headers, authorization: 'Bearer ' + a.accessToken },
        payload: { topic: kind === 'standard' ? 'Mine Party' : 'Renamed', settings: { _roomKind: 'invalid', custom: true } },
      })
      assert.equal(result.statusCode, 200)
      assert.equal(result.json().data.roomKind, kind)
      assert.deepEqual(result.json().data.settings, { custom: true })
      assert.equal((await a.get(path)).data.roomKind, kind)
    }
  })
  await a.get('places', 403)
  assert.equal((await a.get('bootstrap')).data.rules.media, 'all')
  assert.equal(baseline.rules.media, 'image')
  await a.get('groups', 403)
  await b.get('recordings')
  await b.get('shop/products', 403)
  await b.get('shop/orders/lookup-123', 403)
  await a.get('shop/orders/lookup-123', 401, b.accessToken)
  assert.deepEqual((await a.get('shop/orders/lookup-123')).data, { found: false })
  await b.get('rooms', 403)
  await b.get('users/' + a.peer, 404)
  await b.get('users/me', 401, a.accessToken)
  assert.equal((await a.get('rooms')).meta.showPractice, undefined)
  assert.equal((await b.get('places')).data.list.length, 0)

  async function verifyDirectory(app: typeof a, visible: boolean) {
    const ids = visible ? [app.peer] : []
    for (const route of ['users', 'social']) {
      const list = await app.get(route + '?q=Peer&pageSize=1')
      assert.equal(list.meta.total, ids.length)
      assert.deepEqual(list.data.map((item: { id: string }) => item.id), ids)
      await app.get(route + '/' + app.peer, visible ? 200 : 403)
    }
    const search = await app.get('search?type=people&q=Peer')
    assert.equal(search.meta.totals.people, ids.length)
    assert.deepEqual(search.data.people.map((item: { id: string }) => item.id), ids)
  }

  await verifyDirectory(a, true)
  await a.feature('profile', 'friends')
  await verifyDirectory(a, false)
  await verifyDirectory(b, true)
  await db.userFollow.createMany({ data: [
    { appId: a.appId, followerId: a.viewer, followingId: a.peer },
    { appId: a.appId, followerId: a.peer, followingId: a.viewer },
  ] })
  await verifyDirectory(a, true)
  assert.equal((await a.get('users/me/followers')).meta.total, 1)
  await a.feature('profile', 'self')
  await verifyDirectory(a, false)
  assert.equal((await a.get('users/me/followers')).meta.total, 0)
  assert.equal((await a.get('users?q=Viewer')).meta.total, 1)
  await a.feature('profile', 'all')
  const own = await a.get('users/me')
  assert.equal(own.data.id, a.viewer)
  await a.feature('social', 'request', false)
  await a.get('users', 403)
  assert.equal((await a.get('search?q=Peer')).meta.totals.people, 0)
  await verifyDirectory(b, true)
  await a.feature('social', 'request')
  assert.equal((await a.get('users/me/followers')).meta.total, 1)

  await t.test('关注流和综合搜索按内容类型隔离，不混入活动和地点', async () => {
    await db.appFeature.create({ data: { appId: a.appId, key: 'feeds', enabled: true, config: { value: 'on' } } })
    await db.discoverItem.createMany({
      data: ['geo_place', 'event', 'activity', 'post'].map(kind => ({
        appId: a.appId, ownerId: a.peer, title: 'Sample', kind, status: 'published', tags: [], attributes: {},
      })),
    })
    const list = await a.get('discover?feed=following')
    assert.equal(list.meta.total, 1)
    assert.equal(list.data[0].kind, 'post')
    const search = await a.get('search?q=Sample&type=discover')
    assert.equal(search.meta.total, 1)
    assert.equal(search.data.discover[0].kind, 'post')
    assert.equal((await b.get('search?q=Sample')).meta.total, 0)
  })

  const where = { appId_key: { appId: a.appId, key: 'room_runtime' } }
  await db.appSetting.create({ data: { ...where.appId_key, updatedAt: new Date(1000), value: { future: { mode: 'keep' } } } })
  const old = await db.appSetting.findUniqueOrThrow({ where })
  const save = () => db.$transaction(tx => businessChange(tx, a.appId, 'rooms', 'roomRuntime', {
    runtimeVersion: old.updatedAt.toISOString(),
  }))
  await save()
  assert.equal((await a.get('rooms')).meta.showPractice, undefined)
  assert.deepEqual((await db.appSetting.findUniqueOrThrow({ where })).value,
    { future: { mode: 'keep' }, rtcEnabled: false })
  await assert.rejects(save, /配置已修改|配置已变化/)
  assert.deepEqual((await b.get('bootstrap')).data, baseline)
  assert.equal(await db.appSetting.count({ where: { appId: b.appId } }), 0)
})
