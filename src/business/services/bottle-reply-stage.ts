import type { DriftBottle, Prisma } from '@prisma/client'
import { jsonObject } from '../lib/http.js'

export type BottleReplyStage = 'awaitingPicker' | 'awaitingOwner' | 'open'

export async function bottleReplyStage(
  db: Prisma.TransactionClient,
  bottle: DriftBottle,
  attributes: unknown,
): Promise<BottleReplyStage> {
  const saved = jsonObject(attributes).bottleReplyStage
  if (saved === 'awaitingOwner' || saved === 'open') return saved
  if (!bottle.conversationId || !bottle.pickerId) return 'awaitingPicker'

  // 老会话复用双方实际回复记录。用户清空聊天记录不重置发送资格。
  const where = { appId: bottle.appId, conversationId: bottle.conversationId }
  const pickerReply = await db.directMessage.findFirst({
    where: { ...where, senderId: bottle.pickerId },
    select: { id: true },
  })
  if (!pickerReply) return 'awaitingPicker'
  const ownerReply = await db.directMessage.findFirst({
    where: { ...where, senderId: bottle.userId },
    select: { id: true },
  })
  return ownerReply ? 'open' : 'awaitingOwner'
}

export function bottleWaitingForReply(stage: BottleReplyStage, ownerId: string, userId: string) {
  if (stage === 'open') return false
  return stage === 'awaitingPicker' ? ownerId === userId : ownerId !== userId
}
