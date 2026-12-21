import { Prisma } from '@prisma/client'
import { textField, type Body, type Tx } from './accounts.js'
import { FormError } from './catalog.js'
import { contains, matchingKeys, type Grid } from './grid.js'
import { videoKey, videoPolicy, rtcCredentials, ringMs, disconnectMs, tokenSeconds } from './business/services/video-settings.js'

const modes = { off: '关闭', selected: '仅白名单用户', all: '全部用户' }
const states: Record<string, string> = {
  ringing: '响铃中', accepted: '通话中', ended: '已结束', disconnected: '已断线',
  cancelled: '主叫取消', rejected: '已拒绝', missed: '未接听',
}

async function readPolicy(db: Tx, appId: string) {
  const row = await db.appSetting.findUnique({ where: { appId_key: { appId, key: videoKey } } })
  const value = row?.value
  const policy = videoPolicy(value)
  // 切换开放范围时保留已维护的名单，只有 selected 模式用它授权。
  const ids = new Set<string>()
  if (value && typeof value === 'object' && !Array.isArray(value) && Array.isArray(value.userIds)) {
    for (const id of value.userIds) if (typeof id === 'string') ids.add(id)
  }
  return { mode: policy.mode, ids, version: row?.updatedAt.toISOString() ?? 'new' }
}

export async function changeCalls(tx: Tx, appId: string, action: string, body: Body) {
  const current = await readPolicy(tx, appId)
  if (body.policyVersion !== current.version) throw new FormError(409, '通话配置已变化，请刷新后重试')
  let mode = current.mode
  const ids = current.ids
  let memberId = ''
  if (action === 'policy') {
    const next = body.mode
    if (next !== 'off' && next !== 'selected' && next !== 'all') throw new FormError(422, '请选择开放范围')
    mode = next
  } else if (action === 'allow' || action === 'remove') {
    memberId = textField(body.memberId, 36)
    const user = await tx.user.findFirst({
      where: { appId, id: memberId }, select: { id: true, status: true, deletedAt: true },
    })
    if (!user || user.id !== memberId) throw new FormError(404, '当前应用中没有此用户')
    if (action === 'allow') {
      if (user.status !== 'active' || user.deletedAt) throw new FormError(422, '只能添加正常用户')
      ids.add(memberId)
    } else {
      ids.delete(memberId)
    }
  } else {
    throw new FormError(422, '无效的通话管理操作')
  }
  const value = { mode, userIds: [...ids] }
  await tx.appSetting.upsert({
    where: { appId_key: { appId, key: videoKey } },
    create: { appId, key: videoKey, value },
    update: { value },
  })
  return { action, previous: current.mode, mode, memberId, count: ids.size }
}

type CallRow = {
  id: string
  callerId: string
  calleeId: string
  callerName: string
  calleeName: string
  createdAt: Date
  acceptedAt: Date | null
  endedAt: Date | null
  effectiveEnd: Date | null
  status: string
}

// 客户端停止心跳后，服务会在下一次操作时结算。后台只计算超时，不修改通话状态。
function callRows(appId: string, now: Date) {
  const ringDeadline = Prisma.sql`TIMESTAMPADD(SECOND, ${ringMs / 1000}, created_at)`
  const peerDeadline = Prisma.sql`TIMESTAMPADD(SECOND, ${disconnectMs / 1000}, LEAST(caller_seen_at, callee_seen_at))`
  return Prisma.sql`
    SELECT id, caller_id AS callerId, callee_id AS calleeId, created_at AS createdAt,
      accepted_at AS acceptedAt, ended_at AS endedAt,
      CASE
        WHEN ended_at IS NULL AND status = 'ringing' AND ${ringDeadline} <= ${now} THEN 'missed'
        WHEN ended_at IS NULL AND status = 'accepted' AND ${peerDeadline} <= ${now} THEN 'disconnected'
        ELSE status END AS status,
      CASE
        WHEN ended_at IS NOT NULL THEN ended_at
        WHEN status = 'ringing' AND ${ringDeadline} <= ${now} THEN ${ringDeadline}
        WHEN status = 'accepted' AND ${peerDeadline} <= ${now} THEN ${peerDeadline}
      END AS effectiveEnd
    FROM video_calls WHERE app_id = ${appId}`
}

async function statistics(db: Tx, appId: string, grid: Grid, now: Date) {
  const period = grid.filter({ week: '近 7 天', month: '近 30 天' }, '发起时间')
  const days = period === 'week' ? 7 : 30
  const since = new Date(now.getTime() - days * 86400000)
  const range = period ? Prisma.sql`WHERE createdAt >= ${since}` : Prisma.empty
  const groups = await db.$queryRaw<{ status: string; amount: bigint; answered: bigint; duration: Prisma.Decimal }[]>`
    SELECT status, COUNT(*) AS amount, COUNT(acceptedAt) AS answered,
      SUM(IFNULL(GREATEST(0, TIMESTAMPDIFF(MICROSECOND, acceptedAt, COALESCE(effectiveEnd, ${now}))), 0)) AS duration
    FROM (${callRows(appId, now)}) calls ${range} GROUP BY status`
  let total = 0
  let answered = 0
  let seconds = 0
  const counts: Record<string, number> = {}
  for (const group of groups) {
    counts[group.status] = Number(group.amount)
    total += Number(group.amount)
    answered += Number(group.answered)
    seconds += Number(group.duration) / 1000000
  }
  return { total, answered, seconds, counts }
}

export async function callsPanel(db: Tx, appId: string, grid: Grid, manager: boolean) {
  const tabs: Record<string, string> = { '': '通话记录', stats: '通话统计' }
  if (manager) Object.assign(tabs, { policy: '通话配置', members: '用户白名单' })
  if (!Object.hasOwn(tabs, grid.resource)) throw new FormError(403, '无权访问此页面')
  const now = new Date()
  const base = { tabs, states, now }
  if (grid.resource === 'stats') return { ...base, stats: await statistics(db, appId, grid, now) }
  if (grid.resource === 'members' || grid.resource === 'policy') {
    const policy = await readPolicy(db, appId)
    const active = { appId, status: 'active', deletedAt: null }
    const ids = [...policy.ids]
    const count = await db.user.count({ where: { ...active, id: { in: ids } } })
    const config = { ...base, ...policy, modes, count }
    if (grid.resource === 'policy') {
      const rtc = rtcCredentials()
      const masked = rtc.ready ? rtc.appId.slice(0, 4) + '••••' + rtc.appId.slice(-4) : '—'
      return { ...config, ready: rtc.ready, masked, ringMs, disconnectMs, tokenSeconds }
    }
    grid.placeholder = '昵称、用户 ID、手机号或邮箱'
    const status = grid.filter({ listed: '已加入', other: '未加入' }, '名单状态')
    const term = contains(grid.q)
    const where: Prisma.UserWhereInput = {
      appId, deletedAt: null,
      id: status === 'listed' ? { in: ids } : status === 'other' ? { notIn: ids } : undefined,
      OR: grid.q ? [
        { id: term }, { displayName: term },
        { identities: { some: { appId, provider: { in: ['email', 'phone'] }, subject: term } } },
      ] : undefined,
    }
    const range = grid.range(await db.user.count({ where }))
    const users = await db.user.findMany({
      where, ...range, orderBy: { id: 'asc' }, select: { id: true, displayName: true, status: true },
    })
    return { ...config, users }
  }

  grid.placeholder = '通话 ID、双方昵称、用户 ID 或状态'
  const status = grid.filter(states, '通话状态')
  const filters: Prisma.Sql[] = []
  if (status) filters.push(Prisma.sql`c.status = ${status}`)
  if (grid.q) {
    const matches = matchingKeys(states, grid.q)
    const labels = matches.length ? Prisma.sql`OR c.status IN (${Prisma.join(matches)})` : Prisma.empty
    filters.push(Prisma.sql`(INSTR(c.id, ${grid.q}) OR INSTR(c.callerId, ${grid.q}) OR INSTR(c.calleeId, ${grid.q})
      OR INSTR(a.displayName, ${grid.q}) OR INSTR(b.displayName, ${grid.q}) ${labels})`)
  }
  const source = Prisma.sql`FROM (${callRows(appId, now)}) c
    JOIN User a ON a.id = c.callerId AND a.appId = ${appId}
    JOIN User b ON b.id = c.calleeId AND b.appId = ${appId}
    ${filters.length ? Prisma.sql`WHERE ${Prisma.join(filters, ' AND ')}` : Prisma.empty}`
  const [summary] = await db.$queryRaw<{ total: bigint }[]>`SELECT COUNT(*) AS total ${source}`
  const { skip, take } = grid.range(Number(summary.total))
  const rows = await db.$queryRaw<CallRow[]>`SELECT c.*, a.displayName AS callerName, b.displayName AS calleeName
    ${source} ORDER BY c.createdAt DESC, c.id DESC LIMIT ${take} OFFSET ${skip}`
  return { ...base, rows }
}
