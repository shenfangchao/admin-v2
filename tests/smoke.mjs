import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { settings } from '../dist/config.js'
import { hashPassword, token } from '../dist/auth.js'

const cfg = settings()
assert.equal(cfg.dbName, 'admin_v2_test')
const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
const email = token().toLowerCase() + '@smoke.test'
const password = token()
const publicId = 'smoke-' + token().slice(0, 12)
const origin = 'http://127.0.0.1:33201'
const dir = mkdtempSync(resolve('.local/smoke-'))
let key
let cookie
let version
let csrf
async function post(path, fields) {
  return fetch(origin + path, {
    method: 'POST',
    redirect: 'manual',
    headers: { origin, cookie },
    body: new URLSearchParams(fields),
  })
}

async function verify(cwd, command) {
  const child = spawn('npm', command, {
    cwd,
    detached: true,
    stdio: 'inherit',
    env: {
      ...process.env,
      PORT: '33201',
      HOST: '127.0.0.1',
      PUBLIC_ORIGIN: origin,
      NODE_ENV: 'test',
      DATABASE_URL: cfg.databaseUrl,
    },
  })
  const closed = once(child, 'exit')
  try {
    let ready = false
    for (let attempt = 0; attempt < 80; attempt++) {
      await delay(150)
      if (child.exitCode !== null) throw new Error('启动失败')
      const res = await fetch(origin + '/health/ready').catch(() => null)
      if (res?.ok) {
        ready = true
        break
      }
    }
    assert.ok(ready)
    assert.ok((await fetch(origin + '/assets/main.css')).ok)
    const login = await fetch(origin + '/admin/')
    assert.ok((await login.text()).includes('管理员登录'))
    if (!key) {
      cookie = login.headers.getSetCookie()[0].split(';')[0]
      const result = await post('/admin/login', { csrf: cookie.split('=')[1], email, password })
      assert.equal(result.status, 303)
      cookie = result.headers
        .getSetCookie()
        .find((row) => row.startsWith('sid='))
        .split(';')[0]
      const page = await (await fetch(origin + '/admin/apps', { headers: { cookie } })).text()
      csrf = page.match(/name="csrf" value="([^"]+)"/)[1]
      version = page.match(/name="version" value="(\d+)"/)[1]
      const created = await post('/admin/apps', {
        csrf,
        version,
        name: 'Smoke',
        publicId,
        locale: 'en',
        features: 'profile',
      })
      assert.equal(created.status, 201)
      key = (await created.text()).match(/<code>(v2_[^<]+)<\/code>/)[1]
    }
    const page = await (await fetch(origin + '/admin/apps', { headers: { cookie } })).text()
    assert.ok(page.includes(publicId) && !page.includes(key))
    for (const path of ['settings', 'navigation', 'members', 'audit', 'modules/profile', 'manage/profile']) {
      const panel = await fetch(origin + '/admin/' + path, { headers: { cookie }, redirect: 'manual' })
      assert.equal(panel.status, 200, path)
    }
    const config = await fetch(origin + '/api/v2/bootstrap', {
      headers: { 'x-app-id': publicId, 'x-app-key': key },
    })
    assert.equal(config.status, 200)
    assert.deepEqual((await config.json()).data.features, ['profile'])
    console.log('后台、会话、静态资源和 bootstrap 验证通过')
  } finally {
    if (child.exitCode === null) process.kill(-child.pid, 'SIGTERM')
    await closed
    await delay(250)
    await assert.rejects(fetch(origin + '/health/live'))
  }
}

try {
  await assert.rejects(fetch(origin + '/health/live'))
  await db.admin.create({ data: { email, passwordHash: await hashPassword(password), role: 'PLATFORM' } })
  execFileSync('tar', ['-xzf', '.local/admin-v2.tar.gz', '-C', dir])
  await verify(process.cwd(), ['run', 'dev'])
  await verify(dir, ['start'])
} finally {
  await db.$disconnect()
  rmSync(dir, { recursive: true, force: true })
}
