import { Prisma, type DriftBottle, type DirectMessage } from '@prisma/client'
import { jsonObject } from '../lib/http.js'
import { presentDirectMessage, validateMessage } from './direct-messages.js'

// 调用方须在事务中锁定瓶子；退回再捞取时创建新会话，旧成员不会继承权限。
export async function ensureBottleConversation(tx: Prisma.TransactionClient, bottle: DriftBottle) {
  if (bottle.conversationId || !bottle.pickerId || bottle.status !== 'picked') return bottle
  const conversation = await tx.conversation.create({
    data: {
      appId: bottle.appId,
      type: 'bottle',
      attributes: { source: 'bottle', bottleId: bottle.id },
      createdAt: bottle.pickedAt || bottle.createdAt,
    },
  })
  await tx.conversationMember.createMany({
    data: [
      {
        appId: bottle.appId,
        conversationId: conversation.id,
        userId: bottle.userId,
        lastReadAt: bottle.ownerReadAt,
      },
      {
        appId: bottle.appId,
        conversationId: conversation.id,
        userId: bottle.pickerId,
        lastReadAt: bottle.pickerReadAt,
      },
    ],
  })
  const replies = await tx.driftBottleReply.findMany({
    where: { appId: bottle.appId, bottleId: bottle.id },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  for (const reply of replies) {
    const validated = validateMessage({
      type: reply.type,
      body: reply.body,
      ...(reply.mediaId ? { mediaId: reply.mediaId, duration: reply.duration! } : {}),
      attributes: reply.language ? { language: reply.language } : {},
    })
    await tx.directMessage.create({
      data: {
        id: reply.id,
        appId: bottle.appId,
        conversationId: conversation.id,
        senderId: reply.userId,
        externalId: `bottle:${reply.userId}:${reply.requestId}`,
        body: reply.body || '[voice]',
        sentAt: reply.createdAt,
        attributes: {
          ...validated.attributes,
          __socialMessage: {
            type: reply.type,
            digest: validated.digest,
            payload: { ...validated.payload, ...(reply.mediaUrl ? { mediaUrl: reply.mediaUrl } : {}) },
          },
        } as Prisma.InputJsonValue,
      },
    })
  }
  if (replies.length)
    await tx.conversation.update({
      where: { id: conversation.id },
      data: {
        lastMessageAt: replies.at(-1)!.createdAt,
        attributes: { source: 'bottle', bottleId: bottle.id, exchanged: true },
      },
    })
  // 完成迁移后移除旧副本，防止后台删除消息后再次恢复旧内容。
  await tx.driftBottleReply.deleteMany({ where: { appId: bottle.appId, bottleId: bottle.id } })
  return tx.driftBottle.update({ where: { id: bottle.id }, data: { conversationId: conversation.id } })
}

export function bottleReplyResponse(message: DirectMessage, bottleId: string) {
  const row = presentDirectMessage(message)
  const payload = 'payload' in row ? jsonObject(row.payload) : {}
  return {
    id: row.id,
    bottleId,
    userId: row.senderId,
    body: 'type' in row && row.type === 'voice' ? '' : row.body,
    createdAt: row.sentAt,
    type: 'type' in row ? row.type : 'text',
    mediaId: payload.mediaId,
    mediaUrl: payload.mediaUrl,
    duration: payload.duration,
    language: jsonObject(row.attributes).language,
  }
}
