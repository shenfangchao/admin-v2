import { prisma } from '../lib/prisma.js'
import { AppError, badRequest, insufficientBalance, notFound, forbidden } from '../lib/errors.js'
import { lockShopUser } from './shop.js'

export async function sendRoomGift(
  appId: string,
  userId: string,
  roomId: string,
  productId: string,
  requestId: string,
  expectedPrice: string,
) {
  return prisma.$transaction(async (tx) => {
    const rooms = await tx.$queryRaw<
      Array<{ id: string; hostId: string; status: string }>
    >`SELECT id, host_id AS hostId, status FROM rooms WHERE id=${roomId} AND app_id=${appId} AND deleted_at IS NULL FOR UPDATE`
    const room = rooms[0]
    if (!room) notFound('房间不存在')
    await lockShopUser(tx, appId, userId)
    const existing = await tx.shopOrder.findUnique({
      where: { appId_userId_requestId: { appId, userId, requestId } },
    })
    if (existing) {
      const transaction = await tx.walletTransaction.findFirst({
        where: { appId, userId, referenceType: 'room_gift', referenceId: existing.id },
      })
      const metadata = transaction?.metadata as { roomId?: string } | undefined
      if (
        existing.productId !== productId ||
        existing.productType !== 'room_gift' ||
        metadata?.roomId !== roomId
      )
        throw new AppError(409, 'REQUEST_REUSED', '请求标识已被其他订单使用')
      const wallet = await tx.wallet.findUniqueOrThrow({
        where: { appId_userId_currency: { appId, userId, currency: existing.currency } },
      })
      return { order: existing, balance: wallet.balance, idempotent: true }
    }
    const previous = await tx.walletTransaction.findFirst({
      where: {
        appId,
        userId,
        referenceType: 'room_gift',
        metadata: { path: '$.requestId', equals: requestId },
      },
    })
    if (previous) throw new AppError(409, 'REQUEST_REUSED', '这笔礼物已发放')
    if (room.status !== 'active') throw new AppError(409, 'ROOM_ENDED', '房间已结束')
    if (room.hostId === userId) forbidden('不能向自己的房间送礼')
    const member = await tx.roomMember.findFirst({ where: { appId, roomId, userId, leftAt: null } })
    if (!member) forbidden('请先加入房间')
    const product = await tx.catalogProduct.findFirst({
      where: { id: productId, appId, type: 'room_gift', active: true, deletedAt: null },
    })
    if (!product) notFound('礼物已下架')
    if (product.currency !== 'COIN' || !product.price.isPositive()) badRequest('礼物价格配置错误')
    if (product.price.toString() !== expectedPrice)
      throw new AppError(409, 'PRICE_CHANGED', '礼物价格已变化，请重新选择')
    const changed = await tx.wallet.updateMany({
      where: { appId, userId, currency: 'COIN', balance: { gte: product.price } },
      data: { balance: { decrement: product.price } },
    })
    if (!changed.count) insufficientBalance()
    const wallet = await tx.wallet.findUniqueOrThrow({
      where: { appId_userId_currency: { appId, userId, currency: 'COIN' } },
    })
    const order = await tx.shopOrder.create({
      data: {
        appId,
        userId,
        productId,
        requestId,
        productName: product.name,
        productType: 'room_gift',
        imageUrl: product.imageUrl,
        amount: product.price,
        currency: 'COIN',
      },
    })
    await tx.walletTransaction.create({
      data: {
        appId,
        userId,
        type: 'room_gift',
        amount: product.price.negated(),
        balanceAfter: wallet.balance,
        currency: 'COIN',
        referenceType: 'room_gift',
        referenceId: order.id,
        note: product.name,
        metadata: { roomId, productId, giftCode: product.code, requestId },
      },
    })
    return { order, balance: wallet.balance, idempotent: false }
  })
}
