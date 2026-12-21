import type { Prisma } from '@prisma/client'

export interface FrameRewardRule {
  requestId: string
  threshold: number
  durationSeconds: number
}

async function rewardState(
  tx: Prisma.TransactionClient,
  appId: string,
  userId: string,
  rule: FrameRewardRule,
) {
  const order = await tx.shopOrder.findUnique({
    where: { appId_userId_requestId: { appId, userId, requestId: rule.requestId } },
  })
  // 已领取后固定原商品，避免商城排序变化或下架导致重复领取。
  const product = order
    ? null
    : await tx.catalogProduct.findFirst({
        where: { appId, type: 'avatar_frame', active: true, deletedAt: null },
        orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      })
  const productId = order?.productId ?? product?.id
  const item = productId
    ? await tx.inventoryItem.findUnique({ where: { appId_userId_productId: { appId, userId, productId } } })
    : null
  return { order, product, item }
}

export async function frameReward(
  tx: Prisma.TransactionClient,
  appId: string,
  userId: string,
  rule: FrameRewardRule,
) {
  const { order, product, item } = await rewardState(tx, appId, userId, rule)
  const base = { threshold: rule.threshold, durationSeconds: rule.durationSeconds }
  if (!order && !product) return { ...base, status: 'unavailable' }
  return {
    ...base,
    status: order
      ? item && (item.expiresAt === null || item.expiresAt > new Date())
        ? 'awarded'
        : 'expired'
      : 'locked',
    productId: order?.productId ?? product!.id,
    name: order?.productName ?? product!.name,
    imageUrl: order?.imageUrl ?? product!.imageUrl,
    expiresAt: order ? (item?.expiresAt?.toISOString() ?? null) : undefined,
  }
}

// 调用方持有用户行锁；奖励订单与背包随成绩在同一事务中提交。
export async function grantFrameReward(
  tx: Prisma.TransactionClient,
  appId: string,
  userId: string,
  bestScore: number,
  rule: FrameRewardRule,
) {
  if (bestScore < rule.threshold) return frameReward(tx, appId, userId, rule)
  const { order, product, item } = await rewardState(tx, appId, userId, rule)
  if (!order && product) {
    const now = new Date()
    const expiresAt =
      item?.expiresAt === null
        ? null
        : new Date(Math.max(now.getTime(), item?.expiresAt?.getTime() ?? 0) + rule.durationSeconds * 1000)
    const granted = await tx.shopOrder.create({
      data: {
        appId,
        userId,
        productId: product.id,
        requestId: rule.requestId,
        productName: product.name,
        productType: product.type,
        imageUrl: product.imageUrl,
        amount: 0,
        currency: product.currency,
        durationSeconds: rule.durationSeconds,
        createdAt: now,
      },
    })
    if (item) {
      // 与已购买的同款共用背包物品，增加七天，永久权益保持永久。
      await tx.inventoryItem.update({ where: { id: item.id }, data: { expiresAt } })
    } else {
      await tx.inventoryItem.create({
        data: {
          appId,
          userId,
          productId: product.id,
          orderId: granted.id,
          type: product.type,
          name: product.name,
          imageUrl: product.imageUrl,
          acquiredAt: now,
          expiresAt,
        },
      })
    }
  }
  return frameReward(tx, appId, userId, rule)
}
