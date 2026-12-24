import { saveSettingFields } from './settings-fields.js'
import { type Body, type Tx, textField } from './accounts.js'
import { FormError } from './catalog.js'
import { jsonObject, pageMeta, stringArray } from './business/lib/http.js'

export async function supportOptions(db: Tx, appId: string) {
  const row = await db.appSetting.findUnique({ where: { appId_key: { appId, key: 'support_options' } } })
  const value = jsonObject(row?.value)
  return {
    topics: stringArray(value.topics),
    reasons: stringArray(value.reasons),
    userOnly: value.userOnly === true,
    detailLimit: Number(value.detailLimit ?? 3000),
    version: row?.updatedAt.toISOString() ?? 'new',
  }
}

export async function saveSupportOptions(tx: Tx, appId: string, body: Body) {
  function choices(input: unknown) {
    const items = textField(input, 8000, true).split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
    if (items.length > 40 || items.some((item) => item.length > 160) || new Set(items).size !== items.length)
      throw new FormError(422, '每组最多 40 项，每项最多 160 字且不能重复')
    return items
  }
  const detailLimit = Number(body.detailLimit)
  if (!Number.isInteger(detailLimit) || detailLimit < 1 || detailLimit > 3000)
    throw new FormError(422, '补充说明长度须为 1 到 3000')
  const value = {
    topics: choices(body.topics),
    reasons: choices(body.reasons),
    userOnly: body.userOnly === 'on',
    detailLimit,
  }
  const key = 'support_options'
  const version = textField(body.optionsVersion, 32)
  await saveSettingFields(tx, appId, key, value, version)
}

export async function supportHistory(db: Tx, appId: string, reporterId: string, query: Record<string, string>) {
  const page = Number(query.page ?? 1)
  const pageSize = Number(query.pageSize ?? 20)
  if (!Number.isInteger(page) || page < 1 || page > 10000 ||
      !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 100)
    throw new FormError(422, '分页参数无效')
  const where = { appId, reporterId, kind: { in: ['report', 'feedback'] } }
  const total = await db.ticket.count({ where })
  const rows = await db.ticket.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    skip: (page - 1) * pageSize,
    take: pageSize,
    select: {
      id: true, kind: true, targetType: true, targetId: true, reason: true, detail: true,
      status: true, result: true, createdAt: true, updatedAt: true,
    },
  })
  const ids = rows.flatMap((row) => row.targetType === 'user' && row.targetId ? [row.targetId] : [])
  const targets = await db.user.findMany({
    where: { appId, id: { in: ids }, deletedAt: null, status: 'active' },
    select: { id: true, displayName: true },
  })
  const names = new Map(targets.map((target) => [target.id, target.displayName]))
  const data = rows.map((row) => ({
    ...row,
    topic: row.kind === 'feedback' ? row.reason : null,
    targetName: row.targetType === 'user' && row.targetId ? names.get(row.targetId) ?? null : null,
  }))
  return { data, meta: pageMeta(page, pageSize, total) }
}
