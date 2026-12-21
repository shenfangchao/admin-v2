import { Prisma, type InventoryItem } from '@prisma/client'
import { virtualGoodPolicy } from './virtual-goods.js'
import { jsonObject } from '../lib/http.js'
import { prisma } from '../lib/prisma.js'
import { AppError, badRequest, insufficientBalance, notFound } from '../lib/errors.js'

export const avatarFrameType = 'avatar_frame'

export function inventoryIsValid(item: Pick<InventoryItem, 'expiresAt'>, now: Date): boolean {
  return item.expiresAt === null || item.expiresAt.getTime() > now.getTime()
}

// 用户行锁串行化同一用户的购买与佩戴，避免并发请求重复扣费或覆盖槽位。
export async function lockShopUser(tx: Prisma.TransactionClient, appId: string, userId: string) {
  const rows = await tx.$queryRaw<
    Array<{ id: string }>
  >`SELECT id FROM User WHERE id = ${userId} AND appId = ${appId} AND status = 'active' AND deleted_at IS NULL FOR UPDATE`
  if (!rows.length) notFound('用户不存在')
}

export async function purchaseProduct(
  appId: string,
  userId: string,
  productId: string,
  requestId: string,
  expectedPrice?: string,
) {
  return prisma.$transaction(async (tx) => {
    await lockShopUser(tx, appId, userId)
    const existing = await tx.shopOrder.findUnique({
      where: { appId_userId_requestId: { appId, userId, requestId } },
    })
    if (existing) {
      if (existing.productId !== productId)
        throw new AppError(409, 'REQUEST_REUSED', '购买请求标识已用于其他商品')
      const item = await tx.inventoryItem.findUnique({
        where: { appId_userId_productId: { appId, userId, productId } },
      })
      if (!item) throw new AppError(409, 'PURCHASE_REVOKED', '该订单对应的背包物品已被删除，请刷新背包')
      const wallet = await tx.wallet.findUniqueOrThrow({
        where: { appId_userId_currency: { appId, userId, currency: existing.currency } },
      })
      return { order: existing, item, balance: wallet.balance, currency: wallet.currency, idempotent: true }
    }
    if (
      await tx.walletTransaction.findFirst({
        where: { appId, userId, type: 'shop_purchase', metadata: { path: '$.requestId', equals: requestId } },
      })
    )
      throw new AppError(409, 'REQUEST_ALREADY_PROCESSED', '该购买请求已处理，对应订单已被删除，请刷新背包')
    await tx.$queryRaw`SELECT id FROM catalog_products WHERE id = ${productId} AND app_id = ${appId} FOR UPDATE`
    const product = await tx.catalogProduct.findFirst({
      where: { id: productId, appId, active: true, deletedAt: null },
    })
    if (!product) notFound('商品不存在或已下架')
    if (expectedPrice !== undefined && !product.price.equals(expectedPrice))
      throw new AppError(409, 'PRICE_CHANGED', '商品价格已变化，请刷新后重试')
    if (!virtualGoodPolicy(product.type, product.attributes).enabled)
      badRequest('此商品未启用背包购买，请使用对应业务入口')
    if (product.price.isNegative() || (product.durationSeconds !== null && product.durationSeconds <= 0))
      badRequest('商品配置不正确')
    const owned = await tx.inventoryItem.findUnique({
      where: { appId_userId_productId: { appId, userId, productId } },
    })
    if (owned && (product.type === avatarFrameType || inventoryIsValid(owned, new Date())))
      throw new AppError(409, 'ALREADY_OWNED', '该商品已购买，暂不支持重复购买')
    // 条件扣减避免与其他消费接口并发时透支。
    const changed = await tx.wallet.updateMany({
      where: { appId, userId, currency: product.currency, balance: { gte: product.price } },
      data: { balance: { decrement: product.price } },
    })
    if (!changed.count) insufficientBalance()
    const wallet = await tx.wallet.findUniqueOrThrow({
      where: { appId_userId_currency: { appId, userId, currency: product.currency } },
    })
    const now = new Date()
    const order = await tx.shopOrder.create({
      data: {
        appId,
        userId,
        productId,
        requestId,
        productName: product.name,
        productType: product.type,
        imageUrl: product.imageUrl,
        amount: product.price,
        currency: product.currency,
        durationSeconds: product.durationSeconds,
        createdAt: now,
      },
    })
    const itemData = {
      appId,
      userId,
      productId,
      orderId: order.id,
      type: product.type,
      attributes: jsonObject(product.attributes) as Prisma.InputJsonValue,
      name: product.name,
      imageUrl: product.imageUrl,
      acquiredAt: now,
      expiresAt:
        product.durationSeconds === null ? null : new Date(now.getTime() + product.durationSeconds * 1000),
    }
    if (owned) await tx.userEquipment.deleteMany({ where: { appId, userId, inventoryItemId: owned.id } })
    const item = await tx.inventoryItem.upsert({
      where: { appId_userId_productId: { appId, userId, productId } },
      create: itemData,
      update: itemData,
    })
    await tx.walletTransaction.create({
      data: {
        appId,
        userId,
        type: 'shop_purchase',
        amount: product.price.negated(),
        balanceAfter: wallet.balance,
        currency: product.currency,
        referenceType: 'shop_order',
        referenceId: order.id,
        note: product.name,
        metadata: { productId, inventoryItemId: item.id, requestId },
      },
    })
    return { order, item, balance: wallet.balance, currency: wallet.currency, idempotent: false }
  })
}

export async function equipItem(appId: string, userId: string, slot: string, itemId: string | null) {
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(slot)) badRequest('使用槽位格式不正确')
  return prisma.$transaction(async (tx) => {
    await lockShopUser(tx, appId, userId)
    if (itemId === null) {
      await tx.userEquipment.deleteMany({ where: { appId, userId, slot } })
      return { equipped: false }
    }
    await tx.$queryRaw`SELECT id FROM inventory_items WHERE id = ${itemId} AND app_id = ${appId} FOR UPDATE`
    const item = await tx.inventoryItem.findFirst({ where: { id: itemId, appId, userId } })
    if (!item) notFound('背包中没有此商品')
    const policy = virtualGoodPolicy(item.type, item.attributes)
    if (!policy.enabled || policy.slot !== slot) badRequest('商品不能用于此槽位')
    if (!inventoryIsValid(item, new Date())) throw new AppError(409, 'ITEM_EXPIRED', '该商品已到期')
    await tx.userEquipment.upsert({
      where: { appId_userId_slot: { appId, userId, slot } },
      create: { appId, userId, slot, inventoryItemId: item.id },
      update: { inventoryItemId: item.id },
    })
    return { equipped: true }
  })
}

export async function equippedAvatarFrame(appId: string, userId: string) {
  const equipment = await prisma.userEquipment.findUnique({
    where: { appId_userId_slot: { appId, userId, slot: avatarFrameType } },
  })
  if (!equipment) return null
  const item = await prisma.inventoryItem.findFirst({
    where: { id: equipment.inventoryItemId, appId, userId, type: avatarFrameType },
  })
  if (!item || !inventoryIsValid(item, new Date())) return null
  return {
    inventoryItemId: item.id,
    productId: item.productId,
    imageUrl: item.imageUrl,
    expiresAt: item.expiresAt,
    serverTime: new Date(),
  }
}
