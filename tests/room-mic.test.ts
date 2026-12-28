import agora from 'agora-token/src/AccessToken2.js'
import { expireRoomMembers, roomOptions } from '../src/business/services/room-live.js'
import { businessChange } from '../src/business/management.js'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { WebSocket } from 'ws'
import { test } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { settings } from '../src/config.js'
import { buildApp } from '../src/app.js'
import { token, digest } from '../src/auth.js'
import { audience, subscribe, type Change } from '../src/business/services/realtime-events.js'

test('八麦房并发审批、听众入房、麦位回收和实时事件范围', async (t) => {
  const cfg = settings()
  assert.equal(cfg.dbName, 'admin_v2_test')
  const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
  const app = await buildApp(cfg, db)
  const origin = await app.listen({ host: '127.0.0.1', port: 0 })
  t.after(() => app.close())
  const key = token(),
    publicId = token().slice(0, 16)
  const { id: appId } = await db.app.create({
    data: {
      publicId,
      name: '语聊房测试',
      locale: 'en',
      keys: { create: { keyHash: digest(key), prefix: key.slice(0, 6) } },
      features: {
        create: Object.entries({
          rooms: 'user',
          social: 'request',
          media: 'all',
          profile: 'all',
          realtime: 'on',
        }).map(([key, value]) => ({ key, enabled: true, config: { value } })),
      },
    },
  })
  await db.appSetting.create({ data: { appId, key: 'room_mic', value: { limit: 8 } } })
  const events: Change[] = []
  t.after(
    subscribe((event) => {
      if (event.appId === appId) events.push(event)
    }),
  )
  const headers = { 'x-app-id': publicId, 'x-app-key': key }
  const users: { id: string; access: string }[] = []
  for (let i = 0; i < 11; i++) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v2/auth/register',
      headers,
      remoteAddress: '192.0.2.' + (i + 1),
      payload: { email: 'voice' + i + '@example.test', password: token(), displayName: 'Voice' + i },
    })
    assert.equal(res.statusCode, 201)
    const { user, accessToken } = res.json().data
    users.push({ id: user.id, access: accessToken })
  }
  let base = '/api/v2/rooms'
  async function call(
    i: number,
    method: 'GET' | 'PUT' | 'POST' | 'DELETE',
    path: string,
    payload?: object,
    status = 200,
  ) {
    const res = await app.inject({
      method,
      url: base + path,
      payload,
      headers: { ...headers, authorization: 'Bearer ' + users[i]!.access },
      remoteAddress: '192.0.2.' + (i + 1),
    })
    if (status) assert.equal(res.statusCode, status, method + ' ' + path + ' ' + res.body.slice(0, 160))
    return { status: res.statusCode, ...res.json() }
  }
  const ticket = (
    await app.inject({
      method: 'POST',
      url: '/api/v2/realtime/ticket',
      headers: { ...headers, authorization: 'Bearer ' + users[0]!.access },
      payload: { deviceId: 'host' },
    })
  ).json().data
  assert.ok(ticket.channels.includes('rooms'))
  const ws = new WebSocket(origin.replace('http', 'ws') + ticket.path, 'rt.' + ticket.ticket)
  const delivered: string[] = []
  ws.on('message', (raw) => delivered.push(JSON.parse(raw.toString()).type))
  await once(ws, 'open')
  t.after(() => ws.terminate())
  process.env.AGORA_VIDEO_APP_ID = 'a'.repeat(32)
  process.env.AGORA_VIDEO_CERTIFICATE = 'b'.repeat(32)
  async function configure(rtc = false, confirm = false) {
    const config = await roomOptions(db, appId)
    return db.$transaction((tx) =>
      businessChange(tx, appId, 'rooms', 'roomRuntime', {
        rtcEnabled: rtc ? 'on' : '',
        confirmCoHost: confirm ? 'on' : '',
        runtimeVersion: config.version,
      }),
    )
  }
  const livePath = '?status=active&liveOnly=true'
  const empty = await call(0, 'GET', livePath + '&includePractice=true')
  assert.deepEqual(empty.data, [])
  assert.equal(empty.meta.practiceItems, undefined)
  assert.equal(empty.meta.showPractice, undefined)
  const room = (
    await call(0, 'POST', '', { name: 'Golden hour', topic: 'Travel', settings: { micLimit: 99 } }, 201)
  ).data
  assert.equal(room.micLimit, 8)
  assert.deepEqual((await call(0, 'GET', livePath)).data.map((r: { id: string }) => r.id), [room.id])
  base += '/' + room.id
  const info = async () => (await call(0, 'GET', '')).data
  const join = (i: number) => call(i, 'PUT', '/membership')
  const speaker = (i: number) => '/members/' + users[i]!.id + '/speaker'
  const raise = (i: number, seatNumber: number, status = 200) =>
    call(i, 'PUT', '/hand-raise', { seatNumber }, status)
  assert.equal((await info()).members[0].seatNumber, 1)
  await call(0, 'POST', '/rtc-token', {}, 403)
  await assert.rejects(configure(true, false), /鉴权/)
  await configure(true, true)
  await call(10, 'POST', '/rtc-token', {}, 404)
  await call(10, 'PUT', '/membership', { resumeJoinedAt: new Date().toISOString() }, 409)
  assert.equal(await db.roomMember.count({ where: { appId, roomId: room.id, userId: users[10]!.id } }), 0)
  const checkToken = async (i: number, canPublish: boolean) => {
    const { data } = await call(i, 'POST', '/rtc-token', { role: 'host', userId: users[0]!.id })
    assert.equal(data.canPublish, canPublish)
    assert.equal(data.userAccount, users[i]!.id)
    assert.equal(data.expiresIn, 60)
    assert.equal(data.renewAfter, 30)
    const parsed = new agora.AccessToken2()
    assert.equal(parsed.from_string(data.token), true)
    const rtc = parsed.getServices(agora.kRtcServiceType)[0]
    assert.equal(String(rtc.__channel_name), 'room_' + room.id)
    assert.equal(String(rtc.__uid), users[i]!.id)
    assert.deepEqual(Object.keys(rtc.__privileges), canPublish ? ['1', '2'] : ['1'])
  }
  await checkToken(0, false)
  await call(0, 'PUT', '/mic', { muted: false })
  await checkToken(0, true)
  await call(0, 'DELETE', speaker(0), undefined, 400)
  for (let i = 1; i < 8; i++) await join(i)
  await t.test('游客收听权限不授予上麦、发言和房间管理权限', async () => {
    const guest = { appId, userId: users[8]!.id, provider: 'guest' }
    await db.identity.create({ data: { ...guest, subject: token() } })
    const setting = await db.appSetting.create({ data: {
      appId, key: 'profile_options', value: { guestPreview: true, guestPermissions: ['rooms.list', 'rooms.join'] },
    } })
    try {
      await join(8)
      await call(8, 'GET', '')
      await call(8, 'GET', '/messages')
      await checkToken(8, false)
      await raise(8, 2, 403)
      await call(8, 'POST', '/messages', { body: 'Hi' }, 403)
      await call(8, 'POST', '/end', {}, 403)
    } finally {
      await db.identity.delete({ where: { appId_userId_provider: guest } })
      await db.appSetting.delete({ where: { id: setting.id } })
    }
  })
  await call(1, 'PUT', '/mic', { muted: false }, 403)
  await checkToken(1, false)
  assert.equal(events.find((e) => e.data.action === 'joined')?.data.userId, users[1]!.id)
  await raise(1, 1, 400)
  await raise(1, 9, 400)
  await raise(1, 2)
  await call(2, 'PUT', speaker(1), {}, 403)
  await call(1, 'DELETE', '/hand-raise')
  await call(0, 'PUT', speaker(1), {}, 400)
  await raise(1, 2)
  await call(0, 'DELETE', '/members/' + users[1]!.id + '/hand-raise')
  await call(0, 'PUT', speaker(1), {}, 400)
  for (let i = 1; i <= 6; i++) {
    await raise(i, i + 1)
    const approved = await call(0, 'PUT', speaker(i), {})
    assert.equal(approved.data.muted, true)
    assert.equal(approved.data.seatNumber, i + 1)
  }
  await raise(7, 2, 409)
  await Promise.all([raise(7, 8), raise(8, 8)])
  const results = await Promise.all([7, 8].map((i) => call(0, 'PUT', speaker(i), {}, 0)))
  assert.equal(results.filter((row) => row.status === 200).length, 1)
  assert.equal(results.filter((row) => row.status === 400 || row.status === 409).length, 1)
  await join(9)
  const list = (
    await app.inject({
      url: '/api/v2/rooms?status=active',
      headers: { ...headers, authorization: 'Bearer ' + users[9]!.access },
    })
  ).json().data
  assert.equal(list[0].micCount, 8)
  assert.equal(list[0].listenerCount, 2)
  const full = await info()
  assert.equal(full.micCount, 8)
  assert.equal(full.listenerCount, 2)
  assert.equal(full.onlineCount, 10)
  assert.deepEqual(
    full.members
      .map((m: any) => m.seatNumber)
      .filter(Boolean)
      .sort(),
    [1, 2, 3, 4, 5, 6, 7, 8],
  )
  assert.ok(full.members.every((m: any) => !m.handRaisedAt))
  assert.equal(full.members.find((m: any) => m.seatNumber === 2).user.id, users[1]!.id)
  assert.equal((await call(9, 'PUT', '/hand-raise', {}, 409)).error.code, 'MIC_FULL')
  await call(1, 'PUT', '/mic', { muted: false })
  await checkToken(1, true)
  await join(1)
  const heartbeat = (await call(1, 'POST', '/heartbeat', {})).data
  assert.equal(heartbeat.seatNumber, 2)
  assert.equal(heartbeat.heartbeatSeconds, 15)
  await call(1, 'DELETE', speaker(1))
  await checkToken(1, false)
  await call(9, 'PUT', '/hand-raise', {})
  assert.equal((await call(0, 'PUT', speaker(9))).data.seatNumber, 2)
  const session9 = (await call(9, 'GET', '?includeRuntime=true')).data
  assert.equal(session9.runtime.heartbeatSeconds, 15)
  assert.equal(session9.runtime.rtcEnabled, true)
  assert.equal(session9.runtime.textLimit, 120)
  assert.equal(full.runtime, undefined)
  await call(9, 'DELETE', '/membership')
  const denied = await call(9, 'PUT', '/membership', { resumeJoinedAt: session9.viewerMember.joinedAt }, 409)
  assert.equal(denied.error.code, 'ROOM_RESUME_DENIED')
  await join(9)
  assert.equal((await info()).micCount, 7)
  await raise(9, 2)
  await call(0, 'PUT', speaker(9))
  await call(0, 'DELETE', speaker(9))
  const message = { body: '👏', externalId: token(), attributes: { type: 'reaction' } }
  const sent = await Promise.all([0, 1].map(() => call(9, 'POST', '/messages', message, 0)))
  assert.deepEqual(sent.map((row) => row.status).sort(), [200, 201])
  await call(10, 'GET', '/messages', undefined, 404)
  assert.equal((await call(0, 'GET', '/messages')).data.length, 1)
  const messages = events.filter((e) => e.type === 'room.message.created' && e.data.roomId === room.id)
  assert.equal(messages.length, 1)
  const recipients = await audience(messages[0]!)
  assert.equal(recipients.size, 10)
  assert.equal(recipients.has(users[10]!.id), false)
  await call(9, 'POST', '/messages', { body: '✨', attributes: { type: 'reaction' } }, 201)
  await call(9, 'POST', '/messages', { body: 'a', attributes: { type: 'reaction' } }, 400)
  await call(9, 'POST', '/messages', { body: '👋'.repeat(120) }, 201)
  await call(9, 'POST', '/messages', { body: 'あ'.repeat(121) }, 400)
  const tail = await call(9, 'GET', '/messages?recent=true&limit=2')
  assert.equal(tail.meta.hasMore, true)
  const older = await call(9, 'GET', '/messages?before=' + tail.meta.nextBefore)
  assert.equal(older.data.length, 1)
  assert.equal(older.meta.hasMore, false)
  const newer = await call(9, 'GET', '/messages?after=' + older.meta.nextAfterCursor)
  assert.deepEqual(newer.data, tail.data)
  await call(9, 'GET', '/messages?before=' + tail.meta.nextBefore + '&after=' + tail.meta.nextAfterCursor, undefined, 400)
  const session2 = (await call(2, 'GET', '')).data.viewerMember
  const expire = (i: number) =>
    db.roomMember.updateMany({
      where: { appId, roomId: room.id, userId: users[i]!.id },
      data: { presenceUntil: new Date(0) },
    })
  await expire(2)
  await call(2, 'POST', '/heartbeat', {}, 409)
  await expireRoomMembers()
  assert.equal((await info()).micCount, 6)
  await call(2, 'POST', '/rtc-token', {}, 404)
  await call(2, 'PUT', '/membership', { resumeJoinedAt: 'stale' }, 409)
  const resumed = await call(2, 'PUT', '/membership', { resumeJoinedAt: session2.joinedAt })
  assert.equal(resumed.data.charged, false)
  const restored = (await call(2, 'POST', '/heartbeat', {})).data
  assert.equal(restored.role, 'listener')
  assert.equal(restored.muted, true)
  assert.equal(restored.seatNumber, null)
  await checkToken(2, false)
  await call(2, 'PUT', '/membership', { resumeJoinedAt: session2.joinedAt }, 409)
  await join(2)
  await call(9, 'POST', '/end', {}, 403)
  await call(0, 'POST', '/end', {})
  assert.equal((await audience(events.find((e) => e.type === 'room.ended')!)).size, 10)
  assert.equal((await info()).micCount, 0)
  for (let i = 0; i < 100 && !delivered.includes('room.ended'); i++)
    await new Promise((resolve) => setTimeout(resolve, 20))
  for (const type of ['room.members.updated', 'room.mic.updated', 'room.message.created', 'room.ended'])
    assert.ok(delivered.includes(type), type)
  ws.close()
  await once(ws, 'close')
  await call(9, 'PUT', '/membership', {}, 400)
  await call(0, 'PUT', speaker(9), {}, 400)
  await call(9, 'POST', '/messages', { body: 'late' }, 400)
  base = '/api/v2/rooms'
  await db.appSetting.update({
    where: { appId_key: { appId, key: 'room_mic' } },
    data: { value: { limit: 3, muted: false, reactions: ['👍'], textLimit: 2 } },
  })
  const next = (await call(0, 'POST', '', { name: 'Host offline', topic: 'Mine Party',
    settings: { _roomKind: 'mine-party' } }, 201)).data
  assert.equal(next.roomKind, 'standard')
  assert.equal(next.micLimit, 3)
  assert.equal((await db.roomMember.findFirstOrThrow({ where: { appId, roomId: next.id } })).muted, false)
  base += '/' + next.id
  const current = (await call(0, 'GET', '?includeRuntime=true')).data
  assert.equal(current.runtime.textLimit, 2)
  assert.deepEqual(current.runtime.reactions, ['👍'])
  assert.equal(current.runtime.muted, false)
  await call(0, 'POST', '/messages', { body: 'abc' }, 400)
  await call(0, 'POST', '/messages', { body: '✨', attributes: { type: 'reaction' } }, 400)
  await call(0, 'POST', '/messages', { body: '👍', attributes: { type: 'reaction' } }, 201)
  await join(1)
  await join(3)
  const removed = (await call(3, 'GET', '')).data.viewerMember
  await db.roomMember.deleteMany({ where: { appId, roomId: next.id, userId: users[3]!.id } })
  await call(3, 'PUT', '/membership', { resumeJoinedAt: removed.joinedAt }, 409)
  await db.roomMember.updateMany({
    where: { appId, roomId: next.id, role: 'host' },
    data: { presenceUntil: new Date(0) },
  })
  await call(0, 'POST', '/heartbeat', {}, 409)
  base = '/api/v2/rooms'
  assert.deepEqual((await call(0, 'GET', livePath)).data, [])
  assert.equal((await call(0, 'GET', '?status=active')).data[0].id, next.id)
  base += '/' + next.id
  await expireRoomMembers()
  assert.equal((await info()).status, 'ended')
  assert.equal((await info()).members.length, 0)
  assert.equal(events.filter((e) => e.data.reason === 'host_timeout').length, 1)
  assert.equal(await db.roomMember.count({ where: { appId, activeUserKey: { not: null } } }), 0)
  base = '/api/v2/rooms'
  assert.deepEqual((await call(0, 'GET', livePath)).data, [])
  const closing = (await call(0, 'POST', '', { name: 'Account deletion' }, 201)).data
  base += '/' + closing.id
  await join(1)
  await join(2)
  base = '/api/v2'
  await call(1, 'DELETE', '/users/me', { confirm: true })
  assert.ok(events.some((e) => e.data.roomId === closing.id && e.data.action === 'left'))
  await call(0, 'DELETE', '/users/me', { confirm: true })
  const ended = events.find((e) => e.type === 'room.ended' && e.data.roomId === closing.id)
  assert.deepEqual(ended?.users, [users[2]!.id])
  assert.equal(await db.roomMember.count({ where: { appId, activeUserKey: { not: null } } }), 0)
})
