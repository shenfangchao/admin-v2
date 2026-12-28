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
  const directory = (suffix = '', viewer = peer) =>
    call('users?includeVoices=true&excludeSelf=true&includeViewerState=true' + suffix, 'GET', undefined, 200, viewer)
  const silent = (await directory('', me)).data[0]
  assert.equal(silent.id, peer.id)
  assert.equal(silent.selectedRecording, null)
  assert.equal(silent.voiceIntro, null)
  assert.equal((await directory('', other)).meta.total, 0)
  await call('users?includeVoices=invalid', 'GET', undefined, 400)
  await call('users?includeVoices=true&withVoice=true', 'GET', undefined, 400)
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
  assert.equal('voiceTag' in card, false)
  await db.user.update({ where: { id: me.id }, data: { attributes: { interests: ['旧标签', '雨声'] } } })
  await db.signupConfig.create({ data: {
    appId: a.appId, revision: 1, registration: true, email: true, steps: [], tags: ['雨声', '海浪'], minInterests: 0,
  } })
  const setting = await db.appSetting.create({ data: { appId: a.appId, key: 'profile_options', value: { voiceTag: true } } })
  // 游客仅可试听公开语音，不能访问未选中的录音。
  await db.signupConfig.update({ where: { appId: a.appId }, data: {
    guestLogin: true, steps: ['username'], enforceOnboarding: true,
  } })
  await db.appSetting.update({ where: { id: setting.id }, data: { value: { voiceTag: true, guestPreview: true } } })
  const login = await server.inject({ url: '/api/v2/auth/guest', method: 'POST', headers: a.headers, payload: {} })
  const guest = { id: login.json().data.user.id, headers: { ...a.headers, authorization: 'Bearer ' + login.json().data.accessToken } }
  assert.equal((await list('', guest)).data[0].voiceTag, '雨声')
  await call('users/me', 'PATCH', { voiceTag: '海浪' }, 403, guest)
  await play(guest, second.publicUrl, 206)
  await play(guest, first.publicUrl, 404)
  await db.user.update({ where: { id: me.id }, data: { voiceIntroId: first.id } })
  await play(guest, first.publicUrl, 206)
  const guestCard = (await directory('&q=Iris', guest)).data[0]
  assert.equal(guestCard.voiceTag, '雨声')
  assert.equal(guestCard.voiceIntro.id, first.id)
  assert.equal(guestCard.selectedRecording.id, second.id)
  await db.user.update({ where: { id: me.id }, data: { voiceIntroId: null } })
  await call(home + '/favorite', 'PUT', {}, 403, guest)
  await db.appFeature.create({ data: { appId: a.appId, key: 'rooms', enabled: true, config: { value: 'user' } } })
  const source = await db.media.findUniqueOrThrow({ where: { id: first.id } })
  const audio = await db.media.create({ data: {
    appId: a.appId, hash: source.hash, size: source.size, mime: source.mime, shared: true, category: 'voice',
  } })
  const url = '/api/v2/media/' + audio.id + '/content'
  await play(guest, url, 404)
  await db.appSetting.create({ data: {
    appId: a.appId, key: 'room_practice', value: { items: [{ enabled: true, audioId: audio.id }] },
  } })
  await play(guest, url, 404)
  await db.appSetting.update({ where: { id: setting.id }, data: {
    value: { guestPreview: true, guestPermissions: ['users.list', 'users.detail', 'rooms.list'] },
  } })
  assert.equal((await call(home, 'GET', undefined, 200, guest)).data.selectedRecording, null)
  assert.ok((await list('', guest)).data.every((row: { selectedRecording?: unknown }) => !row.selectedRecording))
  const restricted = (await directory('&q=Iris', guest)).data[0]
  assert.equal(restricted.selectedRecording, null)
  assert.equal(restricted.voiceIntro, null)
  await play(guest, second.publicUrl, 404)
  await play(guest, url, 404)
  await call('rooms/' + me.id + '/messages', 'POST', { body: 'Hi' }, 403, guest)
  await db.appSetting.delete({ where: { appId_key: { appId: a.appId, key: 'room_practice' } } })
  await db.media.delete({ where: { id: audio.id } })
  await db.appSetting.update({ where: { id: setting.id }, data: { value: { voiceTag: true } } })
  await play(guest, second.publicUrl, 403)
  await db.signupConfig.update({ where: { appId: a.appId }, data: { steps: [], enforceOnboarding: false } })
  const tagged = (await list()).data[0]
  assert.equal(tagged.voiceTag, '雨声')
  assert.equal((await call('users/me')).data.voiceTag, '雨声')
  await call('users/me', 'PATCH', { voiceTag: '不存在' }, 422)
  await call('users/me', 'PATCH', { voiceTag: '海浪', username: 'not valid' }, 422)
  assert.equal((await call('users/me')).data.voiceTag, '雨声')
  const key = { appId: a.appId, userId: me.id }
  const completed = { revision: 1, completedAt: new Date(), draft: { bio: 'Nature', interestIds: ['雨声'] } }
  await db.signupProfile.upsert({
    where: { appId_userId: key }, create: { ...key, ...completed }, update: completed,
  })
  await call('users/me', 'PATCH', { voiceTag: '海浪', unreadBadges: true })
  const snapshot = await db.signupProfile.findUniqueOrThrow({ where: { appId_userId: key } })
  assert.equal(snapshot.revision, 2)
  assert.deepEqual(snapshot.draft, { bio: 'Nature', interestIds: ['海浪'] })
  await call('users/me', 'PATCH', { bio: 'Nature' })
  assert.equal((await call('users/me')).data.voiceTag, '海浪')
  assert.equal((await list()).data[0].voiceTag, '海浪')
  const changed = await db.user.findUniqueOrThrow({ where: { id: me.id } })
  assert.deepEqual(changed.attributes, { interests: ['海浪', '旧标签'], unreadBadges: true })
  assert.equal('attributes' in tagged, false)
  assert.equal((await list('', other)).meta.total, 0)
  await db.signupConfig.update({ where: { appId: a.appId }, data: { tags: [] } })
  assert.equal((await list()).data[0].voiceTag, null)
  await db.appSetting.update({ where: { id: setting.id }, data: { value: { voiceTag: false } } })
  assert.equal('voiceTag' in (await list()).data[0], false)
  assert.equal('voiceTag' in (await call('users/me')).data, false)
  await call('users/me', 'PATCH', { voiceTag: '雨声' }, 403)
  await db.appSetting.delete({ where: { id: setting.id } })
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
  assert.equal((await directory()).meta.total, 0)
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
  const sharedVoice = (await directory('&q=Iris')).data[0]
  assert.equal(sharedVoice.voiceIntro.id, third.id)
  assert.equal(sharedVoice.selectedRecording.id, third.id)
  await call('recordings/' + third.id, 'DELETE')
  assert.equal((await list()).meta.total, 0)
  assert.equal((await list('&q=Iris')).data[0].voiceIntro.id, third.id)
  for (const suffix of ['', '&q=Iris', '&q=%40iris_92', saved]) {
    const page = await directory(suffix)
    const match = page.data.find((row: { id: string }) => row.id === me.id)
    assert.equal(match.selectedRecording, null)
    assert.equal(match.voiceIntro.id, third.id)
    assert.equal(match.viewerState.favorited, true)
  }
  assert.equal((await call('recordings')).meta.total, 0)
  await play(peer, third.publicUrl, 206)
  const separate = await upload('separate', 10)
  await save(separate.id)
  const both = (await directory('&q=Iris')).data[0]
  assert.equal(both.selectedRecording.id, separate.id)
  assert.equal(both.voiceIntro.id, third.id)
  const friend = (await call('users/me/friends?includeVoices=true', 'GET', undefined, 200, peer)).data[0]
  assert.equal(friend.selectedRecording.id, separate.id)
  assert.equal(friend.voiceIntro.id, third.id)
  const mediaKey = { appId_key: { appId: a.appId, key: 'media' } }
  await db.appFeature.update({ where: mediaKey, data: { enabled: false } })
  for (const path of ['users?includeVoices=true&q=Iris', 'users/me/friends?includeVoices=true']) {
    const hiddenAudio = (await call(path, 'GET', undefined, 200, peer)).data[0]
    assert.equal(hiddenAudio.id, me.id)
    assert.equal(hiddenAudio.selectedRecording, null)
    assert.equal(hiddenAudio.voiceIntro, null)
  }
  await call('users?withVoice=true', 'GET', undefined, 403, peer)
  await db.appFeature.update({ where: mediaKey, data: { enabled: true } })
  assert.equal((await list('&q=Iris')).data[0].voiceIntro, null)
  await call('recordings/' + separate.id, 'DELETE')
  assert.equal((await directory('&q=Iris')).data[0].voiceIntro.id, third.id)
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
  assert.equal((await directory('&q=Iris')).meta.total, 0)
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
