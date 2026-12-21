import type { Tx } from './accounts.js'
import { feeItems } from './business/services/business-fees.js'
import { Grid, contains, newest, matchingKeys } from './grid.js'
import { FormError, ruleFor } from './catalog.js'
import type { AppFeature } from '@prisma/client'

export const outcomes: Record<string, string> = {
  paid: '已扣费',
  free: '免费额度',
  disabled: '未启用收费',
  insufficient: '余额不足',
  price_changed: '价格变动',
}
export async function feePanel(db: Tx, appId: string, grid: Grid, visible: string[], features: AppFeature[]) {
  const items = feeItems.filter((item) => visible.includes(item.key))
  const labels = Object.fromEntries(items.map((item) => [item.type, item.label]))
  const types = items.map((item) => item.type)
  if (grid.facet && !types.includes(grid.facet)) throw new FormError(404, '收费项目不可访问')
  const selection = grid.facet ? [grid.facet] : types
  if (grid.resource === 'records') {
    grid.placeholder = '用户名、业务、请求编号或流水号'
    const outcome = grid.filter(outcomes, '收费结果')
    const term = contains(grid.q)
    const where = {
      appId,
      businessType: { in: selection },
      outcome,
      OR: grid.q
        ? [
            { id: term },
            { userId: term },
            { user: { appId, displayName: term } },
            { requestId: term },
            { transactionId: term },
            { resultId: term },
            { businessType: { in: matchingKeys(labels, grid.q) } },
            { outcome: { in: matchingKeys(outcomes, grid.q) } },
            ...(/^\d{1,9}$/.test(grid.q) ? [{ price: Number(grid.q) }] : []),
          ]
        : undefined,
    }
    const records = await db.businessUsage.findMany({
      where,
      orderBy: newest,
      ...grid.range(await db.businessUsage.count({ where })),
      include: { user: { select: { displayName: true } } },
    })
    return { labels, records, outcomes }
  }
  if (grid.resource) throw new FormError(404, '收费页面不存在')
  grid.placeholder = '收费项目或业务标识'
  const status = grid.filter({ on: '已启用', off: '已停用' })
  const rules = await db.businessFee.findMany({ where: { appId, businessType: { in: selection } } })
  // 尚未配置的已授权项目也列出，默认停用，不在查看时写库。
  const rows = items
    .map((item) => {
      const rule = rules.find((r) => r.businessType === item.type)
      const mode = ruleFor(item.key, features.find((f) => f.key === item.key)?.config)
      return {
        ...item,
        mode,
        enabled: rule?.enabled ?? false,
        price: rule?.price ?? 0,
        freeLimit: rule?.freeLimit ?? 0,
        period: rule?.period ?? 'lifetime',
        updatedAt: rule?.updatedAt,
      }
    })
    .filter(
      (row) =>
        selection.includes(row.type) &&
        (!status || row.enabled === (status === 'on')) &&
        [row.type, row.label, row.key, row.name].join(' ').toLowerCase().includes(grid.q.toLowerCase()),
    )
  return { labels, rules: grid.slice(rows) }
}
