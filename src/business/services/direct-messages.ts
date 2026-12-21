import { stage } from '../services/realtime-events.js'
import { createHash } from 'node:crypto'
import { Prisma, type DirectMessage, type ConversationState, type DriftBottle } from '@prisma/client'
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js'
import { jsonObject } from '../lib/http.js'
import { socialTransaction, lockActiveUsers, ensureNotBlocked, requireFriends } from './social-common.js'
import { bottleReplyStage, bottleWaitingForReply } from './bottle-reply-stage.js'

const messageTypes = ['text', 'image', 'video', 'voice', 'sticker', 'location'] as const
export interface MessageInput {
  body?: string
  externalId?: string
  attributes?: unknown
  type?: string
  mediaId?: string
  duration?: number
  stickerId?: string
  location?: { latitude?: number; longitude?: number; label?: string }
}
export function validateMessage(input: MessageInput) {
  const type = input.type ?? 'text'
  if (!(messageTypes as readonly string[]).includes(type))
    badRequest('消息类型不支持；礼物须通过送礼接口发送')
  if (input.body !== undefined && typeof input.body !== 'string') badRequest('消息内容格式不正确')
  const body = input.body?.trim() ?? ''
  if (body.length > 5000 || (type === 'text' && !body)) badRequest('文本须为 1–5000 个字符')
  if (
    input.externalId !== undefined &&
    (typeof input.externalId !== 'string' || input.externalId.trim().length > 191)
  )
    badRequest('externalId 不能超过 191 个字符')
  if (
    ['image', 'video', 'voice'].includes(type) &&
    (typeof input.mediaId !== 'string' || !input.mediaId.trim())
  )
    badRequest('缺少媒体 mediaId')
  if (
    ['voice', 'video'].includes(type) &&
    (!Number.isFinite(input.duration) || input.duration! <= 0 || input.duration! > 3600)
  )
    badRequest('媒体时长须为 0–3600 秒之间的正数')
  if (
    type === 'sticker' &&
    (typeof input.stickerId !== 'string' || !input.stickerId.trim() || input.stickerId.length > 128)
  )
    badRequest('表情标识不正确')
  if (type === 'location') {
    const location = input.location
    if (
      !location ||
      !Number.isFinite(location.latitude) ||
      !Number.isFinite(location.longitude) ||
      Math.abs(location.latitude!) > 90 ||
      Math.abs(location.longitude!) > 180
    )
      badRequest('位置坐标不正确')
    if (location.label !== undefined && (typeof location.label !== 'string' || location.label.length > 256))
      badRequest('位置名称不能超过 256 个字符')
  }
  const attributes = { ...jsonObject(input.attributes) }
  delete attributes.__socialMessage
  const payload: Record<string, unknown> = {}
  if (['image', 'video', 'voice'].includes(type)) payload.mediaId = input.mediaId!.trim()
  if (['voice', 'video'].includes(type)) payload.duration = input.duration
  if (type === 'sticker') payload.stickerId = input.stickerId!.trim()
  if (type === 'location')
    Object.assign(payload, {
      latitude: input.location!.latitude,
      longitude: input.location!.longitude,
      label: input.location!.label?.trim() || '',
    })
  const digest = createHash('sha256')
    .update(
      JSON.stringify({ type, body, payload, attributes }, (_, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(
              Object.keys(value)
                .sort()
                .map((key) => [key, value[key]]),
            )
          : value,
      ),
    )
    .digest('hex')
  return {
    type,
    body,
    payload,
    attributes,
    digest,
    externalId: input.externalId?.trim() || undefined,
    typed: input.type !== undefined,
  }
}

export async function directConversation(
  tx: Prisma.TransactionClient,
  appId: string,
  userId: string,
  id: string,
  sending: boolean | 'bottleReply' = false,
) {
  const conversation = await tx.conversation.findFirst({
    where: { appId, id, type: { in: ['direct', 'bottle'] }, deletedAt: null },
  })
  if (!conversation) notFound('会话不存在')
  const members = await tx.conversationMember.findMany({ where: { appId, conversationId: id } })
  const member = members.find((item) => item.userId === userId)
  if (!member) notFound('会话不存在')
  const peerId = members.find((item) => item.userId !== userId)?.userId
  if (!peerId || members.length !== 2) badRequest('该接口只支持双人私信会话')
  let bottle: DriftBottle | null = null
  let bottleSettings: Record<string, unknown> = {}
  if (conversation.type === 'bottle') {
    await tx.$queryRaw`SELECT id FROM drift_bottles WHERE app_id = ${appId} AND conversation_id = ${id} FOR UPDATE`
    bottle = await tx.driftBottle.findFirst({
      where: {
        appId,
        conversationId: id,
        status: 'picked',
        OR: [
          { userId, pickerId: peerId },
          { userId: peerId, pickerId: userId },
        ],
      },
    })
    const setting = await tx.appSetting.findUnique({ where: { appId_key: { appId, key: 'bottle_rules' } } })
    const feature = await tx.appFeature.findFirst({ where: { appId, key: 'bottles', enabled: true } })
    bottleSettings = {
      ...jsonObject(setting?.value),
      enabled: !!feature,
      firstReplyOnly: jsonObject(feature?.config).value === 'on',
    }
    if (!bottle || bottleSettings.enabled !== true) forbidden('漂流瓶会话已失效')
    await ensureNotBlocked(tx, appId, userId, peerId)
  }
  if (sending) {
    await lockActiveUsers(tx, appId, [userId, peerId])
    await ensureNotBlocked(tx, appId, userId, peerId)
    if (sending !== 'bottleReply' || conversation.type !== 'bottle')
      await requireFriends(tx, appId, userId, peerId)
  } else await lockActiveUsers(tx, appId, [userId])
  const locked = await tx.$queryRaw<
    Array<{ id: string; lastMessageAt: Date | null }>
  >`SELECT id, last_message_at AS lastMessageAt FROM conversations WHERE app_id = ${appId} AND id = ${id} AND deleted_at IS NULL FOR UPDATE`
  if (!locked.length) notFound('会话不存在')
  return {
    conversation: { ...conversation, lastMessageAt: locked[0]!.lastMessageAt },
    member: await tx.conversationMember.findUniqueOrThrow({ where: { id: member.id } }),
    peerId,
    bottle,
    bottleSettings,
  }
}

export async function appendDirectMessage(
  tx: Prisma.TransactionClient,
  appId: string,
  userId: string,
  conversation: { id: string; lastMessageAt: Date | null },
  data: { body: string; externalId?: string; attributes: Prisma.InputJsonValue },
) {
  // 同一会话严格递增时间；清空边界与新消息即使发生在同一毫秒也不会互相吞掉。
  const cleared = await tx.conversationState.aggregate({
    where: { appId, conversationId: conversation.id },
    _max: { clearedAt: true },
  })
  const sentAt = new Date(
    Math.max(
      Date.now(),
      (conversation.lastMessageAt?.getTime() ?? 0) + 1,
      (cleared._max.clearedAt?.getTime() ?? 0) + 1,
    ),
  )
  const message = await tx.directMessage.create({
    data: { appId, conversationId: conversation.id, senderId: userId, sentAt, ...data },
  })
  await tx.conversation.update({ where: { id: conversation.id }, data: { lastMessageAt: sentAt } })
  await tx.conversationMember.updateMany({
    where: { appId, conversationId: conversation.id, userId },
    data: { lastReadAt: sentAt },
  })
  await tx.conversationState.updateMany({
    where: { appId, conversationId: conversation.id, hiddenAt: { not: null } },
    data: { hiddenAt: null },
  })
  stage(tx, {
    appId,
    actor: userId,
    channel: 'direct',
    type: 'message.created',
    data: { conversationId: conversation.id, messageId: message.id },
  })
  return message
}

export async function sendDirectMessage(
  appId: string,
  userId: string,
  conversationId: string,
  input: MessageInput,
  source: 'direct' | 'bottleReply' = 'direct',
) {
  const validated = validateMessage(input)
  return socialTransaction(async (tx) => {
    const { conversation, bottle, bottleSettings } = await directConversation(
      tx,
      appId,
      userId,
      conversationId,
      source === 'bottleReply' ? 'bottleReply' : true,
    )
    if (bottle) {
      const maxLength = Number(bottleSettings.maxLength ?? 1000)
      if (!['text', 'voice'].includes(validated.type)) badRequest('漂流瓶只支持文字和语音')
      if (validated.body.length > maxLength) badRequest('漂流瓶内容超过字数上限')
      if (validated.type === 'voice' && (input.duration! < 1 || input.duration! > 60))
        badRequest('语音时长须为 1–60 秒')
    }
    // 会话锁在上面已取得，此处重新读取属性，避免并发请求使用加锁前的状态。
    const bottleAttributes = bottle
      ? jsonObject(
          (
            await tx.conversation.findUniqueOrThrow({
              where: { id: conversation.id },
              select: { attributes: true },
            })
          ).attributes,
        )
      : undefined
    const stage =
      bottle && bottleSettings.firstReplyOnly === true
        ? await bottleReplyStage(tx, bottle, bottleAttributes)
        : undefined
    const waitingForReply = bottle && stage ? bottleWaitingForReply(stage, bottle.userId, userId) : undefined
    if (validated.externalId) {
      const existing = await tx.directMessage.findUnique({
        where: { appId_externalId: { appId, externalId: validated.externalId } },
      })
      if (existing) {
        if (existing.conversationId !== conversationId || existing.senderId !== userId)
          badRequest('externalId 已被其他消息使用')
        if (
          validated.typed &&
          jsonObject(jsonObject(existing.attributes).__socialMessage).digest !== validated.digest
        )
          throw new AppError(409, 'MESSAGE_REQUEST_REUSED', 'externalId 已用于不同消息')
        return { message: existing, created: false, waitingForReply }
      }
    }
    if (waitingForReply) throw new AppError(409, 'BOTTLE_AWAITING_REPLY', '请等待对方回复')
    const payload = { ...validated.payload }
    if (payload.mediaId) {
      const media = await tx.media.findFirst({
        where: { appId, id: String(payload.mediaId), ownerId: userId, status: 'active', deletedAt: null },
      })
      if (!media) notFound('媒体不存在或不属于当前用户')
      const prefix = validated.type === 'voice' ? 'audio/' : validated.type === 'video' ? 'video/' : 'image/'
      if (!media.mime.startsWith(prefix)) badRequest('媒体格式与消息类型不符')
      Object.assign(payload, { mediaUrl: media.publicUrl, mime: media.mime })
    }
    const attributes = validated.typed
      ? {
          ...validated.attributes,
          __socialMessage: { type: validated.type, payload, digest: validated.digest },
        }
      : validated.attributes
    let nextStage: 'awaitingOwner' | 'open' | undefined
    if (stage === 'awaitingPicker') nextStage = 'awaitingOwner'
    else if (stage || (bottleAttributes?.bottleReplyStage === 'awaitingOwner' && bottle?.userId === userId))
      nextStage = 'open'
    if (bottle) {
      await tx.conversation.update({
        where: { id: conversation.id },
        data: {
          attributes: {
            ...bottleAttributes,
            exchanged: true,
            ...(nextStage ? { bottleReplyStage: nextStage } : {}),
          } as Prisma.InputJsonValue,
        },
      })
    }
    const body = validated.body || `[${validated.type}]`
    const message = await appendDirectMessage(tx, appId, userId, conversation, {
      body,
      externalId: validated.externalId,
      attributes: attributes as Prisma.InputJsonValue,
    })
    return {
      message,
      created: true,
      waitingForReply:
        bottle && stage && nextStage ? bottleWaitingForReply(nextStage, bottle.userId, userId) : undefined,
    }
  })
}

export function presentDirectMessage<T extends DirectMessage>(message: T) {
  const attributes = { ...jsonObject(message.attributes) }
  const metadata = attributes.__socialMessage
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return message
  const typed = metadata as Record<string, unknown>
  delete attributes.__socialMessage
  return { ...message, attributes, type: typed.type, payload: typed.payload }
}

export function visibleMessageFilter(
  state: Pick<ConversationState, 'clearedAt' | 'clearedMessageId'> | null | undefined,
): Prisma.DirectMessageWhereInput {
  if (!state?.clearedAt) return {}
  return {
    OR: [
      { sentAt: { gt: state.clearedAt } },
      ...(state.clearedMessageId ? [{ sentAt: state.clearedAt, id: { gt: state.clearedMessageId } }] : []),
    ],
  }
}
export async function changeConversationState(
  appId: string,
  userId: string,
  conversationId: string,
  action: 'hide' | 'restore' | 'clear',
  clearHistory = false,
) {
  return socialTransaction(async (tx) => {
    await directConversation(tx, appId, userId, conversationId)
    const data: { hiddenAt?: Date | null; clearedAt?: Date; clearedMessageId?: string | null } = {}
    if (action === 'hide') data.hiddenAt = new Date()
    if (action === 'restore') data.hiddenAt = null
    if (action === 'clear' || clearHistory) {
      const last = await tx.directMessage.findFirst({
        where: { appId, conversationId, deletedAt: null },
        orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
      })
      data.clearedAt = last?.sentAt ?? new Date()
      data.clearedMessageId = last?.id ?? null
    }
    stage(tx, {
      appId,
      actor: userId,
      channel: 'direct',
      type: 'conversation.updated',
      data: { conversationId },
    })
    return tx.conversationState.upsert({
      where: { appId_conversationId_userId: { appId, conversationId, userId } },
      create: { appId, conversationId, userId, ...data },
      update: data,
    })
  })
}

export async function readConversation(
  appId: string,
  userId: string,
  id: string,
  throughMessageId?: string | null,
) {
  return socialTransaction(async (tx) => {
    const { conversation, member } = await directConversation(tx, appId, userId, id)
    const message = throughMessageId
      ? await tx.directMessage.findFirst({
          where: { appId, conversationId: id, id: throughMessageId, deletedAt: null },
        })
      : null
    if (throughMessageId && !message) badRequest('已读边界不属于此会话')
    const boundary = throughMessageId === undefined ? conversation.lastMessageAt : message?.sentAt
    const lastReadAt = new Date(Math.max(member.lastReadAt?.getTime() || 0, boundary?.getTime() || 0))
    await tx.conversationMember.update({ where: { id: member.id }, data: { lastReadAt } })
    if (!member.lastReadAt || lastReadAt > member.lastReadAt) {
      stage(tx, {
        appId,
        actor: userId,
        channel: 'direct',
        type: 'message.read',
        data: { conversationId: conversation.id, readerId: userId, lastReadAt: lastReadAt.toISOString() },
      })
    }
    return { lastReadAt }
  })
}
