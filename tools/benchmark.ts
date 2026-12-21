import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { PrismaClient } from '@prisma/client'
import { settings } from '../src/config.js'
import { buildApp } from '../src/app.js'
import { token, digest } from '../src/auth.js'

const cfg = settings()
assert.equal(cfg.dbName, 'admin_v2_test')
const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl, log: [{ level: 'query', emit: 'event' }] })
const queries: number[] = []
db.$on('query', (event) => queries.push(event.duration))
const app = await buildApp(cfg, db)
const sockets: WebSocket[] = []
const base = await app.listen({ host: '127.0.0.1', port: 0 })
try {
  const key = token(),
    publicId = token().slice(0, 14)
  const { id: appId } = await db.app.create({
    data: {
      name: '基准测试',
      publicId,
      locale: 'zh-CN',
      keys: { create: { keyHash: digest(key), prefix: key.slice(0, 6) } },
      features: {
        create: ['profile', 'places', 'social', 'groups', 'direct', 'wallet', 'realtime'].map((key) => ({
          key,
          enabled: true,
          config: {},
        })),
      },
    },
  })
  const headers: Record<string, string> = { 'x-app-id': publicId, 'x-app-key': key }
  async function request(path: string, body?: object) {
    const response = await fetch(base + '/api/v2/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
    assert.equal(response.status, 200 + Number(path === 'auth/register'), path)
    return (await response.json()).data
  }
  const login = await request('auth/register', {
    email: 'test@example.org',
    displayName: '基准测试',
    password: token(),
  })
  headers.authorization = 'Bearer ' + login.accessToken
  for (let i = 0; i < 4; i++) {
    const ticket = await request('realtime/ticket', { deviceId: 'device' + i })
    const ws = new WebSocket(base.replace('http', 'ws') + ticket.path, 'rt.' + ticket.ticket)
    sockets.push(ws)
    await once(ws, 'open')
  }
  await db.discoverItem.createMany({
    data: Array.from({ length: 100 }, (_, i) => ({
      appId,
      kind: 'geo_place',
      title: '样本' + i,
      attributes: {},
      tags: [],
    })),
  })
  const paths = [
    'places?pageSize=20',
    'groups',
    'users/me',
    'conversations',
    'wallet/transactions',
    'realtime/unread',
  ]
  const times: number[] = []
  queries.length = 0
  const start = performance.now()
  await Promise.all(
    Array.from({ length: 12 }, async (_, index) => {
      for (let i = 0; i < 20; i++) {
        const begin = performance.now()
        await request(paths[(i + index) % paths.length])
        times.push(performance.now() - begin)
      }
    }),
  )
  const elapsed = performance.now() - start
  times.sort((a, b) => a - b)
  const p = (n: number) => Number(times[Math.ceil((times.length * n) / 100) - 1].toFixed(2))
  const open = sockets.filter((ws) => ws.readyState === 1).length
  assert.equal(open, sockets.length)
  console.log(
    JSON.stringify({
      requests: times.length,
      concurrency: 12,
      websockets: open,
      rps: Math.round((times.length * 1000) / elapsed),
      p50: p(50),
      p95: p(95),
      p99: p(99),
      queries: queries.length,
      slow100ms: queries.filter((n) => n >= 100).length,
      maxSqlMs: Math.max(...queries),
      pendingPush: await db.pushJob.count({ where: { appId, status: 'pending' } }),
    }),
  )
} finally {
  for (const socket of sockets) socket.terminate()
  await app.close()
}
