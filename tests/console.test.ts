import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { buildApp } from '../src/app.js'
import { settings } from '../src/config.js'
import { token, hashPassword, digest } from '../src/auth.js'
import { navigation } from '../src/catalog.js'

const cfg = settings()
assert.equal(cfg.dbName, 'admin_v2_test')

test('跨应用配置、菜单、并发发布及授权即时生效', async (t) => {
  const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
  const server = await buildApp(cfg, db)
  t.after(() => server.close())
  const password = token()
  const actor = await db.admin.create({
    data: { role: 'PLATFORM', email: token() + '@example.test', passwordHash: await hashPassword(password) },
  })
  async function session(adminId: string) {
    const sid = token()
    await db.adminSession.create({
      data: { adminId, hash: digest(sid), expiresAt: new Date(Date.now() + 600000) },
    })
    const headers = { origin: cfg.origin, cookie: 'sid=' + sid }
    return {
      get: (url: string) => server.inject({ url, headers }),
      post: (url: string, fields: Record<string, string | string[]>) => {
        const payload = new URLSearchParams({ csrf: digest('csrf:' + sid) })
        for (const [k, v] of Object.entries(fields)) for (const value of [v].flat()) payload.append(k, value)
        return server.inject({
          url,
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/x-www-form-urlencoded' },
          payload: payload.toString(),
        })
      },
    }
  }
  const operator = await session(actor.id)
  const id = 'console-' + token().slice(0, 10)
  const initial = { name: 'Demo', publicId: id, locale: 'en', features: ['places', 'profile'], version: '1' }
  const first = await operator.post('/admin/apps', initial)
  assert.equal(first.statusCode, 201)
  const key = first.body.match(/<code>(v2_[^<]+)<\/code>/)![1]
  const { id: appId } = await db.app.findUniqueOrThrow({ where: { publicId: id } })
  const current = { appId, version: '2', revision: '1' }
  const client = (url = '/api/v2/bootstrap') =>
    server.inject({ url, headers: { 'x-app-id': id, 'x-app-key': key } })
  for (const name of ['dashboard', 'settings', 'navigation', 'audit', 'members', 'modules/profile']) {
    const res = await operator.get('/admin/' + name)
    assert.equal(res.statusCode, 200, name)
  }
  await t.test('按应用勾选游客能力，拒绝未知权限，允许清空', async () => {
    const path = '/admin/modules/profile'
    const page = await operator.get(path)
    assert.match(page.body, /value="places.list"/)
    const form = { ...current, action: 'options', optionVersion: 'new', guestPreview: 'on',
      guestPermissionForm: '1', recordings: 'on', voiceIntro: 'on' }
    for (const key of ['future.publish', 'rooms.join', 'users.favorite']) {
      assert.equal((await operator.post(path, { ...form, guestPermissions: key })).statusCode, 422)
    }
    const guestPermissions = ['places.list', 'places.detail']
    assert.equal((await operator.post(path, { ...form, guestPermissions })).statusCode, 303)
    assert.deepEqual((await client()).json().data.options.guestPermissions, guestPermissions)
    const reload = await operator.get(path)
    assert.match(reload.body, /value="places.list" checked/)
    const optionVersion = reload.body.match(/name="optionVersion" value="([^"]+)"/)![1]
    assert.equal((await operator.post(path, { ...form, optionVersion })).statusCode, 303)
    assert.deepEqual((await client()).json().data.options.guestPermissions, [])
  })
  await t.test('语聊房管理仅保留实时语音配置', async () => {
    const where = { appId_key: { appId, key: 'rooms' } }
    await db.appFeature.update({ where, data: { enabled: true } })
    const page = '/admin/manage/rooms'
    const form = await operator.get(page)
    assert.equal(form.statusCode, 200)
    assert.match(form.body, /name="rtcEnabled"/)
    assert.doesNotMatch(form.body, /practiceVersion|练习房/)
    assert.equal(await db.appSetting.count({ where: { appId, key: 'room_runtime' } }), 0)
    await db.appFeature.update({ where, data: { enabled: false } })
  })
  // 目标记录和唯一隐藏状态都在第三页，筛选后应能直接命中。
  await db.discoverItem.createMany({
    data: Array.from({ length: 25 }, (_, i) => ({
      appId,
      kind: 'geo_place',
      tags: [],
      attributes: {},
      title: i === 24 ? '远端_地点' : '公园' + i,
      status: i === 24 ? 'hidden' : 'published',
      createdAt: new Date(Date.now() - i * 1000),
    })),
  })
  const url = '/admin/manage/places?pageSize=10'
  const places = async (query: string) => {
    const result = await operator.get(url + query)
    assert.equal(result.statusCode, 200)
    return result.body
  }
  const firstPage = await places('')
  assert.match(firstPage, /共 25 条 · 第 1 \/ 3 页/)
  assert.doesNotMatch(firstPage, /远端_地点/)
  assert.match(firstPage, /option value="hidden"/)
  const match = await places('&q=' + encodeURIComponent('远端_') + '&status=hidden')
  assert.match(match, /远端_地点/)
  assert.match(match, /共 1 条 · 第 1 \/ 1 页/)
  assert.match(await places('&q=%25'), /共 0 条/)
  const lastPage = await places('&page=9999&status=published')
  assert.match(lastPage, /共 24 条 · 第 3 \/ 3 页/)
  assert.match(lastPage, /status=published&amp;pageSize=10&amp;page=2/)
  assert.doesNotMatch(lastPage, /远端_地点/)
  const user = await db.user.create({ data: { appId, displayName: 'Test' } })
  const place = await db.discoverItem.findFirstOrThrow({ where: { appId } })
  await db.comment.createMany({
    data: Array.from({ length: 22 }, (_, i) => ({
      appId,
      discoverItemId: place.id,
      authorId: user.id,
      attributes: {},
      body: i === 21 ? 'needle' : 'text',
      createdAt: new Date(Date.now() - i * 1000),
    })),
  })
  const popup = await places('&page=2&table=comments&subSize=10&subQ=needle')
  assert.match(popup, /共 25 条 · 第 2 \/ 3 页/)
  assert.match(popup, /共 1 条 · 第 1 \/ 1 页/)
  assert.match(popup, /<td>needle<\/td>/)
  assert.match(await places('&table=comments&subSize=10&subPage=3'), /共 22 条 · 第 3 \/ 3 页/)
  assert.match((await operator.get('/admin/audit?q=' + encodeURIComponent('创建应用'))).body, /共 1 条/)
  assert.match((await operator.get('/admin/navigation?q=profile')).body, /name="label_profile"/)
  assert.equal(
    (await operator.post('/admin/settings', { ...initial, ...current, features: ['groups', 'groupFee'] }))
      .statusCode,
    422,
  )
  assert.equal(
    (await operator.post('/admin/settings', { ...initial, ...current, features: 'unknown' })).statusCode,
    422,
  )
  const directKey = { appId_key: { appId, key: 'direct' } }
  const extension = { flags: ['a', 'b'], limit: 0, future: { allow: false } }
  await db.appFeature.update({ where: directKey, data: { config: { value: 'friends', ...extension } } })
  await db.appFeature.update({
    where: { appId_key: { appId, key: 'places' } },
    data: { config: { value: 'all', ...extension } },
  })
  assert.equal((await operator.post('/admin/settings', { ...initial, ...current, features: ['profile', 'calls'] })).statusCode, 422)
  const data = { ...initial, ...current, features: ['profile', 'direct', 'bottles'] }
  const answers = await Promise.all([
    operator.post('/admin/settings', data),
    operator.post('/admin/settings', data),
  ])
  assert.deepEqual(answers.map((r) => r.statusCode).sort(), [303, 409])
  assert.equal((await operator.get('/admin/modules/places')).statusCode, 404)
  assert.equal((await client('/api/v2/features/places')).statusCode, 403)
  assert.deepEqual((await client()).json().data.features, ['bottles', 'direct', 'profile'])
  assert.equal((await client()).json().data.revision, 2)
  const menu: Record<string, string> = {}
  for (const row of navigation(null)) {
    menu['order_' + row.key] = String(row.order)
    menu['label_' + row.key] = row.label
    menu['group_' + row.key] = row.group
  }
  Object.assign(menu, {
    label_direct: '联系用户',
    group_direct: '常用入口',
    order_direct: '0',
    hide_profile: 'yes',
  })
  assert.equal(
    (await operator.post('/admin/navigation', { ...current, revision: '2', ...menu })).statusCode,
    303,
  )
  const html = (await operator.get('/admin/apps')).body
  assert.ok(html.includes('常用入口') && html.includes('联系用户'))
  assert.ok(!html.includes('href="/admin/modules/profile"'))
  assert.equal((await operator.get('/admin/modules/profile')).statusCode, 200)
  assert.equal((await client('/api/v2/features/profile')).statusCode, 200)

  const email = (token() + '@member.test').toLowerCase()
  const add = {
    ...current,
    memberVersion: 'new',
    revision: '3',
    email,
    password: token(),
    confirmPassword: password,
    role: 'operator',
    scope: 'custom',
    modules: 'direct',
  }
  assert.equal(
    (await operator.post('/admin/members', { ...add, confirmPassword: 'invalid' })).statusCode,
    403,
  )
  assert.equal((await operator.post('/admin/members', add)).statusCode, 303)
  const member = await db.admin.findUniqueOrThrow({ where: { email } })
  const editor = await session(member.id)
  assert.equal((await editor.post('/admin/apps/' + appId + '/select', { version: '1' })).statusCode, 303)
  assert.match((await editor.get('/admin/apps?q=direct')).body, /共 1 条/)
  assert.match((await editor.get('/admin/apps?q=profile')).body, /共 0 条/)
  assert.match((await operator.get('/admin/members?status=operator&q=direct')).body, /共 1 条/)
  assert.equal((await editor.get('/admin/modules/profile')).statusCode, 404)
  assert.equal((await editor.get('/admin/manage/inbox')).statusCode, 404)
  assert.equal((await editor.get('/admin/audit')).statusCode, 403)
  assert.equal((await editor.post('/admin/members', add)).statusCode, 403)
  assert.equal(
    (await editor.post('/admin/navigation', { ...current, revision: '3', reset: 'yes' })).statusCode,
    403,
  )
  const update = { ...current, revision: '3', value: 'all' }
  assert.equal((await editor.post('/admin/modules/direct', update)).statusCode, 422)
  update.value = 'friends'
  assert.equal((await editor.post('/admin/modules/direct', update)).statusCode, 303)
  assert.equal((await client()).json().data.rules.direct, 'friends')
  assert.deepEqual((await db.appFeature.findUniqueOrThrow({ where: directKey })).config, { value: 'friends', ...extension })
  const disabled = await db.appFeature.findUniqueOrThrow({ where: { appId_key: { appId, key: 'places' } } })
  assert.equal(disabled.enabled, false)
  assert.deepEqual(disabled.config, { value: 'all', ...extension })
  async function memberVersion() {
    const page = await operator.get('/admin/members')
    return page.body.match(/name="memberVersion" value="([a-f0-9]{64})"/)![1]
  }
  const edit = { ...add, memberVersion: await memberVersion(), password: '', revision: '4', role: 'viewer' }
  assert.equal((await operator.post('/admin/members', edit)).statusCode, 303)
  assert.equal((await editor.post('/admin/modules/direct', { ...update, revision: '4' })).statusCode, 403)
  assert.equal((await operator.post('/admin/members', { ...edit, role: 'remove' })).statusCode, 409)
  assert.equal(
    (await operator.post('/admin/members', { ...edit, memberVersion: await memberVersion(), role: 'owner' }))
      .statusCode,
    303,
  )
  assert.equal((await editor.get('/admin/settings')).statusCode, 200)
  assert.equal((await editor.get('/admin/members')).statusCode, 403)
  assert.equal((await editor.get('/admin/modules/profile')).statusCode, 200)
  assert.equal(
    (await operator.post('/admin/members', { ...edit, memberVersion: await memberVersion(), role: 'remove' }))
      .statusCode,
    303,
  )
  assert.ok(!(await editor.get('/admin/apps')).body.includes(id))
  const logs = await db.auditLog.findMany({ where: { appId } })
  assert.equal(logs.filter((l) => l.action === 'members.update').length, 4)
  for (const secret of [password, add.password, key]) assert.ok(!JSON.stringify(logs).includes(secret))
  assert.equal(await db.appConfigRevision.count({ where: { appId } }), 4)
  assert.equal(
    (await operator.post('/admin/navigation', { ...current, revision: '4', reset: 'yes' })).statusCode,
    303,
  )
  assert.ok(!(await operator.get('/admin/dashboard')).body.includes('常用入口'))
  const other = await operator.post('/admin/apps', { ...initial, publicId: id + 'b', version: '2' })
  assert.equal(other.statusCode, 201)
  assert.ok(!(await operator.get('/admin/dashboard')).body.includes('常用入口'))
  assert.equal((await operator.post('/admin/settings', { ...data, version: '3' })).statusCode, 409)
  assert.equal((await client()).json().data.revision, 5)
})
