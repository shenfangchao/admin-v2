import { randomUUID } from 'node:crypto'
import type { Prisma, PushConfig } from '@prisma/client'
import { sha256 } from '../lib/crypto.js'
import { jsonObject, stringArray } from '../lib/http.js'
import { prisma } from '../lib/prisma.js'
import { transport } from './apns.js'
import type { Change } from './realtime-events.js'

export const templates: Record<string, string> = {
  'message.created': 'You have a new message.',
  'group.message.created': 'You have a new group message.',
  'friend.request.created': 'You have a new friend request.',
  'friend.request.accepted': 'Your friend request was accepted.',
  'list.invited': 'You have a new list invitation.',
  'list.invitation.accepted': 'Your list invitation was accepted.',
  'list.updated': 'A shared list has been updated.',
  'note.commented': 'Someone commented on your note.',
  'note.liked': 'Someone liked your note.',
}
export const defaults = Object.keys(templates).filter(
  (type) => !['note.liked', 'list.updated', 'list.invitation.accepted'].includes(type),
)

export function eventSettings(value: unknown) {
  const rule = Array.isArray(value) ? { selected: value } : jsonObject(value)
  const messages = { ...templates }
  for (const [type, text] of Object.entries(jsonObject(rule.messages))) {
    if (Object.hasOwn(messages, type) && typeof text === 'string' && text.trim()) messages[type] = text.trim()
  }
  return { events: stringArray(rule.selected ?? defaults), messages }
}

export async function preferences(appId: string, userId: string) {
  const saved = await prisma.pushPreference.findUnique({ where: { appId_userId: { appId, userId } } })
  if (saved)
    return {
      enabled: saved.enabled,
      preview: saved.preview,
      events: stringArray(saved.events),
      muted: stringArray(saved.muted),
    }
  const signup = await prisma.signupProfile.findFirst({ where: { appId, userId }, select: { draft: true } })
  return {
    enabled: jsonObject(signup?.draft).notifications !== false,
    preview: false,
    events: defaults,
    muted: [] as string[],
  }
}

// 仅已启用的应用在业务事务中保存事件。关闭的应用不增加数据库查询。
const rules = new Map<string, { revision: string; events: string[] }>()
export function remember(rule: Pick<PushConfig, 'appId' | 'enabled' | 'transport' | 'revision' | 'events'>) {
  if (rule.enabled && rule.transport === transport()) {
    rules.set(rule.appId, { revision: rule.revision, events: eventSettings(rule.events).events })
  } else rules.delete(rule.appId)
}

export async function loadPushRules(appId?: string) {
  if (transport() === 'off') {
    if (appId) rules.delete(appId)
    else rules.clear()
    return
  }
  const rows = await prisma.pushConfig.findMany({
    where: { appId, enabled: true, transport: transport(),
      app: { active: true, features: { some: { key: 'push', enabled: true } } },
    },
    select: { appId: true, enabled: true, transport: true, revision: true, events: true },
  })
  if (appId) rules.delete(appId)
  else rules.clear()
  for (const row of rows) remember(row)
}

export async function persistPush(tx: Prisma.TransactionClient, events: Change[]) {
  const jobs: Prisma.PushJobCreateManyInput[] = []
  for (const event of events) {
    const rule = rules.get(event.appId)
    if (!rule?.events.includes(event.type) || !event.actor) continue
    const { appId, type, data } = event
    const id = randomUUID()
    event.pushId = id
    const source = data.messageId ?? data.commentId ?? data.requestId ?? id
    jobs.push({
      id,
      appId,
      transport: transport(),
      eventType: type,
      revision: rule.revision,
      event: event as Prisma.InputJsonObject,
      dedupe: sha256([appId, type, source].join(':')),
      dueAt: new Date(Date.now() + 3000),
    })
  }
  if (jobs.length) await tx.pushJob.createMany({ data: jobs, skipDuplicates: true })
}

export function installation(appId: string, deviceId: string) {
  return sha256(appId + ':' + deviceId)
}

// 只抑制同一设备、同一登录会话已在前台确认过的事件。
const acknowledgements = new Map<string, number>()
export function confirmForeground(appId: string, sessionId: string, deviceId: string, eventId: string) {
  acknowledgements.set([sessionId, installation(appId, deviceId), eventId].join(':'), Date.now())
}
export function alreadySeen(sessionId: string, device: string, eventId: string) {
  return acknowledgements.has([sessionId, device, eventId].join(':'))
}
export function pruneAcks() {
  const before = Date.now() - 120000
  for (const [key, time] of acknowledgements) if (time < before) acknowledgements.delete(key)
}
