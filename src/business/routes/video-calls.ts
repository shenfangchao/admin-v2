import { loadVideoPolicy, rtcCredentials, ringMs, disconnectMs, tokenSeconds } from '../services/video-settings.js'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Prisma, type VideoCall } from '@prisma/client'
import agora from 'agora-token'
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js'
import { prisma } from '../lib/prisma.js'
import { friends, requireFriends } from '../services/social-common.js'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
type Transaction = Prisma.TransactionClient

async function availablePeer(db: Transaction, appId: string, userId: string, now: Date) {
  const peer = await db.videoPresence.findFirst({
    where: {
      userId,
      seenAt: { gt: new Date(now.getTime() - 12_000) },
      user: { appId, status: 'active', deletedAt: null },
    },
  })
  if (!peer) return null
  const session = await db.userSession.findFirst({
    where: { id: peer.sessionId, userId, appId, revokedAt: null, expiresAt: { gt: now } },
    select: { id: true },
  })
  return session ? peer : null
}

function present(call: VideoCall) {
  const { id, callerId, calleeId, status, createdAt, acceptedAt, endedAt } = call
  return {
    id,
    callerId,
    calleeId,
    status,
    createdAt,
    acceptedAt,
    endedAt,
    ringExpiresAt: status === 'ringing' ? new Date(createdAt.getTime() + ringMs) : null,
  }
}

function conflict(message: string): never {
  throw new AppError(409, 'CALL_STATE_CONFLICT', message)
}

// 所有状态变更都先锁定通话，避免并发接听、挂断或心跳覆盖终态。
async function lockedCall(tx: Transaction, appId: string, id: string, userId: string) {
  await tx.$queryRaw`SELECT id FROM video_calls WHERE id = ${id} AND app_id = ${appId}
    AND (caller_id = ${userId} OR callee_id = ${userId}) FOR UPDATE`
  const call = await tx.videoCall.findFirst({
    where: { id, appId, OR: [{ callerId: userId }, { calleeId: userId }] },
  })
  if (!call) notFound('通话不存在')
  if (call.endedAt) return call

  if (!(await friends(tx, appId, call.callerId, call.calleeId)))
    return tx.videoCall.update({ where: { id }, data: { status: 'ended', endedAt: new Date() } })
  const ringing = call.status === 'ringing'
  let deadline = call.createdAt.getTime() + ringMs
  if (!ringing) deadline = Math.min(call.callerSeenAt.getTime(), call.calleeSeenAt.getTime()) + disconnectMs
  if (Date.now() < deadline) return call
  return tx.videoCall.update({
    where: { id },
    data: { status: ringing ? 'missed' : 'disconnected', endedAt: new Date(deadline) },
  })
}

async function activeCall(tx: Transaction, appId: string, userId: string) {
  const row = await tx.videoCall.findFirst({
    where: { appId, endedAt: null, OR: [{ callerId: userId }, { calleeId: userId }] },
    select: { id: true },
  })
  if (!row) return null
  const call = await lockedCall(tx, appId, row.id, userId)
  return call.endedAt ? null : call
}

function checkSession(call: VideoCall, userId: string, sessionId: string) {
  const expected = call.callerId === userId ? call.callerSession : call.calleeSession
  if (expected !== sessionId) forbidden('通话已绑定其他登录设备')
}

const transactionOptions = { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }

export default async function videoCalls(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)
  app.addHook('preHandler', async (request, reply) => {
    reply.header('Cache-Control', 'no-store')
    const id = request.authToken?.sessionId
    if (
      !id ||
      !(await prisma.userSession.findFirst({
        where: {
          id,
          userId: request.currentUser!.id,
          appId: request.appContext.id,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        select: { id: true },
      }))
    )
      throw new AppError(401, 'SESSION_INVALID', '请重新登录')
  })

  app.get<{ Params: { userId: string } }>('/calls/availability/:userId', async (request) => {
    const { userId } = request.params
    const callerId = request.currentUser!.id
    if (!uuid.test(userId) || userId === callerId) badRequest('无效的对方用户 ID')
    const config = await loadVideoPolicy(request.appContext)
    const appId = request.appContext.id
    const available =
      config.allows(callerId) &&
      config.allows(userId) &&
      (await friends(prisma, appId, callerId, userId)) &&
      Boolean(await availablePeer(prisma, appId, userId, new Date()))
    return { data: { available }, meta: {} }
  })

  app.post('/calls/heartbeat', async (request) => {
    const userId = request.currentUser!.id
    const sessionId = request.authToken!.sessionId!
    const enabled = (await loadVideoPolicy(request.appContext)).allows(userId)
    const call = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM User WHERE id = ${userId} FOR UPDATE`
      const current = await activeCall(tx, request.appContext.id, userId)
      const now = new Date()
      if (current) {
        checkSession(current, userId, sessionId)
        if (current.status === 'accepted') {
          await tx.videoCall.update({
            where: { id: current.id },
            data: current.callerId === userId ? { callerSeenAt: now } : { calleeSeenAt: now },
          })
        }
      }
      if (enabled) {
        await tx.$executeRaw`INSERT INTO video_presence (user_id, session_id, seen_at)
          VALUES (${userId}, ${sessionId}, ${now})
          ON DUPLICATE KEY UPDATE session_id = ${sessionId}, seen_at = ${now}`
      }
      return current
    }, transactionOptions)
    return { data: { enabled, call: call ? present(call) : null }, meta: {} }
  })

  app.post<{ Body: { calleeId: string; requestId: string } }>('/calls', async (request) => {
    const { calleeId, requestId } = request.body ?? {}
    const callerId = request.currentUser!.id
    const callerSession = request.authToken!.sessionId!
    const appId = request.appContext.id
    if (
      typeof calleeId !== 'string' ||
      !uuid.test(calleeId) ||
      calleeId === callerId ||
      typeof requestId !== 'string' ||
      !uuid.test(requestId)
    )
      badRequest('请提供有效的 calleeId 和 requestId')
    const config = await loadVideoPolicy(request.appContext)
    if (!config.allows(callerId) || !config.allows(calleeId)) forbidden('视频通话未开放')

    const call = await prisma.$transaction(async (tx) => {
      // 固定加锁顺序，互拨或多人同时拨给同一用户时只创建一条通话。
      const ids = [callerId, calleeId].sort()
      for (const id of ids) {
        const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM User WHERE id = ${id}
          AND appId = ${appId} AND status = 'active' AND deleted_at IS NULL FOR UPDATE`
        if (!rows.length) notFound('用户不存在')
      }
      await requireFriends(tx, appId, callerId, calleeId)
      const previous = await tx.videoCall.findUnique({
        where: { callerId_requestId: { callerId, requestId } },
      })
      if (previous) {
        if (previous.calleeId !== calleeId) conflict('请求编号已使用')
        checkSession(previous, callerId, callerSession)
        return lockedCall(tx, appId, previous.id, callerId)
      }
      for (const id of ids) {
        if (await activeCall(tx, appId, id)) throw new AppError(409, 'CALL_BUSY', '用户忙线中')
      }
      const now = new Date()
      const peer = await availablePeer(tx, appId, calleeId, now)
      if (!peer) throw new AppError(409, 'CALL_UNAVAILABLE', '对方暂时无法接听')
      return tx.videoCall.create({
        data: {
          appId,
          requestId,
          callerId,
          calleeId,
          callerSession,
          calleeSession: peer.sessionId,
          status: 'ringing',
          createdAt: now,
          callerSeenAt: now,
          calleeSeenAt: now,
        },
      })
    }, transactionOptions)
    return { data: present(call), meta: {} }
  })

  async function handle(request: FastifyRequest, id: string, action: string) {
    if (!uuid.test(id)) badRequest('无效的通话 ID')
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const call = await prisma.$transaction(async (tx) => {
      const current = await lockedCall(tx, appId, id, userId)
      checkSession(current, userId, request.authToken!.sessionId!)
      if (action === 'get') return current
      if (current.endedAt) {
        const target = { cancel: 'cancelled', reject: 'rejected', end: 'ended' }[action]
        if (target === current.status) return current
        conflict('通话已经结束')
      }
      const caller = current.callerId === userId
      if (caller && (action === 'accept' || action === 'reject')) forbidden()
      if (!caller && action === 'cancel') forbidden()
      if (action === 'accept' || action === 'token') {
        const config = await loadVideoPolicy(request.appContext, tx)
        const peerId = caller ? current.calleeId : current.callerId
        const peer = await tx.userSession.findFirst({
          where: {
            id: caller ? current.calleeSession : current.callerSession,
            userId: peerId,
            appId,
            revokedAt: null,
            expiresAt: { gt: new Date() },
            user: { status: 'active', deletedAt: null },
          },
          select: { id: true },
        })
        if (
          !peer ||
          !config.allows(userId) ||
          !config.allows(peerId) ||
          !(await friends(tx, appId, userId, peerId))
        )
          forbidden('无法加入视频通话')
        if (current.status === 'accepted') return current
        if (action === 'token') conflict('等待对方接听')
        const now = new Date()
        return tx.videoCall.update({
          where: { id },
          data: { status: 'accepted', acceptedAt: now, callerSeenAt: now, calleeSeenAt: now },
        })
      }
      if ((action === 'end') !== (current.status === 'accepted')) conflict('通话状态已变化')
      const status = { cancel: 'cancelled', reject: 'rejected', end: 'ended' }[action]
      if (!status) badRequest('无效的通话操作')
      return tx.videoCall.update({ where: { id }, data: { status, endedAt: new Date() } })
    }, transactionOptions)

    if (action !== 'token') return { data: present(call), meta: {} }
    if (call.endedAt) conflict('通话已结束')
    const config = rtcCredentials()
    const uid = call.callerId === userId ? 1 : 2
    const channelName = 'video_' + call.id
    const token = agora.RtcTokenBuilder.buildTokenWithUid(
      config.appId,
      config.certificate,
      channelName,
      uid,
      agora.RtcRole.PUBLISHER,
      tokenSeconds,
      tokenSeconds,
    )
    if (!token) throw new AppError(503, 'RTC_TOKEN_FAILED', '通话凭证签发失败')
    return { data: { agoraAppId: config.appId, channelName, uid, token, expiresIn: tokenSeconds }, meta: {} }
  }

  app.get<{ Params: { id: string } }>('/calls/:id', (request) => handle(request, request.params.id, 'get'))
  for (const action of ['accept', 'reject', 'cancel', 'end', 'token']) {
    app.post<{ Params: { id: string } }>('/calls/:id/' + action, (request) =>
      handle(request, request.params.id, action),
    )
  }
}
