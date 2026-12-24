import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { settings } from '../src/config.js'
import { buildApp } from '../src/app.js'
import { digest, token } from '../src/auth.js'
import { wav } from './audio-fixture.js'

test('录音上传重试、选中、回退、共用媒体及跨应用播放权限', async (t) => {
  const cfg = settings()
  assert.equal(cfg.dbName, 'admin_v2_test')
  const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
  const server = await buildApp(cfg, db)
  t.after(() => server.close())
  async function tenant() {
    const publicId = token().slice(0, 16),
      key = token()
    const app = await db.app.create({
      data: {
        publicId,
        name: '录音测试',
        locale: 'en',
        keys: { create: { keyHash: digest(key), prefix: key.slice(0, 6) } },
        features: {
          create: ['profile', 'media', 'social'].map((key) => ({
            key,
            enabled: true,
            config: { value: key === 'social' ? 'request' : 'all' },
          })),
        },
      },
    })
    return { appId: app.id, headers: { 'x-app-id': publicId, 'x-app-key': key } }
  }
  const a = await tenant(),
    b = await tenant()
  async function register(app: typeof a) {
    const res = await server.inject({
      method: 'POST',
      url: '/api/v2/auth/register',
      headers: app.headers,
      payload: { email: token() + '@example.test', password: token() },
    })
    assert.equal(res.statusCode, 201)
    const { user, accessToken } = res.json().data
    return { id: user.id, headers: { ...app.headers, authorization: 'Bearer ' + accessToken } }
  }
  const me = await register(a),
    peer = await register(a),
    other = await register(b)
  async function call(
    path: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET',
    payload?: object,
    status = 200,
    viewer = me,
  ) {
    const res = await server.inject({ method, url: '/api/v2/' + path, headers: viewer.headers, payload })
    assert.equal(
      res.statusCode,
      status,
      path + ' ' + res.statusCode + ' ' + (res.json().error?.message ?? ''),
    )
    return res.json()
  }
  async function upload(requestId: string, seconds: number, status = 201) {
    const form = new FormData()
    form.set('requestId', requestId)
    form.set('durationMs', String(seconds * 1000))
    form.set('file', new Blob([new Uint8Array(wav(seconds))]), 'test.wav')
    const req = new Request('http://localhost', { method: 'POST', body: form })
    const res = await server.inject({
      method: 'POST',
      url: '/api/v2/media/upload?category=voice',
      headers: { ...me.headers, 'content-type': req.headers.get('content-type')! },
      payload: Buffer.from(await req.arrayBuffer()),
    })
    assert.equal(res.statusCode, status)
    return res.json().data
  }
  async function play(viewer: typeof me, url: string, status: number) {
    const res = await server.inject({ url, headers: { ...viewer.headers, range: 'bytes=0-15' } })
    assert.equal(res.statusCode, status)
    if (status === 206) assert.equal(res.rawPayload.length, 16)
  }
  const [first, repeat] = await Promise.all([upload('first', 1), upload('first', 1)])
  assert.equal(first.id, repeat.id)
  await upload('first', 2, 409)
  await play(peer, first.publicUrl, 404)
  const save = (id: string, status = 201, viewer = me) =>
    call('recordings', 'POST', { mediaId: id }, status, viewer)
  await save(first.id, 422, other)
  await save(first.id, 422, peer)
  const runs = await Promise.all(
    [1, 2].map(() =>
      server.inject({
        method: 'POST',
        url: '/api/v2/recordings',
        headers: me.headers,
        payload: { mediaId: first.id },
      }),
    ),
  )
  assert.deepEqual(runs.map((r) => r.statusCode).sort(), [200, 201])
  await play(peer, first.publicUrl, 206)
  await play(other, first.publicUrl, 404)
  const second = await upload('second', 65)
  assert.equal(second.durationMs, 65000)
  await save(second.id)
  assert.equal((await save(first.id, 200)).data.selected, false)
  await play(peer, first.publicUrl, 404)
  await play(me, first.publicUrl, 206)
  await play(peer, second.publicUrl, 206)
  const page = await call('recordings?pageSize=1')
  assert.equal(page.meta.total, 2)
  assert.equal(page.data[0].id, second.id)
  assert.equal((await call('recordings', 'GET', undefined, 200, peer)).data.length, 0)
  const home = 'users/' + me.id
  assert.equal((await call(home, 'GET', undefined, 200, peer)).data.selectedRecording.id, second.id)
  await db.user.update({
    where: { id: me.id },
    data: { displayName: 'Iris Bell', username: 'iris_92', bio: 'Nature' },
  })
  const list = (suffix = '', viewer = peer) =>
    call('users?withVoice=true' + suffix, 'GET', undefined, 200, viewer)
  const saved = '&favoritesOnly=true'
  const result = await list()
  assert.equal(result.meta.total, 1)
  const card = result.data[0]
  assert.equal(card.id, me.id)
  assert.equal(card.displayName, 'Iris Bell')
  assert.equal(card.username, 'iris_92')
  assert.equal(card.selectedRecording.id, second.id)
  assert.equal(card.viewerState.favorited, false)
  assert.equal('title' in card || 'tag' in card || 'attributes' in card, false)
  assert.equal((await list('', me)).meta.total, 0)
  assert.equal((await list('', other)).meta.total, 0)
  assert.equal((await list('&q=Bell')).meta.total, 1)
  assert.equal((await list('&q=Nature')).meta.total, 0)
  assert.equal((await list('&q=%25')).meta.total, 0)
  assert.equal((await list('&q=ir_s')).meta.total, 0)
  assert.equal(
    'selectedRecording' in (await call('users?excludeSelf=true', 'GET', undefined, 200, peer)).data[0],
    false,
  )
  assert.equal((await list('&page=2&pageSize=1')).data.length, 0)
  assert.equal((await list(saved)).meta.total, 0)
  await call(home + '/favorite', 'PUT', {}, 200, peer)
  const favorites = () => call('users?favoritesOnly=true', 'GET', undefined, 200, peer)
  assert.equal((await favorites()).data[0].id, me.id)
  const options = await db.appSetting.create({
    data: { appId: a.appId, key: 'profile_options', value: { recordings: false } },
  })
  await call('recordings', 'GET', undefined, 403)
  assert.equal((await call(home, 'GET', undefined, 200, peer)).data.selectedRecording, null)
  assert.equal((await favorites()).meta.total, 1)
  await play(peer, second.publicUrl, 404)
  await db.appSetting.update({ where: { id: options.id }, data: { value: { voiceIntro: false } } })
  assert.equal((await list()).data[0].selectedRecording.id, second.id)
  await call('users/me/voice-intro', 'PUT', { voiceIntroId: first.id }, 403)
  await db.appSetting.update({ where: { id: options.id }, data: { value: { voiceIntro: false, recordings: false } } })
  await upload('disabled', 1, 403)
  await play(peer, second.publicUrl, 404)
  assert.equal((await list(saved)).data[0].selectedRecording, null)
  assert.equal((await list()).meta.total, 0)
  await db.appSetting.delete({ where: { id: options.id } })
  assert.equal((await list(saved + '&q=%40iris_92')).data[0].viewerState.favorited, true)
  assert.equal((await call(home, 'GET', undefined, 200, peer)).data.viewerState.favorited, true)
  const scope = (value: string) =>
    db.appFeature.update({
      where: { appId_key: { appId: a.appId, key: 'profile' } },
      data: { config: { value } },
    })
  await scope('self')
  assert.equal((await list(saved)).meta.total, 0)
  await scope('friends')
  assert.equal((await list()).meta.total, 0)
  const friends = (suffix = '', viewer = peer) =>
    call('users/me/friends?withVoice=true' + suffix, 'GET', undefined, 200, viewer)
  const received = 'users/me/requests?withVoice=true'
  const sent = received + '&direction=sent'
  const apply = () => call(home + '/requests', 'POST', { message: 'Hello' }, 201, peer)
  const action = (id: string, name: string, viewer = me) =>
    call('users/me/requests/' + id + '/' + name, 'POST', {}, 200, viewer)
  await scope('all')
  assert.equal((await friends()).meta.total, 0)
  const pending = (await apply()).data
  const retry = await call(home + '/requests', 'POST', { message: 'Hello' }, 200, peer)
  assert.equal(retry.data.id, pending.id)
  assert.equal((await friends()).meta.total, 0)
  assert.equal((await call(received)).data[0].message, 'Hello')
  const recipient = (await call(sent, 'GET', undefined, 200, peer)).data[0].recipient
  assert.equal(recipient.username, 'iris_92')
  assert.equal(recipient.selectedRecording.id, second.id)
  await scope('friends')
  const hidden = (await call(sent, 'GET', undefined, 200, peer)).data[0].recipient
  assert.equal('selectedRecording' in hidden, false)
  await action(pending.id, 'cancel', peer)
  assert.equal((await call(received)).meta.total, 0)
  await action((await apply()).data.id, 'reject')
  assert.equal((await friends()).meta.total, 0)
  await action((await apply()).data.id, 'accept')
  assert.equal((await list()).meta.total, 1)
  assert.equal((await friends()).data[0].selectedRecording.id, second.id)
  assert.equal((await friends('', me)).data[0].selectedRecording, null)
  assert.equal((await friends('', me)).data[0].voiceIntro, null)
  await call('users/me/friends?withVoice=invalid', 'GET', undefined, 400, peer)
  assert.equal(
    'selectedRecording' in (await call('users/me/friends', 'GET', undefined, 200, peer)).data[0],
    false,
  )
  await scope('all')
  assert.equal((await friends('&q=%40iris_92')).meta.total, 1)
  assert.equal((await friends('&q=unknown')).meta.total, 0)
  assert.equal((await friends('', other)).meta.total, 0)
  await call(home + '/follow', 'DELETE', undefined, 200, peer)
  assert.equal((await friends()).meta.total, 0)
  assert.equal((await list(saved)).meta.total, 1)
  const incoming = await call('users/' + peer.id + '/requests', 'POST', { message: 'Hi' }, 201)
  const sender = (await call(received, 'GET', undefined, 200, peer)).data[0].sender
  assert.equal(sender.selectedRecording.id, second.id)
  await action(incoming.data.id, 'accept', peer)
  const select = (id: string) => 'recordings/' + id + '/select'
  await call(select(first.id), 'PUT', {}, 404, peer)
  await call('recordings/' + first.id, 'DELETE', undefined, 404, peer)
  await call(select(first.id), 'PUT', {})
  assert.equal((await list(saved)).data[0].selectedRecording.id, first.id)
  await call('media/' + first.id, 'DELETE', undefined, 409)
  assert.equal((await call('users/me')).data.selectedRecording.id, first.id)
  await call('users/me/voice-intro', 'PUT', { voiceIntroId: first.id })
  const fallback = await call('recordings/' + first.id, 'DELETE')
  assert.equal(fallback.data.selectedRecording.id, second.id)
  await play(peer, first.publicUrl, 206)
  await call('users/me/voice-intro', 'DELETE')
  await play(peer, first.publicUrl, 404)
  await call('users/me/voice-intro', 'PUT', { voiceIntroId: second.id })
  await call('users/me/voice-intro', 'DELETE')
  await play(peer, second.publicUrl, 206)
  const third = await upload('third', 2)
  await save(third.id)
  await call('recordings/' + second.id, 'DELETE')
  assert.equal((await call('users/me')).data.selectedRecording.id, third.id)
  await call('users/me/voice-intro', 'PUT', { voiceIntroId: third.id })
  await call('recordings/' + third.id, 'DELETE')
  assert.equal((await list()).meta.total, 0)
  const introOnly = (await list(saved + '&q=Iris')).data[0]
  assert.equal(introOnly.selectedRecording, null)
  assert.equal(introOnly.voiceIntro.id, third.id)
  assert.equal((await friends()).data[0].voiceIntro.id, third.id)
  assert.equal((await list(saved)).data[0].voiceIntro.id, third.id)
  await save(third.id)
  await call('users/me/voice-intro', 'DELETE')
  await call(home + '/favorite', 'DELETE', undefined, 200, peer)
  assert.equal((await list(saved)).meta.total, 0)
  assert.equal((await list()).meta.total, 1)
  assert.equal((await friends()).data[0].viewerState.favorited, false)
  await call(home + '/block', 'PUT', {}, 200, peer)
  assert.equal((await friends()).meta.total, 0)
  assert.equal((await list('&q=Iris')).meta.total, 0)
  await play(peer, third.publicUrl, 404)
  assert.equal((await call('recordings/' + third.id, 'DELETE')).data.selectedRecording, null)
  assert.equal((await call('recordings')).meta.total, 0)
  await save((await upload('fourth', 1)).id)
  await call('users/me', 'DELETE', { confirm: true })
  assert.equal(await db.voiceRecording.count({ where: { appId: a.appId } }), 0)
  assert.equal(await db.media.count({ where: { appId: a.appId } }), 0)
})
