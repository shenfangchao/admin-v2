import { inboxRules, inboxType, renderInboxText } from './inbox-rules.js'
import type { Notification, Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { activityText } from './notifications.js'

function field(data: Prisma.JsonValue, key: string) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null
  const value = data[key]
  return typeof value === 'string' ? value : null
}

// 旧记录只存业务主键。按页批量关联，避免回写历史通知或按行查用户。
export async function notificationViews(
  appId: string,
  userId: string,
  profile: string,
  rows: Notification[],
) {
  if (!rows.length) return []
  const { rules } = await inboxRules(prisma, appId)
  const requestIds: string[] = []
  const invitationIds: string[] = []
  for (const row of rows) {
    if (row.targetType === 'connection_request' && row.targetId) requestIds.push(row.targetId)
    const invitationId = field(row.data, 'invitationId')
    if (row.type === 'room_invite' && invitationId) invitationIds.push(invitationId)
  }
  const requests = requestIds.length ? await prisma.connectionRequest.findMany({
    where: { appId, id: { in: requestIds }, OR: [{ senderId: userId }, { recipientId: userId }] },
    select: { id: true, senderId: true, recipientId: true, status: true },
  }) : []
  const invitations = invitationIds.length ? await prisma.roomInvitation.findMany({
    where: { appId, id: { in: invitationIds }, inviteeId: userId },
    select: { id: true, inviterId: true, roomId: true },
  }) : []
  const byRequest = new Map(requests.map(item => [item.id, item]))
  const byInvitation = new Map(invitations.map(item => [item.id, item]))
  const items = rows.map(row => {
    let actorId = null
    let status = null
    if (row.targetType === 'connection_request' && row.targetId) {
      const request = byRequest.get(row.targetId)
      if (request) {
        actorId = request.senderId === userId ? request.recipientId : request.senderId
        status = request.status
      }
    } else if (row.type === 'room_invite') {
      const invitation = byInvitation.get(field(row.data, 'invitationId') ?? '')
      if (invitation && invitation.roomId === row.targetId) actorId = invitation.inviterId
    } else if (row.targetType === 'user' && row.type !== 'system') {
      actorId = row.targetId
    } else if (Object.hasOwn(activityText, row.type)) {
      actorId = field(row.data, 'actorId')
    }
    return { row, actorId, status }
  })
  const ids = items.flatMap(item => item.actorId ? [item.actorId] : [])
  const where: Prisma.UserWhereInput = {
    appId, id: { in: ids }, status: 'active', deletedAt: null,
    userBlockByBlockerId: { none: { appId, blockedId: userId } },
    userBlockByBlockedId: { none: { appId, blockerId: userId } },
  }
  if (profile === 'friends') {
    where.userFollowByFollowerId = { some: { appId, followingId: userId } }
    where.userFollowByFollowingId = { some: { appId, followerId: userId } }
  }
  const users = ids.length && (profile === 'all' || profile === 'friends')
    ? await prisma.user.findMany({ where, select: { id: true, displayName: true, avatarUrl: true } })
    : []
  const actors = new Map(users.map(user => [user.id, user]))
  return items.map(({ row, actorId, status }) => {
    const actor = actorId ? actors.get(actorId) ?? null : null
    let title = row.title
    let body = row.body
    let destination: { type: string; id: string } | null = null
    if (row.type === 'system' && row.targetType === 'user' && row.targetId) {
      destination = { type: 'user', id: row.targetId }
    } else if (row.type === 'connection_request_result') {
      const result = status ?? row.body
      if (result === 'accepted' || result === 'declined') {
        title = result === 'accepted' ? 'Friend request accepted' : 'Friend request declined'
        body = actor ? actor.displayName + ' ' + result + ' your friend request.' : 'Your friend request was ' + result + '.'
        if (actor && result === 'accepted') destination = { type: 'user', id: actor.id }
      }
    } else if (row.type === 'connection_request') {
      if (actor) title = actor.displayName + ' sent you a friend request'
      if (status === 'pending' && row.targetId) destination = { type: 'connection_request', id: row.targetId }
      else if (status === 'accepted' && actor) destination = { type: 'user', id: actor.id }
    } else if (row.targetType === 'user' && actor) {
      destination = { type: 'user', id: actor.id }
      if (row.type === 'user_like') body = actor.displayName + ' liked your profile.'
    } else if (row.targetId && row.targetType && ['room', 'note', 'list'].includes(row.targetType)) {
      destination = { type: row.targetType, id: row.targetId }
      if (actor && Object.hasOwn(activityText, row.type)) {
        body = actor.displayName + ' ' + activityText[row.type as keyof typeof activityText][2]
      }
    }
    // 按当前资料权限渲染，不能用模板恢复已隐藏的昵称。
    const template = rules[inboxType(row.type, row.body)]
    if (template && row.type !== 'system') {
      const values = { title, body, actorName: actor?.displayName || 'Someone' }
      if (template.title) title = renderInboxText(template.title, values)
      if (template.body) body = renderInboxText(template.body, values)
    }
    // 新增事件的内部关联字段不能绕过资料可见范围。
    let data = row.data
    if (Object.hasOwn(activityText, row.type) && data && typeof data === 'object' && !Array.isArray(data)) {
      data = { ...data }
      delete data.actorId
    }
    return { ...row, data, actor, status, destination, display: { title, body } }
  })
}
