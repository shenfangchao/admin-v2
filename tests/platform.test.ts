import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { buildApp } from '../src/app.js'
import { settings } from '../src/config.js'
import { hashPassword, token } from '../src/auth.js'

const cfg = settings()
assert.equal(cfg.dbName, 'admin_v2_test')

test('验证环境与数据库绑定', () => {
  const old = process.env.DATABASE_URL
  try {
    process.env.DATABASE_URL = 'mysql://root@127.0.0.1:3306/admin_v2_dev'
    assert.throws(() => settings())
  } finally {
    process.env.DATABASE_URL = old
  }
})

test('管理表单、应用权限、会话与客户端凭证隔离', async (t) => {
  const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
  const app = await buildApp(cfg, db)
  t.after(() => app.close())
  const prefix = 'test-' + token().slice(0, 10)
  const email = prefix + '@example.com'
  const password = token()
  const passwordHash = await hashPassword(password)
  await db.admin.create({ data: { email, passwordHash, role: 'PLATFORM' } })
  const member = await db.admin.create({ data: { email: 'viewer' + email, passwordHash } })
  const headers = { origin: cfg.origin, 'content-type': 'application/x-www-form-urlencoded' }
  function submit(url: string, cookie: string, values: Record<string, string>) {
    return app.inject({
      method: 'POST',
      url,
      headers: { ...headers, cookie },
      payload: new URLSearchParams(values).toString(),
    })
  }
  async function login(address: string) {
    const login = await app.inject('/admin/login')
    assert.equal(login.statusCode, 200)
    const nonce = login.cookies[0].value
    const response = await submit('/admin/login', 'loginNonce=' + nonce, {
      email: address,
      password,
      csrf: nonce,
    })
    assert.equal(response.statusCode, 303, response.body)
    return 'sid=' + response.cookies.find((c) => c.name === 'sid')!.value
  }
  async function page(cookie: string) {
    const res = await app.inject({ url: '/admin/apps', headers: { cookie } })
    assert.equal(res.statusCode, 200, res.body)
    return {
      html: res.body,
      csrf: res.body.match(/name="csrf" value="([^"]+)"/)![1],
      version: res.body.match(/name="version" value="(\d+)"/)?.[1] ?? '',
    }
  }
  const sid = await login(email)
  const first = await page(sid)
  assert.equal((await app.inject('/admin/apps')).statusCode, 303)
  assert.equal((await app.inject('/health/ready')).statusCode, 200)
  assert.equal((await app.inject('/assets/main.css')).statusCode, 200)
  assert.equal((await app.inject({ url: '/api/v2/bootstrap', headers: { cookie: sid } })).statusCode, 401)
  const form = {
    name: '<A>',
    publicId: prefix + 'a',
    locale: 'en',
    features: 'places',
    csrf: first.csrf,
    version: first.version,
  }
  assert.equal((await submit('/admin/apps', sid, { ...form, csrf: 'invalid' })).statusCode, 403)
  assert.equal(
    (
      await app.inject({
        url: '/admin/apps',
        method: 'POST',
        headers: { ...headers, origin: 'https://other.invalid', cookie: sid },
        payload: new URLSearchParams(form).toString(),
      })
    ).statusCode,
    403,
  )
  const created = await submit('/admin/apps', sid, form)
  assert.equal(created.statusCode, 201, created.body)
  const key = created.body.match(/<code>(v2_[^<]+)<\/code>/)![1]
  const second = await page(sid)
  assert.ok(!second.html.includes(key))
  assert.ok(second.html.includes('&lt;A&gt;'))
  const b = { ...form, name: 'B', publicId: prefix + 'b' }
  assert.equal((await submit('/admin/apps', sid, b)).statusCode, 409)
  assert.equal((await submit('/admin/apps', sid, { ...form, version: second.version })).statusCode, 409)
  assert.equal((await submit('/admin/apps', sid, { ...b, version: second.version })).statusCode, 201)
  const aRow = await db.app.findUniqueOrThrow({ where: { publicId: form.publicId } })
  const bRow = await db.app.findUniqueOrThrow({ where: { publicId: b.publicId } })
  const current = await page(sid)
  const select = '/admin/apps/' + aRow.id + '/select'
  assert.equal((await submit(select, sid, { csrf: current.csrf, version: current.version })).statusCode, 303)
  const bootstrap = (id: string) =>
    app.inject({ url: '/api/v2/bootstrap', headers: { 'x-app-id': id, 'x-app-key': key } })
  const config = await bootstrap(form.publicId)
  assert.equal(config.statusCode, 200)
  assert.deepEqual(config.json().data.features, ['places'])
  assert.equal((await bootstrap(b.publicId)).statusCode, 403)
  await db.membership.create({ data: { adminId: member.id, appId: aRow.id } })
  const viewer = await login(member.email)
  const list = await page(viewer)
  assert.ok(list.html.includes(form.publicId) && !list.html.includes(b.publicId))
  assert.equal(
    (await submit('/admin/apps/' + bRow.id + '/select', viewer, { csrf: list.csrf, version: list.version }))
      .statusCode,
    404,
  )
  assert.equal(
    (await submit('/admin/apps', viewer, { ...form, csrf: list.csrf, version: list.version })).statusCode,
    403,
  )
  await db.appKey.updateMany({ where: { appId: aRow.id }, data: { revokedAt: new Date() } })
  assert.equal((await bootstrap(form.publicId)).statusCode, 403)
  assert.equal((await submit('/admin/logout', sid, { csrf: first.csrf })).statusCode, 303)
  assert.equal((await app.inject({ url: '/admin/apps', headers: { cookie: sid } })).statusCode, 303)
  assert.equal(await db.auditLog.count({ where: { appId: aRow.id } }), 2)
})

test('数据库不可用时区分存活和就绪', async (t) => {
  const url = new URL(cfg.databaseUrl)
  url.port = '1'
  const app = await buildApp({ ...cfg, databaseUrl: url.href })
  t.after(() => app.close())
  assert.equal((await app.inject('/health/live')).statusCode, 200)
  assert.equal((await app.inject('/health/ready')).statusCode, 503)
})
