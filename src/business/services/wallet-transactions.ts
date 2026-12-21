import type { WalletTransaction } from '@prisma/client'
import { prisma } from '../lib/prisma.js'

const fallbackTitles: Record<string, string> = {
  purchase: '金币充值',
  shop_purchase: '商城购物',
  unlock: '付费内容解锁',
  voice_room_membership: '语聊房门票',
  voice_room_reservation: '语聊房预约',
  activity_entry: '活动门票',
  reward: '金币奖励',
  daily_check_in: 'Daily Check-in',
  referral_reward: '邀请好友奖励',
  adjustment: '余额调整',
}

export async function attachWalletTransactionTitles(appId: string, items: WalletTransaction[]) {
  const purchaseIds = referenceIds(items, 'purchase')
  const contentIds = referenceIds(items, 'content')
  const roomIds = [
    ...new Set([
      ...referenceIds(items, 'voice_room_membership'),
      ...referenceIds(items, 'voice_room_reservation'),
    ]),
  ]
  const activityIds = referenceIds(items, 'activity_participation')
  const [purchases, contents, rooms, activities] = await Promise.all([
    purchaseIds.length
      ? prisma.purchaseTransaction.findMany({
          where: { appId, id: { in: purchaseIds } },
          select: { id: true, productId: true },
        })
      : [],
    contentIds.length
      ? prisma.content.findMany({
          where: { appId, id: { in: contentIds } },
          select: { id: true, title: true },
        })
      : [],
    roomIds.length
      ? prisma.room.findMany({ where: { appId, id: { in: roomIds } }, select: { id: true, name: true } })
      : [],
    activityIds.length
      ? prisma.discoverItem.findMany({
          where: { appId, id: { in: activityIds } },
          select: { id: true, title: true },
        })
      : [],
  ])
  const productIds = [...new Set(purchases.map((item) => item.productId))]
  const products = productIds.length
    ? await prisma.storeProduct.findMany({
        where: { appId, productId: { in: productIds } },
        select: { productId: true, name: true },
      })
    : []
  const purchaseMap = new Map(purchases.map((item) => [item.id, item.productId]))
  const productMap = new Map(products.map((item) => [item.productId, item.name]))
  const contentMap = new Map(contents.map((item) => [item.id, item.title]))
  const roomMap = new Map(rooms.map((item) => [item.id, item.name]))
  const activityMap = new Map(activities.map((item) => [item.id, item.title]))

  return items.map((item) => ({
    ...item,
    title: transactionTitle(item, { purchaseMap, productMap, contentMap, roomMap, activityMap }),
    direction: item.amount.isNegative() ? 'expense' : 'income',
  }))
}

function referenceIds(items: WalletTransaction[], type: string) {
  return [
    ...new Set(
      items
        .filter((item) => item.referenceType === type && item.referenceId)
        .map((item) => item.referenceId!),
    ),
  ]
}

function transactionTitle(
  item: WalletTransaction,
  maps: {
    purchaseMap: Map<string, string>
    productMap: Map<string, string>
    contentMap: Map<string, string | null>
    roomMap: Map<string, string>
    activityMap: Map<string, string>
  },
) {
  if (item.note?.trim()) return item.note.trim()
  const referenceId = item.referenceId ?? ''
  if (item.type === 'purchase')
    return maps.productMap.get(maps.purchaseMap.get(referenceId) ?? '') ?? fallbackTitles.purchase
  if (item.type === 'unlock') return maps.contentMap.get(referenceId) ?? fallbackTitles.unlock
  if (item.type === 'voice_room_membership')
    return maps.roomMap.get(referenceId) ?? fallbackTitles.voice_room_membership
  if (item.type === 'voice_room_reservation')
    return maps.roomMap.get(referenceId) ?? fallbackTitles.voice_room_reservation
  if (item.type === 'activity_entry')
    return maps.activityMap.get(referenceId) ?? fallbackTitles.activity_entry
  return fallbackTitles[item.type] ?? item.type
}
