import { inboxRules, inboxType } from './inbox-rules.js'
import { prisma } from '../lib/prisma.js'
import { publish, stage, type Change } from '../services/realtime-events.js'
import { Prisma } from '@prisma/client'

export interface NotificationInput {
  appId: string
  userId: string
  type: string
  title: string
  body: string
  targetType?: string | null
  targetId?: string | null
  data?: Prisma.InputJsonValue
}

export async function createNotification(tx: Prisma.TransactionClient, input: NotificationInput) {
  if (!Object.hasOwn(activityText, input.type)) {
    const { rules } = await inboxRules(tx, input.appId)
    if (rules[inboxType(input.type, input.body)]?.enabled === false) return null
  }
  const row = await tx.notification.create({
    data: {
      appId: input.appId,
      userId: input.userId,
      type: input.type,
      title: input.title,
      body: input.body,
      targetType: input.targetType ?? null,
      targetId: input.targetId ?? null,
      data: input.data ?? {},
    },
  })
  const event: Change = {
    appId: input.appId,
    channel: 'notifications',
    type: 'notification.created',
    users: [input.userId],
    data: { notificationId: row.id },
  }
  if (tx === prisma) publish(event)
  else stage(tx, event)
  return row
}

export const activityText = {
  note_like: ['New like', 'Someone liked your note.', 'liked your note.'],
  note_comment: ['New comment', 'Someone commented on your note.', 'commented on your note.'],
  list_accepted: ['Invitation accepted', 'Your list invitation was accepted.', 'accepted your list invitation.'],
  list_declined: ['Invitation declined', 'Your list invitation was declined.', 'declined your list invitation.'],
} as const

// 新事件按应用选择开启，旧应用的未读数和消息偏好保持不变。
export async function notifyActivity(
  tx: Prisma.TransactionClient,
  appId: string,
  userId: string | null,
  actorId: string,
  type: keyof typeof activityText,
  targetId: string,
  commentId?: string,
) {
  if (!userId || userId === actorId) return
  const setting = await tx.appSetting.findUnique({
    where: { appId_key: { appId, key: 'inbox_events' } },
    select: { value: true },
  })
  if (!Array.isArray(setting?.value) || !setting.value.includes(type)) return
  const [title, body] = activityText[type]
  await createNotification(tx, {
    appId, userId, type, title, body, targetId,
    targetType: type.startsWith('note_') ? 'note' : 'list',
    data: commentId ? { actorId, commentId } : { actorId },
  })
}
