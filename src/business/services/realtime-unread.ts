import { prisma } from '../lib/prisma.js'
import { visibleMessageFilter } from './direct-messages.js'
import { blockedUserIds } from './user-blocks.js'

// 仅读取已有业务表。同步角标时不推进已读位置，也不触发每日奖励提醒。
export async function unreadCounts(appId: string, userId: string, features: string[]) {
  const blocked = await blockedUserIds(appId, userId)
  return prisma.$transaction(async (tx) => {
    const memberships = !features.includes('direct') ? [] : await tx.conversationMember.findMany({
      where: {
        appId,
        userId,
        conversationIdRelation: {
          appId,
          type: 'direct',
          deletedAt: null,
          conversationMemberByConversationId: { none: { appId, userId: { in: blocked } } },
        },
      },
      select: { conversationId: true, lastReadAt: true },
    })
    const states = !memberships.length ? [] : await tx.conversationState.findMany({ where: { appId, userId } })
    const byId = new Map(states.map((state) => [state.conversationId, state]))
    const conversations = memberships.filter((row) => !byId.get(row.conversationId)?.hiddenAt)
    const direct = conversations.length
      ? await tx.directMessage.count({
          where: {
            appId,
            deletedAt: null,
            senderId: { not: userId },
            OR: conversations.map((row) => ({
              conversationId: row.conversationId,
              sentAt: row.lastReadAt ? { gt: row.lastReadAt } : undefined,
              ...visibleMessageFilter(byId.get(row.conversationId)),
            })),
          },
        })
      : 0
    const cursors = !features.includes('groups') ? [] : await tx.chatGroupMember.findMany({
      where: { userId, group: { appId, status: 'active' } },
      select: { groupId: true, readSeq: true },
    })
    const groups = cursors.length
      ? await tx.chatGroupMessage.count({
          where: {
            sender: { appId, status: 'active', deletedAt: null },
            senderId: { notIn: [...blocked, userId] },
            OR: cursors.map((row) => ({ groupId: row.groupId, seq: { gt: row.readSeq } })),
          },
        })
      : 0
    const notifications = await tx.notification.count({ where: { appId, userId, dismissedAt: null, readAt: null } })
    return { direct, groups, notifications, total: direct + groups + notifications }
  })
}
