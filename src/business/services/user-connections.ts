import { stage } from '../services/realtime-events.js'
import { prisma } from '../lib/prisma.js'
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js'
import { socialTransaction, lockActiveUsers, ensureNotBlocked } from './social-common.js'
import { createNotification } from './notifications.js'

export async function setUserInteraction(
  appId: string,
  ownerId: string,
  targetId: string,
  kind: 'like' | 'favorite',
  enabled: boolean,
) {
  if (ownerId === targetId) badRequest('不能对自己执行此操作')
  return socialTransaction(async (tx) => {
    await lockActiveUsers(tx, appId, [ownerId, targetId])
    if (!enabled) {
      const removed = await tx.userInteraction.deleteMany({ where: { appId, ownerId, targetId, kind } })
      if (removed.count && kind === 'favorite')
        stage(tx, { appId, channel: 'friends', type: 'user.favorite.updated', users: [ownerId], data: { targetId, favorited: false } })
      return { [kind === 'like' ? 'liked' : 'favorited']: false }
    }
    await ensureNotBlocked(tx, appId, ownerId, targetId)
    const exists = await tx.userInteraction.findUnique({
      where: { appId_ownerId_targetId_kind: { appId, ownerId, targetId, kind } },
    })
    if (!exists) {
      await tx.userInteraction.create({ data: { appId, ownerId, targetId, kind } })
      // 收藏只同步到操作者本人的其他会话。
      if (kind === 'favorite')
        stage(tx, { appId, channel: 'friends', type: 'user.favorite.updated', users: [ownerId], data: { targetId, favorited: true } })
      if (kind === 'like')
        await createNotification(tx, {
          appId,
          userId: targetId,
          type: 'user_like',
          title: 'New like',
          body: 'Someone liked your profile',
          targetType: 'user',
          targetId: ownerId,
        })
    }
    return { [kind === 'like' ? 'liked' : 'favorited']: true }
  })
}

export async function createConnectionRequest(
  appId: string,
  senderId: string,
  recipientId: string,
  message?: string,
) {
  if (senderId === recipientId) badRequest('不能向自己发送请求')
  if (message !== undefined && (typeof message !== 'string' || message.length > 500))
    badRequest('请求留言不能超过 500 个字符')
  return socialTransaction(async (tx) => {
    await lockActiveUsers(tx, appId, [senderId, recipientId])
    await ensureNotBlocked(tx, appId, senderId, recipientId)
    const pendingKey = [senderId, recipientId].sort().join(':')
    const existing = await tx.connectionRequest.findUnique({
      where: { appId_pendingKey: { appId, pendingKey } },
    })
    if (existing) {
      if (existing.senderId !== senderId)
        throw new AppError(409, 'INCOMING_REQUEST_EXISTS', '对方已发送请求，请在收到的请求中处理')
      return { request: existing, idempotent: true }
    }
    const follows = await tx.userFollow.count({
      where: {
        appId,
        OR: [
          { followerId: senderId, followingId: recipientId },
          { followerId: recipientId, followingId: senderId },
        ],
      },
    })
    if (follows === 2) throw new AppError(409, 'ALREADY_CONNECTED', '双方已互相关注')
    const request = await tx.connectionRequest.create({
      data: { appId, senderId, recipientId, pendingKey, message: message?.trim() || null },
    })
    await createNotification(tx, {
      appId,
      userId: recipientId,
      type: 'connection_request',
      title: 'New connection request',
      body: message?.trim() || 'You have a new connection request',
      targetType: 'connection_request',
      targetId: request.id,
    })
    stage(tx, {
      appId,
      channel: 'friends',
      type: 'friend.request.created',
      actor: senderId,
      users: [senderId, recipientId],
      data: { requestId: request.id },
    })
    return { request, idempotent: false }
  })
}
export async function respondConnectionRequest(
  appId: string,
  userId: string,
  id: string,
  action: 'accept' | 'reject' | 'cancel',
) {
  const original = await prisma.connectionRequest.findFirst({
    where: { appId, id, OR: [{ senderId: userId }, { recipientId: userId }] },
  })
  if (!original) notFound('请求不存在')
  const nextStatus = action === 'accept' ? 'accepted' : action === 'reject' ? 'declined' : 'cancelled'
  if ((action === 'cancel' ? original.senderId : original.recipientId) !== userId) forbidden('无权处理此请求')
  return socialTransaction(async (tx) => {
    await lockActiveUsers(tx, appId, [original.senderId, original.recipientId])
    const request = await tx.connectionRequest.findFirstOrThrow({ where: { appId, id } })
    if (request.status === nextStatus) return request
    if (request.status !== 'pending') throw new AppError(409, 'REQUEST_FINISHED', '请求已处理')
    if (action === 'accept') {
      await ensureNotBlocked(tx, appId, request.senderId, request.recipientId)
      await tx.userFollow.createMany({
        data: [
          { appId, followerId: request.senderId, followingId: request.recipientId },
          { appId, followerId: request.recipientId, followingId: request.senderId },
        ],
        skipDuplicates: true,
      })
    }
    const updated = await tx.connectionRequest.update({
      where: { id },
      data: { status: nextStatus, pendingKey: null },
    })
    if (action !== 'cancel')
      await createNotification(tx, {
        appId,
        userId: request.senderId,
        type: 'connection_request_result',
        title: 'Connection request updated',
        body: nextStatus,
        targetType: 'connection_request',
        targetId: id,
      })
    stage(tx, {
      appId,
      channel: 'friends',
      type: 'friend.request.' + nextStatus,
      actor: userId,
      users: [request.senderId, request.recipientId],
      data: { requestId: id },
    })
    return updated
  })
}
