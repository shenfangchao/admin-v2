import { randomUUID } from 'node:crypto'
import type { Prisma, PushConfig, PushDevice, PushJob } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { sha256 } from '../lib/crypto.js'
import { audience, channelFeature, type Change } from './realtime-events.js'
import { alreadySeen, preferences, eventSettings } from './push-events.js'
import { unreadCounts } from './realtime-unread.js'
import { transport, unseal, type Receipt, type Sender } from './apns.js'

export function allowed(rule: PushConfig, device: PushDevice) {
  return (
    rule.enabled &&
    device.enabled &&
    rule.transport === transport() &&
    rule.transport === device.transport &&
    rule.bundleId === device.bundleId &&
    (device.environment === 'sandbox' ? rule.sandbox : device.environment === 'production' && rule.production)
  )
}

async function recipients(event: Change) {
  const users = await audience(event)
  if (event.actor) users.delete(event.actor)
  if (event.type === 'list.invitation.accepted') {
    const list = await prisma.placeList.findFirst({
      where: { id: String(event.data.listId), appId: event.appId },
    })
    return list && users.has(list.ownerId) ? [list.ownerId] : []
  }
  return [...users]
}

async function expand(job: PushJob, event: Change, rule: PushConfig) {
  const ids = await recipients(event)
  const devices = await prisma.pushDevice.findMany({
    where: { appId: job.appId, enabled: true, userId: { in: ids }, registeredAt: { lte: job.createdAt } },
  })
  const jobs = devices
    .filter((device) => allowed(rule, device))
    .map((device) => ({
      appId: job.appId,
      userId: device.userId,
      deviceId: device.id,
      binding: device.binding,
      revision: job.revision,
      transport: job.transport,
      environment: device.environment,
      eventType: event.type,
      event: job.event as Prisma.InputJsonObject,
      dedupe: sha256(job.id + ':' + device.id),
      dueAt: new Date(),
      createdAt: job.createdAt,
    }))
  if (jobs.length) await prisma.pushJob.createMany({ data: jobs, skipDuplicates: true })
  return jobs.length
}

// 临发送时检查当前业务状态，预览仅在用户选择开启后读取。
async function content(event: Change, userId: string, preview: boolean, text: string) {
  const { appId, actor, type, data } = event
  const targetId = String(data.conversationId ?? data.groupId ?? data.noteId ?? data.listId ?? data.requestId)
  let body = text
  if (type === 'message.created') {
    const message = await prisma.directMessage.findFirst({
      where: {
        appId,
        conversationId: targetId,
        id: String(data.messageId),
        deletedAt: null,
        senderId: actor,
      },
      select: { sentAt: true, body: preview },
    })
    const member = await prisma.conversationMember.findFirst({
      where: { appId, userId, conversationId: targetId },
    })
    const state = await prisma.conversationState.findFirst({
      where: { appId, userId, conversationId: targetId },
    })
    if (
      !message ||
      !member ||
      state?.hiddenAt ||
      (member.lastReadAt && member.lastReadAt >= message.sentAt) ||
      (state?.clearedAt && state.clearedAt >= message.sentAt)
    )
      return null
    if (preview && message.body) body = message.body
  } else if (type === 'group.message.created') {
    const member = await prisma.chatGroupMember.findFirst({ where: { groupId: targetId, userId } })
    if (!member || member.readSeq >= Number(data.seq)) return null
    const message = await prisma.chatGroupMessage.findFirst({
      where: { groupId: targetId, senderId: actor, id: String(data.messageId) },
      select: { kind: true, text: preview },
    })
    if (!message) return null
    if (preview && message.kind === 'text' && message.text) body = message.text
  } else if (type.startsWith('friend.request.')) {
    const status = type.endsWith('created') ? 'pending' : 'accepted'
    const request = await prisma.connectionRequest.findFirst({ where: { appId, id: targetId, status } })
    if (!request || (status === 'pending' ? request.recipientId : request.senderId) !== userId) return null
  } else if (type === 'note.commented') {
    if (
      !(await prisma.comment.count({
        where: { appId, id: String(data.commentId), contentId: targetId, authorId: actor, deletedAt: null },
      }))
    )
      return null
  } else if (type === 'note.liked') {
    if (
      !(await prisma.contentReaction.count({
        where: { appId, userId: actor, contentId: targetId, type: 'like' },
      }))
    )
      return null
  }
  return { targetId, body: Array.from(body).slice(0, 120).join('') }
}

async function finish(job: PushJob, status: string, reason?: string, receipt?: Receipt, delay = 0) {
  await prisma.pushJob.updateMany({
    where: { id: job.id, lease: job.lease, status: 'sending' },
    data: {
      status,
      lease: null,
      reason: reason ?? null,
      apnsId: receipt?.apnsId ?? null,
      dueAt: new Date(Date.now() + delay),
    },
  })
}

async function retry(job: PushJob, reason: string, receipt?: Receipt) {
  if (job.attempts >= 4) return finish(job, 'failed', reason, receipt)
  const delay = receipt && receipt.status >= 500 ? 900000 : 30000 * 2 ** (job.attempts - 1)
  await finish(job, 'retry', reason, receipt, delay)
}

async function processJob(job: PushJob, send: Sender) {
  const { appId, userId, deviceId, eventType } = job
  const skip = (reason: string) => finish(job, 'skipped', reason)
  const rule = await prisma.pushConfig.findUnique({ where: { appId } })
  // 排队期间应用或来源模块可能已关闭，展开和实际投递都要复查。
  const active = await prisma.appFeature.findMany({
    where: { appId, enabled: true, app: { active: true } },
    select: { key: true, config: true },
  })
  const features = active.map((row) => row.key)
  const feature = active.find((row) => row.key === 'push')
  if (!feature || !features.includes('profile')) return skip('ConfigChanged')
  if (!rule?.enabled || rule.revision !== job.revision || rule.transport !== transport())
    return skip('ConfigChanged')
  if (Date.now() - job.createdAt.getTime() > 3600000) return skip('Expired')
  const event = job.event as unknown as Change
  const test = eventType === 'test'
  if (!test && (event.appId !== appId || !features.includes(channelFeature(event.channel))))
    return skip('ConfigChanged')
  const { events, messages } = eventSettings(rule.events)
  if (!test && !events.includes(eventType)) return skip('Disabled')
  if (!deviceId) {
    const count = await expand(job, event, rule)
    return count ? finish(job, 'expanded') : skip('NoDevice')
  }
  const device = await prisma.pushDevice.findFirst({ where: { id: deviceId, appId, binding: job.binding! } })
  if (!userId || !device || device.userId !== userId || !allowed(rule, device)) return skip('DeviceChanged')
  const preference = await preferences(appId, userId)
  if (!preference.enabled) return skip('OptOut')
  let item = { targetId: '', body: 'Test notification' }
  if (!test) {
    if (!preference.events.includes(eventType)) return skip('OptOut')
    if (alreadySeen(device.sessionId, device.installation, event.pushId!)) return skip('Foreground')
    if (
      !event.actor ||
      !(await prisma.user.count({ where: { appId, id: event.actor, status: 'active', deletedAt: null } }))
    )
      return skip('SenderUnavailable')
    if (!(await recipients(event)).includes(userId)) return skip('Unavailable')
    const current = await content(
      event,
      userId,
      preference.preview && (feature.config as { value?: string })?.value === 'on',
      messages[eventType]!,
    )
    if (!current) return skip('ReadOrRemoved')
    if (preference.muted.includes(current.targetId)) return skip('Muted')
    item = current
  }
  const badge = (await unreadCounts(appId, userId, features)).total
  const session = await prisma.userSession.findFirst({
    where: {
      appId,
      userId,
      id: device.sessionId,
      revokedAt: null,
      expiresAt: { gt: new Date() },
      user: { app: { active: true }, appId, status: 'active', deletedAt: null },
    },
    select: { user: { select: { app: { select: { name: true } } } } },
  })
  if (!session) return skip('SessionExpired')
  if (
    !(await prisma.pushDevice.count({
      where: {
        id: deviceId,
        userId,
        appId,
        binding: device.binding,
        enabled: true,
        app: { pushConfig: { enabled: true, revision: job.revision } },
      },
    }))
  )
    return skip('BindingChanged')
  const token = unseal(device.token, appId + ':' + device.binding)
  const receipt = await send(rule, {
    id: job.id,
    environment: device.environment,
    token,
    payload: {
      aps: { alert: { title: session.user.app.name, body: item.body }, sound: 'default', badge },
      type: eventType,
      targetId: item.targetId,
    },
  })
  if (receipt.status === 200)
    return finish(job, job.transport === 'mock' ? 'simulated' : 'accepted', undefined, receipt)
  const reason = receipt.reason?.match(/^[A-Za-z]{1,64}$/) ? receipt.reason : 'HTTP_' + receipt.status
  if (
    receipt.status === 410 ||
    ['BadDeviceToken', 'DeviceTokenNotForTopic', 'Unregistered'].includes(reason)
  ) {
    await prisma.pushDevice.updateMany({
      where: { id: deviceId, appId, binding: device.binding },
      data: { enabled: false, token: '' },
    })
  } else if (
    !receipt.status ||
    receipt.status === 429 ||
    receipt.status >= 500 ||
    reason === 'ExpiredProviderToken'
  ) {
    return retry(job, reason, receipt)
  }
  return finish(job, 'failed', reason, receipt)
}

// 领取带租期的任务，进程中断后其他轮次可重新领取。重试复用同一 APNs 请求编号。
export async function drainPush(send: Sender, appId?: string) {
  const mode = transport()
  if (mode === 'off') return
  const where = {
    appId,
    transport: mode,
    status: { in: ['pending', 'retry', 'sending'] },
    dueAt: { lte: new Date() },
  }
  const rows = await prisma.pushJob.findMany({
    where,
    orderBy: { dueAt: 'asc' },
    take: 40,
    select: { id: true },
  })
  for (const { id } of rows) {
    const lease = randomUUID()
    const claim = await prisma.pushJob.updateMany({
      where: { ...where, id },
      data: { status: 'sending', lease, attempts: { increment: 1 }, dueAt: new Date(Date.now() + 60000) },
    })
    if (!claim.count) continue
    const job = await prisma.pushJob.findFirst({ where: { id, lease } })
    if (!job) continue
    try {
      await processJob(job, send)
    } catch {
      await retry(job, 'DeliveryError')
    }
  }
}
