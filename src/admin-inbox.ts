import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { textField, type Body, type Tx } from './accounts.js'
import { FormError } from './catalog.js'
import { contains, newest, type Grid } from './grid.js'
import { inboxRules, inboxType, inboxTypes } from './business/services/inbox-rules.js'
import { visibleNotes } from './business/routes/place-notes.js'
import { activityText } from './business/services/notifications.js'

const active = { status: 'active', deletedAt: null }
const targets = { user: '用户主页', note: '笔记', list: '公开清单', room: '房间' }
const targetModules: Record<string, string> = { user: 'profile', note: 'places', list: 'places', room: 'rooms' }

export async function inboxPanel(db: Tx, appId: string, grid: Grid, manager: boolean, enabled: string[]) {
  const tabs: Record<string, string> = { '': '通知记录', stats: '阅读统计' }
  if (manager) Object.assign(tabs, { send: '发送通知', templates: '模板与开关' })
  if (!Object.hasOwn(tabs, grid.resource)) throw new FormError(403, '无权访问此页面')
  const base = { tabs, inboxTypes, inboxType }
  if (grid.resource === 'templates' || grid.resource === 'send') {
    const { rules, version } = await inboxRules(db, appId)
    const events = await db.appSetting.findUnique({ where: { appId_key: { appId, key: 'inbox_events' } } })
    for (const key of Object.keys(inboxTypes)) {
      rules[key] ??= { title: '', body: '', enabled: true }
      if (Object.hasOwn(activityText, key)) {
        rules[key].enabled = Array.isArray(events?.value) && events.value.includes(key)
      }
    }
    const available = Object.entries(targets).filter(([type]) => enabled.includes(targetModules[type]))
    const count = await db.user.count({ where: { appId, ...active } })
    return { ...base, rules, version, available, count, batchId: randomUUID() }
  }
  if (grid.resource === 'stats') {
    const where: Prisma.NotificationWhereInput = { appId }
    if (grid.facet) {
      where.type = 'system'
      where.data = { path: '$.batchId', equals: grid.facet }
    }
    const groups = await db.notification.groupBy({
      by: ['type'], where, _count: { _all: true, readAt: true }, orderBy: { type: 'asc' },
    })
    const stats = groups.map(row => ({
      name: row.type === 'connection_request_result' ? '好友申请结果' : inboxTypes[row.type] ?? row.type,
      total: row._count._all,
      read: row._count.readAt,
    }))
    const total = stats.reduce((sum, row) => sum + row.total, 0)
    const read = stats.reduce((sum, row) => sum + row.read, 0)
    return { ...base, stats, total, read }
  }
  grid.placeholder = '昵称、用户 ID、标题、正文、类型或通知 ID'
  const status = grid.filter({ unread: '未读', read: '已读' }, '阅读状态')
  const term = contains(grid.q)
  const where: Prisma.NotificationWhereInput = {
    appId,
    readAt: status === 'read' ? { not: null } : status === 'unread' ? null : undefined,
    OR: grid.q ? [
      { title: term }, { body: term }, { id: term }, { userId: term }, { type: term },
      { userIdRelation: { appId, displayName: term } },
    ] : undefined,
  }
  const range = grid.range(await db.notification.count({ where }))
  const rows = await db.notification.findMany({
    where, ...range, orderBy: newest, include: { userIdRelation: { select: { displayName: true } } },
  })
  // 同一用户可能同时收到多条相同文案，详情展示原申请双方。
  const ids = rows.flatMap(row => row.targetType === 'connection_request' && row.targetId ? [row.targetId] : [])
  const requests = ids.length ? await db.connectionRequest.findMany({
    where: { appId, id: { in: ids }, sender: { appId }, recipient: { appId } },
    select: { id: true, sender: { select: { displayName: true } }, recipient: { select: { displayName: true } } },
  }) : []
  const parties = new Map(requests.map(row => [row.id, row.sender.displayName + ' → ' + row.recipient.displayName]))
  return { ...base, rows, parties }
}

export async function saveInboxRule(tx: Tx, appId: string, body: Body) {
  const type = textField(body.type, 64)
  if (!Object.hasOwn(inboxTypes, type)) throw new FormError(422, '未知通知类型')
  const { rules, version } = await inboxRules(tx, appId)
  if (version !== body.ruleVersion) throw new FormError(409, '模板已变更，请刷新后重试')
  const title = textField(body.title, 100, true)
  const text = textField(body.text, 2000, true)
  const enabled = type === 'system' || body.enabled === 'on'
  if (type !== 'system' && /{{|}}/.test((title + ' ' + text).replace(/{{(actorName|title|body)}}/g, ''))) {
    throw new FormError(422, '模板变量无效')
  }
  rules[type] = { title, body: text, enabled }
  const key = 'inbox_rules'
  const value = rules
  await tx.appSetting.upsert({ where: { appId_key: { appId, key } }, create: { appId, key, value }, update: { value } })
  if (Object.hasOwn(activityText, type)) {
    const key = 'inbox_events'
    const where = { appId_key: { appId, key } }
    const old = await tx.appSetting.findUnique({ where })
    const events = new Set(Array.isArray(old?.value) ? old.value.filter(v => typeof v === 'string') : [])
    if (enabled) events.add(type)
    else events.delete(type)
    const value = [...events]
    await tx.appSetting.upsert({ where, create: { appId, key, value }, update: { value } })
  }
  return { type, enabled }
}

async function checkDestination(tx: Tx, appId: string, enabled: string[], type: string, id: string) {
  if (!type && !id) return
  if (!id || !Object.hasOwn(targets, type) || !enabled.includes(targetModules[type])) {
    throw new FormError(422, '请选择已开启的目标类型并填写目标 ID')
  }
  const where = { appId, id }
  let exists = 0
  if (type === 'user') exists = await tx.user.count({ where: { ...where, ...active } })
  if (type === 'note') exists = await tx.content.count({
    where: { ...visibleNotes(appId), id },
  })
  if (type === 'list') exists = await tx.placeList.count({
    where: { ...where, visibility: 'public', status: 'published', owner: { appId, ...active } },
  })
  if (type === 'room') exists = await tx.room.count({ where: { ...where, status: 'active', deletedAt: null } })
  if (!exists) throw new FormError(422, '当前应用中找不到可用的跳转目标')
}

export async function sendInbox(tx: Tx, appId: string, enabled: string[], body: Body) {
  const batchId = textField(body.batchId, 36)
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(batchId)) {
    throw new FormError(422, '请重新打开发送页面')
  }
  // 外层已经持有应用行锁，审计主键防止同一表单重复投递。
  if (await tx.auditLog.findUnique({ where: { id: batchId } })) throw new FormError(409, '该批次已发送，请勿重复提交')
  const title = textField(body.title, 100)
  const text = textField(body.text, 2000)
  const targetType = textField(body.targetType, 20, true)
  const targetId = textField(body.targetId, 36, true)
  await checkDestination(tx, appId, enabled, targetType, targetId)
  const scope = textField(body.scope, 10)
  const ids = [...new Set(textField(body.recipients, 50000, true).split(/[\s,，;；]+/).filter(Boolean))]
  const where: Prisma.UserWhereInput = { appId, ...active }
  if (scope === 'all') {
    if (body.confirmAll !== 'yes' || ids.length) throw new FormError(422, '全员发送需清空指定用户并确认')
  } else {
    if (scope !== 'selected' || !ids.length || ids.length > 1000 || ids.some(id => id.length !== 36)) {
      throw new FormError(422, '请填写 1 至 1000 个用户 ID')
    }
    where.id = { in: ids }
  }
  const users = await tx.user.findMany({ where, select: { id: true } })
  if (!users.length || (scope === 'selected' && users.length !== ids.length)) {
    throw new FormError(422, '接收用户不存在、已停用或不属于当前应用，未发送')
  }
  if (scope === 'all' && String(users.length) !== body.count) throw new FormError(409, '接收人数已变化，请刷新确认')
  const receivers = users.map(user => user.id)
  for (let i = 0; i < receivers.length; i += 500) {
    await tx.notification.createMany({
      data: receivers.slice(i, i + 500).map(userId => ({
        appId, userId, title, body: text, type: 'system', targetType: targetType || null,
        targetId: targetId || null, data: { batchId },
      })),
    })
  }
  return { appId, receivers, batchId, scope }
}
