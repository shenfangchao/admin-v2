import { jsonObject } from '../lib/http.js'
import { badRequest } from '../lib/errors.js'
import { prisma } from '../lib/prisma.js'

export function virtualGoodPolicy(type: string, attributes: unknown) {
  const value = jsonObject(attributes).virtualGood
  const options =
    value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
  const enabled = options.enabled !== false && (type === 'avatar_frame' || options.enabled === true)
  const slot = options.slot === null ? null : typeof options.slot === 'string' ? options.slot : type
  if (enabled && slot !== null && !/^[a-z][a-z0-9_]{0,63}$/.test(slot)) badRequest('商品使用槽位格式不正确')
  return { enabled, slot }
}

export async function equippedGoods(appId: string, userIds: string[]) {
  if (!userIds.length) return new Map<string, unknown[]>()
  const rows = await prisma.userEquipment.findMany({
    where: {
      appId,
      userId: { in: userIds },
      inventoryItemIdRelation: { appId, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
    },
    include: { inventoryItemIdRelation: true },
  })
  const result = new Map<string, unknown[]>()
  for (const row of rows) {
    const item = row.inventoryItemIdRelation
    const attributes = jsonObject(item.attributes)
    // 旧头像框没有扩展快照，仍沿用原来的槽位规则。
    const policy = virtualGoodPolicy(item.type, attributes)
    if (!policy.enabled || policy.slot !== row.slot) continue
    const value = {
      slot: row.slot,
      inventoryItemId: item.id,
      productId: item.productId,
      type: item.type,
      name: item.name,
      imageUrl: item.imageUrl,
      attributes,
      expiresAt: item.expiresAt,
      serverTime: new Date(),
    }
    result.set(row.userId, [...(result.get(row.userId) || []), value])
  }
  return result
}
