import { createCipheriv, createDecipheriv, createPrivateKey, randomBytes } from 'node:crypto'
import { connect, type ClientHttp2Session } from 'node:http2'
import { SignJWT } from 'jose'
import type { PushConfig } from '@prisma/client'
import { AppError, badRequest } from '../lib/errors.js'

export function transport() {
  const mode = process.env.PUSH_TRANSPORT
  return mode === 'mock' || mode === 'apns' ? mode : 'off'
}

function encryptionKey() {
  const key = Buffer.from(process.env.PUSH_ENCRYPTION_KEY ?? '', 'base64')
  if (key.length !== 32) throw new AppError(503, 'PUSH_KEY_MISSING', '服务端未配置推送加密密钥')
  return key
}

export function seal(value: string, context: string) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv)
  cipher.setAAD(Buffer.from(context))
  const body = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
}

export function unseal(value: string, context: string) {
  const data = Buffer.from(value, 'base64')
  const cipher = createDecipheriv('aes-256-gcm', encryptionKey(), data.subarray(0, 12))
  cipher.setAAD(Buffer.from(context))
  cipher.setAuthTag(data.subarray(12, 28))
  return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString('utf8')
}

export function validateKey(pem: string) {
  try {
    if (pem.length <= 8192 && pem.trim().startsWith('-----BEGIN PRIVATE KEY-----')) {
      const key = createPrivateKey(pem)
      if (key.asymmetricKeyDetails?.namedCurve === 'prime256v1') return
    }
  } catch {
    /* 统一返回校验错误，不记录私钥 */
  }
  badRequest('请提供有效的 Apple APNs .p8 私钥')
}

export type Delivery = {
  id: string
  token: string
  environment: string
  payload: {
    aps: { alert: { title: string; body: string }; sound: string; badge: number }
    type: string
    targetId: string
  }
}
export type Receipt = { status: number; reason?: string; apnsId?: string }
export type Sender = (config: PushConfig, delivery: Delivery) => Promise<Receipt>

export function createProvider(open: (url: string) => ClientHttp2Session = connect) {
  const tokens = new Map<string, { value: string; until: number; revision: string }>()
  const connections = new Map<string, ClientHttp2Session>()

  async function authorization(config: PushConfig) {
    const previous = tokens.get(config.appId)
    const now = Math.floor(Date.now() / 1000)
    if (previous && previous.revision !== config.revision) reset(config.appId)
    else if (previous && previous.until > now) return previous.value
    const key = createPrivateKey(unseal(config.secret!, config.appId + ':apns'))
    const value = await new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: config.keyId })
      .setIssuer(config.teamId)
      .setIssuedAt(now)
      .sign(key)
    tokens.set(config.appId, { value, until: now + 3000, revision: config.revision })
    return value
  }

  function reset(appId: string) {
    tokens.delete(appId)
    for (const [id, session] of connections) {
      if (id.startsWith(appId + ':')) {
        connections.delete(id)
        session.close()
      }
    }
  }

  const send: Sender = async (config, delivery) => {
    const mode = transport()
    if (config.transport !== mode || mode === 'off') return { status: 403, reason: 'TransportDisabled' }
    if (mode === 'mock') return { status: 200, apnsId: delivery.id }
    const jwt = await authorization(config)
    const name = config.appId + ':' + delivery.environment
    let session = connections.get(name)
    if (!session || session.closed || session.destroyed) {
      const host = delivery.environment === 'production' ? 'api.push.apple.com' : 'api.sandbox.push.apple.com'
      const connection = open('https://' + host)
      connection.on('error', () => connection.destroy())
      connection.on('goaway', () => connection.close())
      connection.on('close', () => {
        if (connections.get(name) === connection) connections.delete(name)
      })
      connection.setTimeout(120000, () => connection.close())
      connections.set(name, connection)
      session = connection
    }
    const stream = session.request({
      ':method': 'POST',
      ':path': '/3/device/' + delivery.token,
      authorization: 'bearer ' + jwt,
      'apns-topic': config.bundleId,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'apns-id': delivery.id,
      'apns-collapse-id': delivery.id,
      'apns-expiration': '0',
    })
    return new Promise<Receipt>((resolve) => {
      let status = 0
      let apnsId: string | undefined
      let body = ''
      const timer = setTimeout(() => {
        resolve({ status: 0 })
        stream.close()
      }, 10000)
      stream.on('response', (headers) => {
        status = Number(headers[':status'])
        apnsId = String(headers['apns-id'] ?? delivery.id)
      })
      stream.on('data', (chunk) => {
        body += chunk
      })
      stream.on('error', () => resolve({ status: 0 }))
      stream.on('close', () => {
        clearTimeout(timer)
        resolve({ status: 0 })
      })
      stream.on('end', () => {
        clearTimeout(timer)
        try {
          const reason = body ? JSON.parse(body).reason : undefined
          if (reason === 'ExpiredProviderToken') tokens.delete(config.appId)
          resolve({ status, reason, apnsId })
        } catch {
          resolve({ status: 0 })
        }
      })
      stream.end(JSON.stringify(delivery.payload))
    })
  }
  return {
    send,
    reset,
    close: () => {
      for (const session of connections.values()) session.destroy()
    },
  }
}
