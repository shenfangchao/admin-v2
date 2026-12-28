import assert from 'node:assert/strict'
import { test } from 'node:test'
import { subscribe, type Change } from '../src/business/services/realtime-events.js'
import { wav } from './audio-fixture.js'
import { PrismaClient } from '@prisma/client'
import { settings } from '../src/config.js'
import { buildApp } from '../src/app.js'
import { digest, token } from '../src/auth.js'

test('个人主页、好友与收藏状态、头像框有效期、语音发布和权限', async (t) => {
  const cfg = settings()
  assert.equal(cfg.dbName, 'admin_v2_test')
  const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
  const server = await buildApp(cfg, db)
  t.after(() => server.close())
  const publicId = token().slice(0, 16)
  const key = token()
  const headers = { 'x-app-id': publicId, 'x-app-key': key }
  const app = await db.app.create({
    data: {
      publicId,
      name: '资料测试',
      locale: 'en',
      keys: { create: { keyHash: digest(key), prefix: key.slice(0, 6) } },
      features: {
        create: ['profile', 'media', 'social', 'shop', 'wallet', 'direct', 'realtime'].map((key) => ({
          key,
          enabled: true,
          config: {
            value:
              ({ social: 'request', direct: 'friends', realtime: 'on' } as Record<string, string>)[key] ??
              'all',
          },
        })),
      },
      signup: {
        create: {
          email: true,
          registration: true,
          revision: 1,
          steps: ['voiceIntroId'],
          tags: [],
          minInterests: 0,
        },
      },
    },
  })
  const appId = app.id
  const scope = (value: string) =>
    db.appFeature.update({
      where: { appId_key: { appId, key: 'profile' } },
      data: { config: { value } },
    })
  async function api(
    access: string,
    path: string,
    method: 'POST' | 'GET' | 'PUT' | 'DELETE' | 'PATCH' = 'GET',
    payload?: object,
    expected = 200,
  ) {
    const res = await server.inject({
      url: '/api/v2/' + path,
      method,
      payload,
      headers: { ...headers, ...(access ? { authorization: 'Bearer ' + access } : {}) },
    })
    assert.equal(res.statusCode, expected, method + ' ' + path + ' ' + (res.json().error?.message ?? ''))
    return expected >= 400 ? res.json().error : res.json().data
  }
  async function register(email: string) {
    const result = await api('', 'auth/register', 'POST', { email, password: token() }, 201)
    return { id: result.user.id, access: result.accessToken }
  }
  const a = await register('a@example.test')
  const b = await register('b@example.test')
  const home = 'users/' + a.id
  const voice = 'users/me/voice-intro'
  async function upload(seconds: number) {
    return uploadMedia('voiceIntro', 'intro.wav', wav(seconds))
  }
  async function uploadMedia(category: string, filename: string, bytes: Buffer) {
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(bytes)]), filename)
    const request = new Request('http://localhost', { method: 'POST', body: form })
    const res = await server.inject({
      url: '/api/v2/media/upload?category=' + category,
      method: 'POST',
      headers: {
        ...headers,
        authorization: 'Bearer ' + a.access,
        'content-type': request.headers.get('content-type')!,
      },
      payload: Buffer.from(await request.arrayBuffer()),
    })
    assert.equal(res.statusCode, 201)
    return res.json().data
  }
  async function play(access: string, url: string, status: number) {
    const res = await server.inject({
      url,
      headers: { ...headers, authorization: 'Bearer ' + access, range: 'bytes=0-15' },
    })
    assert.equal(res.statusCode, status, url)
    if (status === 206) assert.equal(res.rawPayload.length, 16)
  }
  const first = await upload(3)
  await play(a.access, first.publicUrl, 206)
  await play(b.access, first.publicUrl, 404)
  await api(a.access, 'onboarding/complete', 'POST', {
    revision: 0,
    username: 'Jamie',
    voiceIntroId: first.id,
  })
  const conflict = await api(b.access, 'users/me', 'PATCH', { username: 'jamie' }, 409)
  assert.equal(conflict.code, 'CONFLICT')
  assert.equal(conflict.reason, 'USERNAME_TAKEN')
  await api(b.access, voice, 'PUT', { voiceIntroId: first.id }, 422)
  const me = await api(a.access, 'users/me')
  assert.equal(me.voiceIntro.id, first.id)
  assert.equal(me.avatarFrame, null)
  const product = await db.catalogProduct.create({
    data: {
      appId,
      code: 'test',
      type: 'avatar_frame',
      name: 'test',
      imageUrl: '/frame.png',
      price: 5,
      attributes: {},
    },
  })
  const item = await db.inventoryItem.create({
    data: {
      appId,
      userId: a.id,
      productId: product.id,
      type: product.type,
      name: product.name,
      imageUrl: product.imageUrl,
      acquiredAt: new Date(),
    },
  })
  await db.userEquipment.create({
    data: { appId, userId: a.id, slot: product.type, inventoryItemId: item.id },
  })
  assert.equal((await api(a.access, 'users/me')).avatarFrame.productId, product.id)
  const profile = await api(b.access, home)
  assert.equal(profile.avatarFrame.productId, product.id)
  assert.equal(profile.username, 'Jamie')
  assert.equal(profile.voiceIntro.id, first.id)
  assert.equal(profile.viewerState.favorited, false)
  await play(b.access, profile.voiceIntro.publicUrl, 206)
  await db.inventoryItem.update({ where: { id: item.id }, data: { expiresAt: new Date(0) } })
  assert.equal((await api(b.access, home)).avatarFrame, null)
  await api(b.access, 'conversations', 'POST', { userId: a.id }, 403)
  const favorites: Change[] = []
  t.after(subscribe(event => {
    if (event.appId === appId && event.type === 'user.favorite.updated') favorites.push(event)
  }))
  await api(b.access, home + '/favorite', 'PUT', {})
  await api(b.access, home + '/favorite', 'PUT', {})
  await api(b.access, home + '/favorite', 'DELETE')
  assert.deepEqual(favorites.map(event => event.users), [[b.id], [b.id]])
  assert.deepEqual(favorites.map(event => event.data), [
    { targetId: a.id, favorited: true }, { targetId: a.id, favorited: false },
  ])
  await api(b.access, home + '/favorite', 'PUT', {})
  const request = await api(b.access, home + '/requests', 'POST', { message: 'Hi' }, 201)
  const sent = (await api(b.access, home)).viewerState
  assert.equal(sent.favorited, true)
  assert.equal(sent.requestDirection, 'sent')
  assert.equal(sent.requestId, request.id)
  assert.equal((await api(a.access, 'users/' + b.id)).viewerState.requestDirection, 'received')
  await scope('friends')
  await api(b.access, home, 'GET', undefined, 403)
  await play(b.access, first.publicUrl, 404)
  await api(a.access, 'users/me/requests/' + request.id + '/accept', 'POST', {})
  const friends = (await api(b.access, home)).viewerState
  assert.equal(friends.mutual, true)
  assert.equal(friends.requestId, null)
  await db.inventoryItem.update({ where: { id: item.id }, data: { expiresAt: null } })
  const friendList = await api(b.access, 'users/me/friends')
  assert.equal(friendList[0].avatarFrame.productId, product.id)
  assert.equal((await api(b.access, 'users/me/friends?withVoice=true'))[0].avatarFrame.productId, product.id)
  const conversation = await api(b.access, 'conversations', 'POST', { userId: a.id }, 201)
  const frame = (chat: typeof conversation, id: string) =>
    chat.members.find((member: { userId: string }) => member.userId === id).user.avatarFrame
  assert.equal(frame(conversation, a.id).inventoryItemId, item.id)
  assert.equal(frame(conversation, b.id), null)
  const messages = 'conversations/' + conversation.id + '/messages'
  const text = await api(a.access, messages, 'POST', { type: 'text', body: 'Hi', externalId: token() }, 201)
  assert.equal(text.sender.avatarFrame.imageUrl, product.imageUrl)
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'base64',
  )
  const photo = await uploadMedia('message', 'photo.png', png)
  await play(b.access, photo.publicUrl, 404)
  const image = await api(
    a.access,
    messages,
    'POST',
    { type: 'image', mediaId: photo.id, externalId: token() },
    201,
  )
  await play(b.access, image.payload.mediaUrl, 206)
  const sticker = { type: 'sticker', stickerId: 'hey', externalId: token() }
  const sentSticker = await api(a.access, messages, 'POST', sticker, 201)
  assert.equal((await api(a.access, messages, 'POST', sticker)).id, sentSticker.id)
  const inbox = async () => (await api(b.access, 'conversations?source=direct&includeState=true'))[0]
  const chat = await inbox()
  assert.equal(frame(chat, a.id).productId, product.id)
  assert.equal(chat.lastMessage.payload.stickerId, 'hey')
  assert.equal(chat.unreadCount, 3)
  assert.equal((await api(b.access, 'realtime/unread')).direct, 3)
  assert.equal((await api(b.access, messages + '?recent=true')).length, 3)
  assert.equal((await inbox()).unreadCount, 0)
  await db.inventoryItem.update({ where: { id: item.id }, data: { expiresAt: new Date(0) } })
  assert.equal(frame(await inbox(), a.id), null)
  const reopened = await api(a.access, 'conversations', 'POST', { userId: b.id })
  assert.equal(reopened.id, conversation.id)
  assert.equal(frame(reopened, a.id), null)
  await play(b.access, first.publicUrl, 206)
  await scope('self')
  await play(b.access, first.publicUrl, 404)
  await api(b.access, home, 'GET', undefined, 403)
  await scope('all')
  const next = await upload(1)
  await play(b.access, next.publicUrl, 404)
  await play(b.access, first.publicUrl, 206)
  const payload = { voiceIntroId: next.id, previousVoiceIntroId: first.id }
  await api(a.access, voice, 'PUT', payload)
  await api(a.access, voice, 'PUT', payload)
  await play(b.access, first.publicUrl, 404)
  await play(b.access, next.publicUrl, 206)
  await api(a.access, voice + '?voiceIntroId=' + first.id, 'DELETE', undefined, 409)
  await api(b.access, home + '/block', 'PUT', {})
  await api(a.access, messages, 'POST', { type: 'text', body: 'Hi' }, 403)
  assert.equal(await inbox(), undefined)
  await api(b.access, home, 'GET', undefined, 404)
  await api(a.access, 'users/' + b.id, 'GET', undefined, 404)
  await play(b.access, next.publicUrl, 404)
  assert.equal((await api(b.access, 'users/me/blocked'))[0].id, a.id)
  await api(b.access, home + '/block', 'DELETE')
  assert.deepEqual(await api(b.access, 'users/me/blocked'), [])
  await api(a.access, voice, 'DELETE')
  await api(a.access, voice, 'DELETE')
  await play(a.access, next.publicUrl, 404)
  assert.equal((await api(a.access, 'users/me')).voiceIntro, null)
  const progress = await api(a.access, 'onboarding/me')
  assert.ok(progress.completedAt)
  assert.equal(progress.draft.voiceIntroId, undefined)
  await api(a.access, voice, 'PUT', { voiceIntroId: (await upload(3)).id })
  await api(a.access, 'users/me', 'DELETE', { confirm: true })
  assert.equal(await db.media.count({ where: { appId, ownerId: a.id } }), 0)
  assert.equal(await inbox(), undefined)
  assert.equal(await db.directMessage.count({ where: { appId, senderId: a.id } }), 0)
})
