import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { settings } from '../src/config.js'
import { buildApp } from '../src/app.js'
import { token, digest, hashPassword } from '../src/auth.js'

const cfg = settings()
assert.equal(cfg.dbName, 'admin_v2_test')
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)

test('第四阶段跨应用账号、引导、共享媒体、协议、工单与会话撤销', async (t) => {
  const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
  const app = await buildApp(cfg, db)
  t.after(() => app.close())
  const password = token(),
    sid = token()
  async function tenant() {
    const key = token(),
      publicId = token().slice(0, 16)
    const app = await db.app.create({
      data: {
        name: '测试',
        publicId,
        locale: 'zh-CN',
        keys: { create: { keyHash: digest(key), prefix: key.slice(0, 6) } },
        features: {
          create: ['profile', 'phoneLogin', 'policy', 'media', 'moderation'].map((key) => ({
            key,
            enabled: true,
            config: {},
          })),
        },
      },
    })
    return { id: app.id, headers: { 'x-app-key': key, 'x-app-id': publicId } }
  }
  const a = await tenant(),
    b = await tenant()
  const admin = await db.admin.create({
    data: { email: token() + '@example.test', role: 'PLATFORM', passwordHash: await hashPassword(password) },
  })
  await db.adminSession.create({
    data: { adminId: admin.id, appId: a.id, hash: digest(sid), expiresAt: new Date(Date.now() + 600000) },
  })
  const form = { csrf: digest('csrf:' + sid), appId: a.id, revision: '1', version: '1' }
  const adminHeaders = { cookie: 'sid=' + sid, origin: cfg.origin }
  async function post(key: string, body: Record<string, string>, status = 303) {
    const res = await app.inject({
      method: 'POST',
      url: '/admin/manage/' + key,
      headers: { ...adminHeaders, 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ ...form, ...body }).toString(),
    })
    assert.equal(res.statusCode, status, key + ' ' + body.action)
  }
  async function api(
    path: string,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    payload?: object,
    access = '',
    status = 200,
    tenant = a,
  ) {
    const res = await app.inject({
      method,
      url: '/api/v2/' + path,
      payload,
      headers: { ...tenant.headers, ...(access ? { authorization: 'Bearer ' + access } : {}) },
    })
    assert.equal(res.statusCode, status, path + ' ' + res.statusCode)
    return res.json().data
  }
  const data = { email: 'someone@example.com', displayName: 'Test', password }
  const u = await api('auth/register', 'POST', data, '', 201)
  const other = await api('auth/register', 'POST', data, '', 201, b)
  assert.notEqual(u.user.id, other.user.id)
  await api('auth/register', 'POST', data, '', 409)
  await api('users/me', 'GET', undefined, u.accessToken, 401, b)
  assert.equal(
    (await app.inject({ url: '/api/v2/users/me', headers: { ...a.headers, ...adminHeaders } })).statusCode,
    401,
  )
  assert.equal(
    (
      await app.inject({
        url: '/admin/manage/profile',
        headers: { authorization: 'Bearer ' + u.accessToken },
      })
    ).statusCode,
    303,
  )
  const login = await api('auth/login', 'POST', data)
  const refresh = await api('auth/refresh', 'POST', { refreshToken: login.refreshToken })
  await api('auth/refresh', 'POST', { refreshToken: login.refreshToken }, '', 401)
  await api('users/me', 'GET', undefined, login.accessToken, 401)
  await api('auth/logout', 'POST', {}, refresh.accessToken)
  await api('users/me', 'GET', undefined, refresh.accessToken, 401)
  await api('auth/refresh', 'POST', { refreshToken: refresh.refreshToken }, '', 401)
  const phone = await api('auth/register', 'POST', { phoneNumber: '+86 138-0000-0001', password }, '', 201)
  await api('auth/login', 'POST', { phoneNumber: '008613800000001', password })
  await post('profile', {
    action: 'signup',
    configVersion: '0',
    registration: 'on',
    email: 'on',
    tags: '旅行,运动',
    minInterests: '1',
    gender: 'on',
  })
  await api('onboarding/draft', 'POST', { revision: 0, gender: 'X' }, u.accessToken)
  await api('onboarding/draft', 'POST', { revision: 0 }, u.accessToken, 409)
  await api('onboarding/complete', 'POST', { revision: 1 }, u.accessToken, 422)
  const complete = { revision: 1, interestIds: ['旅行'], displayName: '新名字' }
  await api('onboarding/complete', 'POST', complete, u.accessToken)
  assert.equal((await api('onboarding/complete', 'POST', complete, u.accessToken)).revision, 2)
  await post('policy', {
    action: 'publish',
    documentVersion: '0',
    locale: 'zh-CN',
    privacyPolicy: '隐私',
    userAgreement: '条款',
  })
  await api('legal-documents/accept', 'POST', { revision: 1 }, u.accessToken)
  assert.equal((await api('legal-documents', 'GET', undefined, u.accessToken)).needsAcceptance, false)
  await api('legal-documents', 'GET', undefined, '', 404, b)
  await api(
    'reports',
    'POST',
    { targetType: 'user', targetId: other.user.id, reason: 'test' },
    u.accessToken,
    404,
  )
  const ticket = await api(
    'reports',
    'POST',
    { targetType: 'user', targetId: phone.user.id, reason: 'test' },
    u.accessToken,
    201,
  )
  const row = await db.ticket.findUniqueOrThrow({ where: { id: ticket.id } })
  await post('moderation', {
    action: 'resolved',
    id: ticket.id,
    result: '已核实',
    updatedAt: row.updatedAt.toISOString(),
  })
  assert.equal((await api('reports', 'GET', undefined, u.accessToken))[0].status, 'resolved')
  await api('feedback', 'POST', { content: '反馈' }, u.accessToken, 201)
  await api('feedback', 'POST', { content: 'anonymous' }, '', 401)
  await t.test('按应用配置客服及举报，合并分页历史只对提交人可见', async () => {
    const topics = ['Account', 'Purchase', 'Something else']
    const reasons = ['Harassment', 'Objectionable content', 'Hate or threats', 'Spam or impersonation', 'Underage user']
    const settings = {
      action: 'supportOptions', topics: topics.join('\n'), reasons: reasons.join('\n'),
      optionsVersion: 'new', userOnly: 'on', detailLimit: '500',
    }
    await post('moderation', { ...settings, topics: 'Account\nAccount' }, 422)
    await post('moderation', settings)
    await post('moderation', settings, 409)
    const options = await api('reports/options', 'GET', undefined, u.accessToken)
    assert.deepEqual(options.topics, topics)
    assert.deepEqual(options.reasons, reasons)
    assert.equal(options.userOnly, true)
    assert.equal((await api('reports/options', 'GET', undefined, other.accessToken, 200, b)).userOnly, false)
    await api('reports/history', 'GET', undefined, '', 401)
    await api('reports/history?page=1.5', 'GET', undefined, u.accessToken, 422)
    await api('feedback', 'POST', { content: 'missing topic' }, u.accessToken, 422)
    await api('feedback', 'POST', { topic: 'unknown' }, u.accessToken, 422)
    await api('feedback', 'POST', { topic: 'Account', content: '🌟'.repeat(251) }, u.accessToken, 422)
    for (const topic of topics)
      await api('feedback', 'POST', { topic, contact: 'private' }, u.accessToken, 201)
    const report = { targetType: 'user', targetId: phone.user.id, reason: 'Harassment' }
    await api('reports', 'POST', { ...report, reason: 'other' }, u.accessToken, 422)
    await api('reports', 'POST', { ...report, targetType: 'room' }, u.accessToken, 422)
    await api('reports', 'POST', { ...report, targetId: u.user.id }, u.accessToken, 404)
    for (const reason of reasons)
      await api('reports', 'POST', { ...report, reason, detail: '🌟'.repeat(250) }, u.accessToken, 201)
    const history = await api('reports/history', 'GET', undefined, u.accessToken)
    assert.equal(history.length, 10)
    assert.equal(history.find((item: any) => item.id === ticket.id).result, '已核实')
    assert.equal(history.find((item: any) => item.topic === 'Purchase').detail, '')
    assert.ok(history.every((item: any) => !('contact' in item) && !('reporterId' in item)))
    assert.equal((await api('reports', 'GET', undefined, u.accessToken)).length, 6)
    assert.deepEqual(await api('reports/history', 'GET', undefined, phone.accessToken), [])
    const page = await app.inject({
      url: '/api/v2/reports/history?page=2&pageSize=3',
      headers: { ...a.headers, authorization: 'Bearer ' + u.accessToken },
    })
    assert.equal(page.json().meta.total, 10)
    assert.equal(page.json().meta.totalPages, 4)
    assert.deepEqual(page.json().data, history.slice(3, 6))
    await api('reports', 'POST', { ...report, targetId: u.user.id }, phone.accessToken, 201)
  })
  async function upload(access: string, bytes: Buffer = image) {
    const f = new FormData()
    if (!access)
      for (const [key, value] of Object.entries({ ...form, action: 'upload' })) f.append(key, value)
    f.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'file.png')
    const request = new Request('http://localhost', { method: 'POST', body: f })
    return app.inject({
      method: 'POST',
      url: access ? '/api/v2/media/upload' : '/admin/manage/media',
      headers: {
        'content-type': request.headers.get('content-type')!,
        ...(access ? { ...a.headers, authorization: 'Bearer ' + access } : adminHeaders),
      },
      payload: Buffer.from(await request.arrayBuffer()),
    })
  }
  const uploaded = await upload(u.accessToken)
  assert.equal(uploaded.statusCode, 201)
  const file = uploaded.json().data
  assert.equal((await upload(u.accessToken, Buffer.from('not an image'))).statusCode, 415)
  assert.equal((await upload('')).statusCode, 303)
  const shared = await db.media.findFirstOrThrow({ where: { appId: a.id, shared: true } })
  assert.equal(await db.mediaBlob.count({ where: { appId: a.id } }), 1)
  await api('media/' + file.id, 'GET', undefined, phone.accessToken, 404)
  await api('media/' + file.id, 'DELETE', undefined, phone.accessToken, 404)
  await api('media/' + shared.id, 'GET', undefined, other.accessToken, 404, b)
  const stream = (range: string) =>
    app.inject({
      url: '/api/v2/media/' + shared.id + '/content',
      headers: { ...a.headers, range, authorization: 'Bearer ' + phone.accessToken },
    })
  const partial = await stream('bytes=0-5')
  assert.equal(partial.statusCode, 206)
  assert.deepEqual(partial.rawPayload, image.subarray(0, 6))
  assert.equal((await stream('bytes=999-')).statusCode, 416)
  await api('users/me', 'PATCH', { unreadBadges: 'false' }, u.accessToken, 422)
  await api('users/me', 'PATCH', { unreadBadges: false }, u.accessToken)
  assert.equal((await api('users/me', 'GET', undefined, u.accessToken)).unreadBadges, false)
  await api('users/me', 'PATCH', { avatarId: file.id }, u.accessToken)
  await api('media/' + file.id, 'DELETE', undefined, u.accessToken, 409)
  await api('users/me', 'PATCH', { avatarId: shared.id }, phone.accessToken)
  for (const key of ['profile', 'policy', 'media', 'moderation']) {
    const page = await app.inject({ url: '/admin/manage/' + key, headers: adminHeaders })
    assert.equal(page.statusCode, 200, key)
  }
  await api('users/me', 'DELETE', { confirm: true }, u.accessToken)
  await api('users/me', 'GET', undefined, u.accessToken, 401)
  assert.equal((await stream('bytes=-8')).statusCode, 206)
  assert.equal(await db.ticket.count({ where: { appId: a.id, reporterId: u.user.id } }), 0)
  const remaining = await api('reports/history', 'GET', undefined, phone.accessToken)
  assert.equal(remaining.length, 1)
  assert.equal(remaining[0].targetId, null)
  assert.equal(await db.identity.count({ where: { userId: u.user.id } }), 0)
  const record = await db.user.findUniqueOrThrow({ where: { id: phone.user.id } })
  await post('profile', { action: 'suspend', id: record.id, updatedAt: record.updatedAt.toISOString() })
  await api('users/me', 'GET', undefined, phone.accessToken, 401)
  await api('auth/refresh', 'POST', { refreshToken: phone.refreshToken }, '', 401)
  await api('users/me', 'GET', undefined, other.accessToken, 200, b)
  await db.appFeature.update({
    where: { appId_key: { appId: a.id, key: 'phoneLogin' } },
    data: { config: { value: 'sms' } },
  })
  const phoneNumber = '+8613800000002'
  const { code } = await api('auth/phone/send-code', 'POST', { phoneNumber })
  await api('auth/register', 'POST', { phoneNumber, code }, '', 201)
  await api('auth/login', 'POST', { phoneNumber, code }, '', 401)
})
