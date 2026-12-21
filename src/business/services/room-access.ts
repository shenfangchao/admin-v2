import { randomUUID } from 'node:crypto'
import type { Prisma, Room } from '@prisma/client'
import { forbidden, insufficientBalance } from '../lib/errors.js'

type AccessSource = 'membership' | 'reservation'

export async function ensureRoomAccessPass(
  tx: Prisma.TransactionClient,
  room: Room,
  userId: string,
  source: AccessSource,
) {
  if (!room.isPaid || !room.price.greaterThan(0) || room.hostId === userId)
    return { pass: null, charged: false }

  if (!(await tx.appFeature.count({ where: { appId: room.appId, key: 'wallet', enabled: true } })))
    forbidden('未启用钱包')
  const candidateId = randomUUID()
  const pass = await tx.roomAccessPass.upsert({
    where: { appId_roomId_userId: { appId: room.appId, roomId: room.id, userId } },
    create: {
      id: candidateId,
      appId: room.appId,
      roomId: room.id,
      userId,
      source,
      amountPaid: room.price,
      currency: room.currency,
    },
    update: {},
  })
  if (pass.id !== candidateId) return { pass, charged: false }

  const changedWallet = await tx.wallet.updateMany({
    where: { appId: room.appId, userId, currency: room.currency, balance: { gte: room.price } },
    data: { balance: { decrement: room.price } },
  })
  if (!changedWallet.count) insufficientBalance(`余额不足，需要 ${room.price.toString()} ${room.currency}`)
  const wallet = await tx.wallet.findUniqueOrThrow({
    where: { appId_userId_currency: { appId: room.appId, userId, currency: room.currency } },
  })
  await tx.walletTransaction.create({
    data: {
      appId: room.appId,
      userId,
      type: source === 'reservation' ? 'voice_room_reservation' : 'voice_room_membership',
      amount: room.price.negated(),
      balanceAfter: wallet.balance,
      currency: room.currency,
      referenceType: source === 'reservation' ? 'voice_room_reservation' : 'voice_room_membership',
      referenceId: room.id,
      metadata: { accessPassId: pass.id, source },
    },
  })
  return { pass, charged: true }
}
