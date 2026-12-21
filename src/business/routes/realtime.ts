import { confirmForeground, pruneAcks } from '../services/push-events.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { randomUUID } from 'node:crypto'
import { WebSocket, WebSocketServer } from 'ws'
import { randomToken, sha256 } from '../lib/crypto.js'
import { unreadCounts } from '../services/realtime-unread.js'
import { prisma } from '../lib/prisma.js'
import { AppError, badRequest, forbidden } from '../lib/errors.js'
import { jsonObject } from '../lib/http.js'
import { audience, channels, subscribe, type Change, type Channel } from '../services/realtime-events.js'

const key = 'realtime'
const path = '/api/v2/realtime'
type Rule = { unread: boolean; enabled: boolean; channels: Channel[] }
type Identity = { appId: string; userId: string; sessionId: string; deviceId: string }
export type OnlineRow = { userId: string; connectedAt: number; lastPong: number; pending: number }
type Client = Identity & {
  socket: WebSocket
  connectedAt: number
  lastPong: number
  pending: Map<string, number>
}

async function settings(appId: string): Promise<Rule> {
  const enabled = await prisma.appFeature.findMany({ where: { appId, enabled: true } })
  const row = enabled.find((row) => row.key === key)
  return {
    enabled: !!row,
    unread: jsonObject(row?.config).value === 'on',
    channels: channels.filter((channel) =>
      enabled.some(
        (f) =>
          f.key === ({ friends: 'social', notifications: 'profile' } as Record<string, string>)[channel] ||
          f.key === channel,
      ),
    ),
  }
}

async function activeSessions(appId: string, devices: Pick<Identity, 'sessionId'>[]) {
  const rows = await prisma.userSession.findMany({
    where: {
      appId,
      id: { in: devices.map((d) => d.sessionId) },
      revokedAt: null,
      expiresAt: { gt: new Date() },
      user: { app: { active: true }, appId, status: 'active', deletedAt: null },
    },
    select: { id: true, userId: true },
  })
  return new Map(rows.map((row) => [row.id, row.userId]))
}

async function requireRealtime(request: FastifyRequest) {
  const appId = request.appContext.id
  const userId = request.currentUser!.id
  const sessionId = request.authToken?.sessionId
  if (!sessionId || (await activeSessions(appId, [{ sessionId }])).get(sessionId) !== userId) {
    throw new AppError(401, 'SESSION_INVALID', '请重新登录')
  }
  const rule = await settings(appId)
  if (!rule.enabled) forbidden('当前应用未开启实时消息')
  return { appId, userId, sessionId, rule }
}

function send(client: Client, type: string, data: object, eventId: string = randomUUID()) {
  const socket = client.socket
  if (socket.readyState !== WebSocket.OPEN) return
  if (socket.bufferedAmount > 262144 || client.pending.size >= 128) return socket.close(1013, 'resync')
  const timestamp = Date.now()
  client.pending.set(eventId, timestamp)
  socket.send(JSON.stringify({ eventId, type, timestamp, data }))
}

export function installRealtime(app: FastifyInstance) {
  const tickets = new Map<string, Identity & { expires: number }>()
  const clients = new Map<string, Set<Client>>()
  const server = new WebSocketServer({
    noServer: true,
    maxPayload: 1024,
    perMessageDeflate: false,
    clientTracking: false,
  })
  const queues = new Map<string, Promise<void>>()
  const backlog = new Map<string, number>()
  let closing = false
  app.server.on('realtimeStats', (appId: string, reply: (rows: OnlineRow[], queued: number) => void) => {
    const rows = Array.from(clients.get(appId) ?? [], client => ({
      userId: client.userId, connectedAt: client.connectedAt, lastPong: client.lastPong, pending: client.pending.size,
    }))
    reply(rows, backlog.get(appId) ?? 0)
  })

  function disconnect(appId: string) {
    for (const [id, ticket] of tickets) if (ticket.appId === appId) tickets.delete(id)
    for (const client of clients.get(appId) ?? []) client.socket.close(4003, 'disabled')
  }

  async function deliver(event: Change) {
    const { appId, channel, type, data } = event
    const rule = await settings(appId)
    if (!rule.enabled) return disconnect(appId)
    if (!rule.channels.includes(channel)) return
    const recipients = await audience(event)
    const targets = [...(clients.get(appId) ?? [])].filter((c) => recipients.has(c.userId))
    if (!targets.length) return
    const valid = await activeSessions(appId, targets)
    const id = event.pushId ?? randomUUID()
    const unreadId = randomUUID()
    for (const client of targets) {
      if (valid.get(client.sessionId) !== client.userId) {
        client.socket.close(4001, 'session')
        continue
      }
      send(client, type, data, id)
      if (rule.unread && (channel === 'direct' || channel === 'groups' || channel === 'notifications')) {
        send(client, 'unread.updated', { channel }, unreadId)
      }
    }
  }

  const unsubscribe = subscribe((event) => {
    const { appId } = event
    if (!clients.get(appId)?.size) return
    const queued = backlog.get(appId) ?? 0
    if (queued >= 1000) {
      for (const client of clients.get(appId) ?? []) client.socket.close(1013, 'resync')
      return
    }
    backlog.set(appId, queued + 1)
    // 每个应用按提交顺序分发，业务请求不用等待网络发送。
    const job = (queues.get(appId) ?? Promise.resolve())
      .then(() => deliver(event))
      .catch(() => {
        app.log.warn({ appId }, '实时同步失败，请客户端重连补拉')
        for (const client of clients.get(appId) ?? []) client.socket.close(1011, 'resync')
      })
    queues.set(appId, job)
    void job.then(() => {
      if (queues.get(appId) === job) {
        queues.delete(appId)
        backlog.delete(appId)
      } else {
        backlog.set(appId, (backlog.get(appId) ?? 1) - 1)
      }
    })
  })

  app.server.on('sessionRevoked', (appId: string, sessionId: string) => {
    for (const client of clients.get(appId) ?? [])
      if (client.sessionId === sessionId) client.socket.close(4001, 'session')
  })

  app.get(
    '/realtime' + '/unread',
    { preHandler: [app.resolveApp, app.requireUser] },
    async (request, reply) => {
      const { appId, userId } = await requireRealtime(request)
      reply.header('Cache-Control', 'no-store')
      return { data: await unreadCounts(appId, userId), meta: {} }
    },
  )

  app.post(
    '/realtime' + '/ticket',
    { preHandler: [app.resolveApp, app.requireUser] },
    async (request, reply) => {
      const { appId, userId, sessionId, rule } = await requireRealtime(request)
      const { deviceId } = jsonObject(request.body)
      if (typeof deviceId !== 'string' || !/^[a-zA-Z0-9_.:-]{1,128}$/.test(deviceId))
        badRequest('请提供有效的设备安装标识')
      const identity = { appId, userId, sessionId, deviceId }
      const ticket = randomToken()
      for (const [id, item] of tickets) {
        if (item.expires <= Date.now() || (item.sessionId === sessionId && item.deviceId === deviceId))
          tickets.delete(id)
      }
      if (tickets.size >= 10000) throw new AppError(429, 'REALTIME_BUSY', '请稍后重试')
      tickets.set(sha256(ticket), { ...identity, expires: Date.now() + 30000 })
      reply.header('Cache-Control', 'no-store')
      return { data: { ticket, expiresIn: 30, path, channels: rule.channels }, meta: {} }
    },
  )

  app.server.on('upgrade', (request, socket, head) => {
    socket.on('error', () => socket.destroy())
    const protocol = request.headers['sec-websocket-protocol']
    if (closing || request.url !== path || !protocol || !/^rt\.[\w-]{43}$/.test(protocol))
      return socket.destroy()
    const digest = sha256(protocol.slice(3))
    const ticket = tickets.get(digest)
    tickets.delete(digest)
    if (!ticket || ticket.expires <= Date.now()) return socket.destroy()
    const { appId, userId, sessionId, deviceId } = ticket
    const timeout = setTimeout(() => socket.destroy(), 5000)
    void Promise.all([settings(appId), activeSessions(appId, [ticket])])
      .then(([rule, valid]) => {
        if (
          closing ||
          socket.destroyed ||
          ticket.expires <= Date.now() ||
          !rule.enabled ||
          valid.get(sessionId) !== userId
        )
          return socket.destroy()
        server.handleUpgrade(request, socket, head, (ws) => {
          const pool = clients.get(appId) ?? new Set<Client>()
          ws.on('error', () => ws.terminate())
          const siblings = [...pool].filter((c) => c.sessionId === sessionId)
          for (const old of siblings) if (old.deviceId === deviceId) old.socket.close(4000, 'replaced')
          if (siblings.filter((c) => c.socket.readyState === WebSocket.OPEN).length >= 8)
            return ws.close(1013, 'limit')
          const client: Client = {
            appId,
            userId,
            sessionId,
            deviceId,
            socket: ws,
            connectedAt: Date.now(),
            lastPong: Date.now(),
            pending: new Map(),
          }
          pool.add(client)
          clients.set(appId, pool)
          ws.on('close', () => {
            pool.delete(client)
            if (!pool.size) clients.delete(appId)
          })
          ws.on('pong', () => {
            client.lastPong = Date.now()
          })
          ws.on('message', (raw, binary) => {
            try {
              const ack = JSON.parse(raw.toString())
              if (binary || ack.type !== 'ack' || typeof ack.eventId !== 'string')
                return ws.close(1008, 'ack only')
              if (client.pending.delete(ack.eventId) && ack.foreground === true) {
                confirmForeground(appId, sessionId, deviceId, ack.eventId)
              }
            } catch {
              ws.close(1008, 'invalid ack')
            }
          })
          send(client, 'sync.required', { channels: rule.channels, heartbeat: 25, timeout: 60 })
        })
      })
      .catch(() => socket.destroy())
      .finally(() => clearTimeout(timeout))
  })

  let nextPing = Date.now() + 25000
  const timer = setInterval(() => {
    const now = Date.now()
    const ping = now >= nextPing
    if (ping) {
      nextPing = now + 25000
      pruneAcks()
    }
    for (const [id, ticket] of tickets) if (ticket.expires <= now) tickets.delete(id)
    for (const [appId, pool] of clients) {
      const batch = [...pool]
      for (const client of batch) {
        const oldest = client.pending.values().next().value ?? now
        if (now - Math.min(client.lastPong, oldest) >= 60000) client.socket.terminate()
        else if (ping && client.socket.readyState === WebSocket.OPEN) client.socket.ping()
      }
      if (!ping) continue
      void Promise.all([settings(appId), activeSessions(appId, batch)])
        .then(([rule, valid]) => {
          if (!rule.enabled) return disconnect(appId)
          for (const client of batch)
            if (valid.get(client.sessionId) !== client.userId) client.socket.close(4001, 'session')
        })
        .catch(() => disconnect(appId))
    }
  }, 5000)
  timer.unref()
  app.addHook('preClose', async () => {
    closing = true
    unsubscribe()
    clearInterval(timer)
    tickets.clear()
    for (const pool of clients.values()) for (const client of pool) client.socket.terminate()
    server.close()
    await Promise.all(queues.values())
  })
}
