import { test } from 'node:test'
import assert from 'node:assert/strict'
import { wav } from './audio-fixture.js'
import { PrismaClient } from '@prisma/client'
import { settings } from '../src/config.js'
import { buildApp } from '../src/app.js'
import { token, digest } from '../src/auth.js'
import { manage } from '../src/management.js'

test('按应用配置游客、恢复码、资料和语音引导', async (t) => {
  const cfg = settings()
  assert.equal(cfg.dbName, 'admin_v2_test')
  const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
  const server = await buildApp(cfg, db)
  t.after(() => server.close())
  async function tenant() {
    const key = token()
    const app = await db.app.create({
      data: {
        name: '注册测试',
        locale: 'en',
        publicId: token().slice(0, 16),
        keys: { create: { keyHash: digest(key), prefix: key.slice(0, 6) } },
        features: {
          create: ['profile', 'media', 'social'].map((key) => ({
            key,
            enabled: true,
            config: { value: key === 'media' ? 'all' : 'request' },
          })),
        },
      },
    })
    return { id: app.id, headers: { 'x-app-key': key, 'x-app-id': app.publicId } }
  }
  const a = await tenant(),
    b = await tenant()
  async function api(path: string, payload?: object, access = '', status = 200, app = a) {
    const res = await server.inject({
      method: payload ? 'POST' : 'GET',
      url: '/api/v2/' + path,
      payload,
      headers: { ...app.headers, ...(access ? { authorization: 'Bearer ' + access } : {}) },
    })
    assert.equal(res.statusCode, status, path + ' ' + (res.json().error?.message ?? res.statusCode))
    return res.json().data
  }
  const form = {
    action: 'signup',
    registration: 'on',
    email: 'on',
    guestLogin: 'on',
    recoveryEnabled: 'on',
    enforceOnboarding: 'on',
    ageConfirmed: 'on',
    username: 'on',
    voiceIntroId: 'on',
    minInterests: '0',
    configVersion: '0',
  }
  const configure = (rule: string, data = form) =>
    db.$transaction((tx) => manage(tx, a.id, '', true, 'profile', data, rule, ['media', 'profile']))
  await assert.rejects(configure('image'), /音视频/)
  await configure('all')
  const account = { email: 'user@example.test', password: token() }
  await api('auth/guest', {}, '', 403, b)
  const other = await api('auth/register', account, '', 201, b)
  assert.equal(other.recoveryCode, undefined)
  await api('onboarding/complete', { revision: 0, username: 'JAMIE' }, other.accessToken, 200, b)
  const user = await api('auth/register', account, '', 201)
  assert.match(user.recoveryCode, /^[0-9A-F]{24}$/)
  const guest = await api('auth/guest', {}, '', 201)
  const access = guest.accessToken
  assert.deepEqual(guest.pendingSteps, ['ageConfirmed', 'username', 'voiceIntroId'])
  await api('users/me/friends', undefined, access, 403)
  await api('onboarding/draft', { revision: 0, ageConfirmed: false, username: 'jamie' }, access)
  assert.equal('minVoiceSeconds' in (await api('onboarding/config')), false)
  async function upload() {
    const audio = wav(1)
    const f = new FormData()
    f.append('file', new Blob([new Uint8Array(audio)]), 'intro')
    const request = new Request('http://localhost', { method: 'POST', body: f })
    const res = await server.inject({
      method: 'POST',
      url: '/api/v2/media/upload?category=voiceIntro',
      headers: {
        ...a.headers,
        authorization: 'Bearer ' + access,
        'content-type': request.headers.get('content-type')!,
      },
      payload: Buffer.from(await request.arrayBuffer()),
    })
    assert.equal(res.statusCode, 201, res.json().error?.message)
    return res.json().data
  }
  const intro = await upload()
  assert.equal(intro.durationMs, null)
  const step = { revision: 1, ageConfirmed: true, voiceIntroId: intro.id }
  await api('onboarding/complete', { ...step, ageConfirmed: false }, access, 422)
  await api('onboarding/draft', { ...step, revision: 0 }, user.accessToken, 422)
  await api('onboarding/complete', step, access)
  await api('users/me/friends', undefined, access)
  await api('users/' + user.user.id + '/requests', {}, access, 403)
  await api('onboarding/draft', { revision: 0, username: 'Jamie' }, user.accessToken, 409)
  await api('auth/bind-email', account, access, 409)
  const email = 'guest@example.test'
  const bound = await api('auth/bind-email', { ...account, email }, access)
  assert.equal(bound.user.id, guest.user.id)
  assert.equal(bound.user.voiceIntroId, intro.id)
  assert.equal((await api('users/me', undefined, access)).isGuest, false)
  const login = await api('auth/login', { ...account, email })
  assert.equal(login.onboardingRequired, false)
  const reset = { email, newPassword: token(), recoveryCode: bound.recoveryCode }
  await api('auth/reset-password', reset, '', 403, b)
  const updated = await api('auth/reset-password', reset)
  assert.notEqual(updated.recoveryCode, bound.recoveryCode)
  await api('auth/reset-password', reset, '', 401)
  await api('users/me', undefined, access, 401)
  await api('auth/refresh', { refreshToken: login.refreshToken }, '', 401)
  await api('auth/login', { ...account, email }, '', 401)
  await api('auth/login', { email, password: reset.newPassword })
  await configure('all', { ...form, configVersion: '1', voiceIntroId: '', ageConfirmed: '', username: '' })
  await api('onboarding/complete', { revision: 0 }, user.accessToken)
})
