import { giftEffectSnapshot } from './gift-effects.js'
import { Prisma } from '@prisma/client'
import { AppError, badRequest, insufficientBalance, notFound } from '../lib/errors.js'
import { socialTransaction } from './social-common.js'
import { appendDirectMessage, directConversation, presentDirectMessage } from './direct-messages.js'

export async function sendDirectGift(
  appId: string,
  senderId: string,
  conversationId: string,
  productId: string,
  requestId: string,
  expectedPrice: string,
) {
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,64}$/.test(requestId))
    badRequest('requestId 须为 8–64 位字母、数字、下划线或横线')
  if (typeof expectedPrice !== 'string' || !/^\d{1,16}(\.\d{1,2})?$/.test(expectedPrice))
    badRequest('expectedPrice 格式不正确')
  return socialTransaction(async (tx) => {
    const { conversation, peerId } = await directConversation(tx, appId, senderId, conversationId, true)
    if (conversation.type === 'bottle') badRequest('漂流瓶只支持文字和语音交流')
    const existing = await tx.shopOrder.findUnique({
      where: { appId_userId_requestId: { appId, userId: senderId, requestId } },
    })
    if (existing) {
      const delivery = await tx.directGiftDelivery.findFirst({
        where: { appId, orderId: existing.id },
        include: { message: true },
      })
      if (
        existing.productId !== productId ||
        existing.productType !== 'direct_gift' ||
        delivery?.conversationId !== conversationId ||
        delivery.recipientId !== peerId
      )
        throw new AppError(409, 'REQUEST_REUSED', '送礼请求标识已用于其他订单')
      const wallet = await tx.wallet.findUniqueOrThrow({
        where: { appId_userId_currency: { appId, userId: senderId, currency: existing.currency } },
      })
      return {
        order: existing,
        message: delivery.message ? presentDirectMessage(delivery.message) : null,
        balance: wallet.balance,
        idempotent: true,
      }
    }
    // 后台删除订单也不能让同一请求重新扣币或重新发礼物。
    const previous = await tx.walletTransaction.findFirst({
      where: {
        appId,
        userId: senderId,
        type: 'direct_gift',
        metadata: { path: '$.requestId', equals: requestId },
      },
    })
    if (previous) throw new AppError(409, 'GIFT_ORDER_REMOVED', '送礼记录已被移除，请使用新的请求标识')
    const product = await tx.catalogProduct.findFirst({
      where: { appId, id: productId, type: 'direct_gift', active: true, deletedAt: null },
    })
    if (!product) notFound('礼物不存在或已下架')
    if (product.currency !== 'COIN' || !product.price.isPositive()) badRequest('礼物价格配置错误')
    if (!product.price.equals(new Prisma.Decimal(expectedPrice)))
      throw new AppError(409, 'PRICE_CHANGED', '礼物价格已变化，请重新选择')
    const changed = await tx.wallet.updateMany({
      where: { appId, userId: senderId, currency: 'COIN', balance: { gte: product.price } },
      data: { balance: { decrement: product.price } },
    })
    if (!changed.count) insufficientBalance()
    const order = await tx.shopOrder.create({
      data: {
        appId,
        userId: senderId,
        productId,
        requestId,
        productName: product.name,
        productType: 'direct_gift',
        imageUrl: product.imageUrl,
        amount: product.price,
        currency: product.currency,
      },
    })
    const effect = giftEffectSnapshot(product.attributes)
    const payload = {
      ...(effect ? { giftEffect: effect } : {}),
      orderId: order.id,
      productId,
      recipientId: peerId,
      code: product.code,
      name: product.name,
      imageUrl: product.imageUrl,
      price: product.price.toString(),
      currency: product.currency,
    }
    const message = await appendDirectMessage(tx, appId, senderId, conversation, {
      body: product.name,
      externalId: `direct-gift:${order.id}`,
      attributes: { __socialMessage: { type: 'gift', payload } },
    })
    await tx.directGiftDelivery.create({
      data: { appId, orderId: order.id, conversationId, recipientId: peerId, messageId: message.id },
    })
    const wallet = await tx.wallet.findUniqueOrThrow({
      where: { appId_userId_currency: { appId, userId: senderId, currency: product.currency } },
    })
    await tx.walletTransaction.create({
      data: {
        appId,
        userId: senderId,
        type: 'direct_gift',
        amount: product.price.negated(),
        balanceAfter: wallet.balance,
        currency: product.currency,
        referenceType: 'direct_gift',
        referenceId: order.id,
        note: product.name,
        metadata: { requestId, conversationId, recipientId: peerId, productId, messageId: message.id },
      },
    })
    return { order, message: presentDirectMessage(message), balance: wallet.balance, idempotent: false }
  })
}
