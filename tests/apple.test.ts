import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPair, exportJWK, SignJWT } from 'jose'
import { PrismaClient } from '@prisma/client'
import { settings } from '../src/config.js'
import { digest, token } from '../src/auth.js'
import { buildApp } from '../src/app.js'

test('Apple 登录验证本地签名、受众、一次性 nonce 和已有用户策略', async (t) => {
  const cfg = settings()
  assert.equal(cfg.dbName, 'admin_v2_test')
  const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
  const app = await buildApp(cfg, db)
  t.after(() => app.close())
  const publicId = token().slice(0, 16),
    key = token()
  const { id: appId } = await db.app.create({
    data: {
      publicId,
      name: 'Apple Test',
      locale: 'en',
      keys: { create: { prefix: key.slice(0, 6), keyHash: digest(key) } },
      features: { create: ['profile', 'appleLogin'].map((key) => ({ key, enabled: true, config: {} })) },
    },
  })
  const audience = 'com.example.' + publicId
  const before = process.env.APPLE_CLIENT_IDS
  t.after(() => {
    if (before === undefined) delete process.env.APPLE_CLIENT_IDS
    else process.env.APPLE_CLIENT_IDS = before
  })
  process.env.APPLE_CLIENT_IDS = JSON.stringify({ [publicId]: [audience] })
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  const jwk = await exportJWK(publicKey)
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(String(url), 'https://appleid.apple.com/auth/keys')
    return Response.json({ keys: [{ ...jwk, kid: 'test', alg: 'RS256' }] })
  })
  async function post(path: string, payload: object, status: number) {
    const response = await app.inject({
      method: 'POST',
      url: '/api/v2/auth/apple' + path,
      headers: { 'x-app-id': publicId, 'x-app-key': key },
      payload,
    })
    assert.equal(response.statusCode, status)
    return response.json().data
  }
  async function sign(nonce: string, aud = audience, sub = 'one') {
    return new SignJWT({ nonce: digest(nonce) })
      .setIssuedAt()
      .setExpirationTime('5m')
      .setProtectedHeader({ kid: 'test', alg: 'RS256' })
      .setIssuer('https://appleid.apple.com')
      .setAudience(aud)
      .setSubject(sub)
      .sign(privateKey)
  }
  const { nonce } = await post('/nonce', {}, 200)
  await post('', { nonce, identityToken: await sign(nonce, 'wrong') }, 401)
  await post('', { nonce, identityToken: await sign('wrong') }, 401)
  const identityToken = await sign(nonce)
  const user = await post('', { nonce, identityToken }, 200)
  await post('', { nonce, identityToken }, 401)
  await db.appFeature.update({
    where: { appId_key: { appId, key: 'appleLogin' } },
    data: { config: { value: 'existing' } },
  })
  const next = await post('/nonce', {}, 200)
  await post('', { ...next, identityToken: await sign(next.nonce, audience, 'two') }, 403)
  const existing = await post('', { ...next, identityToken: await sign(next.nonce) }, 200)
  assert.equal(existing.user.id, user.user.id)
})
