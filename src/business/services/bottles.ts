import { Prisma, type DriftBottle } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js'
import { ensureBottleConversation, bottleReplyResponse } from './bottle-conversations.js'
import { sendDirectMessage } from './direct-messages.js'
import { jsonObject } from '../lib/http.js'
import { lockShopUser } from './shop.js'
import { blockedUserIds } from './user-blocks.js'
import { ensureNotBlocked, socialTransaction } from './social-common.js'

export async function bottleRules(appId: string) {
  const row = await prisma.appSetting.findUnique({ where: { appId_key: { appId, key: 'bottle_rules' } } })
  const value = jsonObject(row?.value)
  const feature = await prisma.appFeature.findFirst({ where: { appId, key: 'bottles', enabled: true } })
  if (!feature) forbidden('此 App 尚未启用漂流瓶')
  const integer = (key: string, fallback: number, max: number) => {
    const n = value[key] ?? fallback
    if (!Number.isInteger(n) || Number(n) < 1 || Number(n) > max) badRequest('漂流瓶规则配置不正确')
    return Number(n)
  }
  const timezone = typeof value.timezone === 'string' ? value.timezone : 'UTC'
  let day: string
  try {
    day = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date())
  } catch {
    return badRequest('漂流瓶时区配置不正确')
  }
  return {
    day,
    timezone,
    throwLimit: integer('throwLimit', 5, 100000),
    pickLimit: integer('pickLimit', 10, 100000),
    maxLength: integer('maxLength', 1000, 5000),
    firstReplyOnly: jsonObject(feature.config).value === 'on',
  }
}
export function bottleRequestId(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{8,64}$/.test(value)) badRequest('需要 8–64 位 requestId')
  return value
}
export function bottleText(value: unknown, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max)
    badRequest(`内容须为 1–${max} 个字符`)
  return value.trim()
}
export async function ownBottle(tx: Prisma.TransactionClient, appId: string, userId: string, id: string) {
  await tx.$queryRaw`SELECT id FROM drift_bottles WHERE app_id = ${appId} AND id = ${id} FOR UPDATE`
  const bottle = await tx.driftBottle.findFirst({
    where: { id, appId, status: { not: 'removed' }, OR: [{ userId }, { pickerId: userId }] },
  })
  if (!bottle) notFound('漂流瓶不存在或无权查看')
  const other = bottle.userId === userId ? bottle.pickerId : bottle.userId
  if (other) await ensureNotBlocked(tx, appId, userId, other)
  return ensureBottleConversation(tx, bottle)
}
export function bottleResponse(bottle: DriftBottle, userId: string) {
  return {
    conversationId: bottle.conversationId,
    id: bottle.id,
    authorId: bottle.userId,
    pickerId: bottle.pickerId,
    text: bottle.body,
    createdAt: bottle.createdAt,
    pickedAt: bottle.pickedAt,
    lastReadAt: bottle.userId === userId ? bottle.ownerReadAt : bottle.pickerReadAt,
  }
}
export async function bottleUsage(appId: string, userId: string) {
  const rules = await bottleRules(appId)
  const usage = await prisma.driftBottleUsage.findUnique({
    where: { appId_userId_day: { appId, userId, day: rules.day } },
  })
  return { ...rules, thrown: usage?.thrown || 0, picked: usage?.picked || 0 }
}
export async function throwBottle(
  appId: string,
  userId: string,
  input: { text?: unknown; requestId?: unknown },
) {
  const rules = await bottleRules(appId),
    text = bottleText(input.text, rules.maxLength),
    requestId = bottleRequestId(input.requestId)
  return socialTransaction(async (tx) => {
    await lockShopUser(tx, appId, userId)
    const existing = await tx.driftBottle.findUnique({
      where: { appId_userId_requestId: { appId, userId, requestId } },
    })
    if (existing) {
      if (existing.body !== text) throw new AppError(409, 'REQUEST_REUSED', '请求标识已用于其他内容')
      return existing
    }
    const usage = await tx.driftBottleUsage.upsert({
      where: { appId_userId_day: { appId, userId, day: rules.day } },
      create: { appId, userId, day: rules.day },
      update: {},
    })
    if (usage.thrown >= rules.throwLimit) throw new AppError(429, 'BOTTLE_THROW_LIMIT', '今日扔瓶次数已用完')
    const bottle = await tx.driftBottle.create({ data: { appId, userId, requestId, body: text } })
    await tx.driftBottleUsage.update({ where: { id: usage.id }, data: { thrown: { increment: 1 } } })
    return bottle
  })
}
export async function pickBottle(appId: string, userId: string, id: unknown) {
  const rules = await bottleRules(appId),
    requestId = bottleRequestId(id)
  const excluded = await blockedUserIds(appId, userId)
  return socialTransaction(async (tx) => {
    await lockShopUser(tx, appId, userId)
    const previous = await tx.driftBottleCatch.findUnique({
      where: { appId_userId_requestId: { appId, userId, requestId } },
      include: { bottle: true },
    })
    if (previous) {
      if (previous.bottle.pickerId !== userId)
        throw new AppError(409, 'BOTTLE_RELEASED', '该瓶子已经放回大海')
      return ownBottle(tx, appId, userId, previous.bottleId)
    }
    const usage = await tx.driftBottleUsage.upsert({
      where: { appId_userId_day: { appId, userId, day: rules.day } },
      create: { appId, userId, day: rules.day },
      update: {},
    })
    if (usage.picked >= rules.pickLimit) throw new AppError(429, 'BOTTLE_PICK_LIMIT', '今日捞瓶次数已用完')
    const candidates = await tx.driftBottle.findMany({
      where: {
        appId,
        pickerId: null,
        status: 'floating',
        userId: { notIn: [userId, ...excluded] },
        user: { status: 'active', deletedAt: null },
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    })
    for (const item of candidates) {
      await ensureNotBlocked(tx, appId, userId, item.userId)
      const changed = await tx.driftBottle.updateMany({
        where: { id: item.id, appId, pickerId: null, status: 'floating' },
        data: { pickerId: userId, pickedAt: new Date(), pickerReadAt: null, status: 'picked' },
      })
      if (!changed.count) continue
      await tx.driftBottleCatch.create({ data: { appId, userId, bottleId: item.id, requestId } })
      await tx.driftBottleUsage.update({ where: { id: usage.id }, data: { picked: { increment: 1 } } })
      return ensureBottleConversation(tx, await tx.driftBottle.findUniqueOrThrow({ where: { id: item.id } }))
    }
    throw new AppError(404, 'NO_BOTTLES', '暂时没有可捞取的新瓶子，请稍后再试')
  })
}
export async function replyBottle(
  appId: string,
  userId: string,
  id: string,
  input: { requestId?: unknown; text?: unknown; mediaId?: string; duration?: number; language?: string },
) {
  const rules = await bottleRules(appId),
    requestId = bottleRequestId(input.requestId)
  const voice = input.mediaId !== undefined
  const body = voice ? '' : bottleText(input.text, rules.maxLength)
  if (voice && (!Number.isFinite(input.duration) || input.duration! < 1 || input.duration! > 60))
    badRequest('语音时长须为 1–60 秒')
  if (input.language !== undefined && (typeof input.language !== 'string' || input.language.length > 32))
    badRequest('语言参数不正确')
  const bottle = await socialTransaction((tx) => ownBottle(tx, appId, userId, id))
  if (!bottle.conversationId) badRequest('瓶子尚未被捞取，不能回复')
  const result = await sendDirectMessage(
    appId,
    userId,
    bottle.conversationId,
    {
      externalId: `bottle:${userId}:${requestId}`,
      type: voice ? 'voice' : 'text',
      body,
      ...(voice ? { mediaId: input.mediaId, duration: input.duration } : {}),
      attributes: input.language ? { language: input.language } : {},
    },
    'bottleReply',
  )
  return {
    ...bottleReplyResponse(result.message, bottle.id),
    waitingForReply: result.waitingForReply ?? false,
  }
}
