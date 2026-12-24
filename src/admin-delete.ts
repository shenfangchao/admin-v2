import { releaseObjects } from './oss.js'
import { endPeerCalls } from './business/services/social-common.js'
import { Prisma } from '@prisma/client'
import { type Tx, type Body, textField } from './accounts.js'
import { FormError } from './catalog.js'
import { checkResource } from './admin-related.js'
import { digest } from './auth.js'
import { commentScope, kinds } from './business/management.js'

export const removable: Record<string, string> = {
  feeds: '动态、评论、点赞、收藏及关联媒体记录',
  activities: '活动、参与记录及评论',
  places: '地点、到访、地点笔记、清单关联和评论',
  content: '内容、媒体关联、评论和互动记录',
  rooms: '房间、成员、预约、房间消息和关联对局',
  direct: '会话、成员和全部私信',
  groups: '群组、成员及群消息',
  social: '好友申请记录',
  bottles: '漂流瓶、回复及关联会话',
  games: '排行榜定义',
  shop: '商品及该商品的库存和装备记录',
  records: '用户记录',
  realtime: '通知记录',
  push: '推送任务',
  calls: '已结束的通话记录',
}
async function clearReferences(tx: Tx, appId: string, ids: string[]) {
  if (!ids.length) return
  const where = { appId, targetId: { in: ids } }
  await tx.notification.deleteMany({ where })
  await tx.ticket.deleteMany({ where })
}

// 回复会被外键级联删除。预先收集整棵回复树，按真实可见数扣减，保留已有的人工基数。
export async function eraseComments(tx: Tx, appId: string, scope: Prisma.CommentWhereInput) {
  let rows = await tx.comment.findMany({ where: { appId, ...scope } })
  const ids = new Set<string>()
  const counts = new Map<string, number>()
  while (rows.length) {
    const parents = []
    for (const row of rows) {
      if (ids.has(row.id)) continue
      ids.add(row.id)
      parents.push(row.id)
      if (row.deletedAt) continue
      const key = row.contentId ? 'c' + row.contentId : 'd' + row.discoverItemId
      counts.set(key, (counts.get(key) || 0) + 1)
    }
    if (!parents.length) break
    rows = await tx.comment.findMany({ where: { appId, parentId: { in: parents } } })
  }
  if (!ids.size) return 0
  await clearReferences(tx, appId, [...ids])
  await tx.comment.deleteMany({ where: { appId, id: { in: [...ids] } } })
  for (const [key, n] of counts) {
    const table = key[0] === 'c' ? Prisma.raw('contents') : Prisma.raw('discover_items')
    await tx.$executeRaw(
      Prisma.sql`UPDATE ${table} SET comment_count=GREATEST(0,comment_count-${n}) WHERE app_id=${appId} AND id=${key.slice(1)}`,
    )
  }
  return ids.size
}

async function erasePublished(tx: Tx, appId: string, contentIds: string[], discoverIds: string[]) {
  if (!contentIds.length && !discoverIds.length) return
  const notes = await tx.placeNote.findMany({
    where: { appId, placeId: { in: discoverIds } },
    select: { contentId: true },
  })
  const contentId = { in: [...contentIds, ...notes.map((n) => n.contentId)] }
  const discoverItemId = { in: discoverIds }
  await eraseComments(tx, appId, { OR: [{ contentId }, { discoverItemId }] })
  await clearReferences(tx, appId, [...contentId.in, ...discoverIds])
  await tx.content.deleteMany({ where: { appId, id: contentId } })
  await tx.discoverItem.deleteMany({ where: { appId, id: discoverItemId } })
}

export async function eraseUserMessages(tx: Tx, appId: string, id: string) {
  const filter = { appId, userId: id }
  const messages = await tx.directMessage.findMany({
    where: { appId, senderId: id },
    select: { id: true, conversationId: true },
  })
  const rooms = await tx.roomMessage.findMany({
    where: { appId, OR: [{ senderId: id }, { roomIdRelation: { hostId: id } }] },
    select: { id: true },
  })
  await clearReferences(
    tx,
    appId,
    [...messages, ...rooms].map((m) => m.id),
  )
  await tx.directMessage.deleteMany({ where: { appId, senderId: id } })
  const memberships = await tx.conversationMember.findMany({
    where: filter,
    select: { conversationId: true },
  })
  await tx.conversationMember.deleteMany({ where: filter })
  for (const { conversationId } of memberships) {
    const remaining = await tx.conversationMember.count({ where: { appId, conversationId } })
    if (!remaining) {
      await eraseConversation(tx, appId, conversationId)
      continue
    }
    // 单聊只剩本人时隐藏会话，避免解除拉黑关系后空会话重新出现在收件箱。
    if (remaining === 1) {
      await tx.conversation.updateMany({
        where: { appId, id: conversationId, type: 'direct', deletedAt: null },
        data: { deletedAt: new Date() },
      })
    }
    const last = await tx.directMessage.findFirst({
      where: { appId, conversationId, deletedAt: null },
      orderBy: { sentAt: 'desc' },
    })
    await tx.conversation.updateMany({
      where: { appId, id: conversationId },
      data: { lastMessageAt: last?.sentAt ?? null },
    })
  }
}

export async function eraseUserData(tx: Tx, appId: string, id: string) {
  // 外键可删除互动行，但需要同步修正其他作者的公开计数。
  const filter = { appId, userId: id }
  const likes = await tx.discoverLike.findMany({ where: filter, select: { discoverItemId: true } })
  const favorites = await tx.discoverFavorite.findMany({ where: filter, select: { discoverItemId: true } })
  const reactions = await tx.contentReaction.findMany({
    where: { ...filter, type: 'like' },
    select: { contentId: true },
  })
  const bookmarks = await tx.contentBookmark.findMany({ where: filter, select: { contentId: true } })
  for (const row of likes)
    await tx.discoverItem.updateMany({
      where: { appId, id: row.discoverItemId, likeCount: { gt: 0 } },
      data: { likeCount: { decrement: 1 } },
    })
  for (const row of favorites)
    await tx.discoverItem.updateMany({
      where: { appId, id: row.discoverItemId, favoriteCount: { gt: 0 } },
      data: { favoriteCount: { decrement: 1 } },
    })
  for (const row of reactions)
    await tx.content.updateMany({
      where: { appId, id: row.contentId, likeCount: { gt: 0 } },
      data: { likeCount: { decrement: 1 } },
    })
  for (const row of bookmarks)
    await tx.content.updateMany({
      where: { appId, id: row.contentId, bookmarkCount: { gt: 0 } },
      data: { bookmarkCount: { decrement: 1 } },
    })
  await eraseUserMessages(tx, appId, id)
  await tx.driftBottle.updateMany({
    where: { appId, pickerId: id },
    data: { pickerId: null, status: 'removed' },
  })
  const items = await tx.discoverItem.findMany({ where: { appId, ownerId: id }, select: { id: true } })
  const contents = await tx.content.findMany({ where: { appId, authorId: id }, select: { id: true } })
  await erasePublished(
    tx,
    appId,
    contents.map((c) => c.id),
    items.map((i) => i.id),
  )
  await eraseComments(tx, appId, { authorId: id })
  await clearReferences(tx, appId, [id])
  // 删除账号会级联清除账本。仅保留不可反查账号的交易摘要，避免旧凭据再次发币。
  const purchases = await tx.purchaseTransaction.findMany({
    where: { appId, userId: id },
    select: { transactionId: true },
  })
  const credits = await tx.walletTransaction.findMany({
    where: { appId, userId: id, type: 'purchase' },
    select: { metadata: true },
  })
  const transactions = new Set(purchases.map((p) => p.transactionId))
  for (const credit of credits) {
    const value = (credit.metadata as Prisma.JsonObject | null)?.transactionId
    if (typeof value === 'string') transactions.add(value)
  }
  if (transactions.size)
    await tx.appSetting.createMany({
      data: [...transactions].map((value) => ({ appId, key: 'redeemed:' + digest(value), value: true })),
      skipDuplicates: true,
    })
  await tx.paymentAttempt.deleteMany({ where: { appId, userId: id } })
}

async function eraseConversation(tx: Tx, appId: string, id: string) {
  await tx.driftBottle.updateMany({ where: { appId, conversationId: id }, data: { status: 'removed' } })
  const messages = await tx.directMessage.findMany({
    where: { appId, conversationId: id },
    select: { id: true },
  })
  await clearReferences(tx, appId, [id, ...messages.map((m) => m.id)])
  await tx.conversation.delete({ where: { appId, id } })
  return { action: 'delete', id }
}

function stale() {
  throw new FormError(409, '记录不存在或已变化，请刷新后重试')
}
export async function eraseRecord(tx: Tx, appId: string, key: string, body: Body) {
  const id = textField(body.id, 36)
  const resource = textField(body.resource, 32, true)
  const parent = textField(body.parentId, 36, true)
  const where = { appId, id }
  if (!resource) {
    const tables: Record<string, string> = {
      activities: 'discover_items',
      feeds: 'discover_items',
      places: 'discover_items',
      content: 'contents',
      groups: 'chat_groups',
      rooms: 'rooms',
      direct: 'conversations',
      shop: 'catalog_products',
      games: 'leaderboards',
      records: 'user_records',
      social: 'connection_requests',
    }
    if (Object.hasOwn(tables, key)) {
      const [current] = await tx.$queryRaw<{ updatedAt: Date }[]>(
        Prisma.sql`SELECT updated_at AS updatedAt FROM ${Prisma.raw(tables[key])} WHERE app_id=${appId} AND id=${id} FOR UPDATE`,
      )
      if (!current || current.updatedAt.toISOString() !== body.updatedAt) stale()
    }
  }
  if (resource === 'comments' && ['feeds', 'activities', 'places', 'content'].includes(key)) {
    const count = await eraseComments(tx, appId, { id, ...commentScope(key) })
    if (!count) stale()
    return { action: 'delete', resource, id, count }
  }
  if (resource) checkResource(key, resource)
  const target = resource ? key + '.' + resource : key
  let result: { count: number }
  switch (target) {
    case 'profile.following':
    case 'profile.followers': {
      const filter =
        resource === 'following' ? { ...where, followerId: parent } : { ...where, followingId: parent }
      const row = await tx.userFollow.findFirst({ where: filter })
      result = await tx.userFollow.deleteMany({ where: filter })
      if (row && result.count) await endPeerCalls(tx, appId, row.followerId, row.followingId)
      break
    }
    case 'profile.blocked':
      result = await tx.userBlock.deleteMany({ where: { ...where, blockerId: parent } })
      break
    case 'profile.logins':
      result = await tx.loginLog.deleteMany({ where })
      break
    case 'rooms.members':
      result = await tx.roomMember.deleteMany({ where: { ...where, roomId: parent, role: { not: 'host' } } })
      break
    case 'rooms.reservations':
      result = await tx.roomReservation.deleteMany({ where: { ...where, roomId: parent } })
      break
    case 'rooms.messages':
      result = await tx.roomMessage.deleteMany({ where: { ...where, roomId: parent } })
      break
    case 'activities.participants':
      result = await tx.discoverParticipant.deleteMany({
        where: { ...where, discoverItemId: parent, discoverItemIdRelation: { kind: kinds.activities } },
      })
      break
    case 'groups.members': {
      if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647) stale()
      const groups = await tx.$queryRaw<
        { id: string }[]
      >`SELECT id FROM chat_groups WHERE app_id=${appId} AND id=${parent} FOR UPDATE`
      if (!groups.length) stale()
      if ((await tx.chatGroupMember.count({ where: { groupId: parent } })) <= 1)
        throw new FormError(409, '请至少保留一名群成员')
      const removed = await tx.chatGroupMember.deleteMany({
        where: { id: Number(id), groupId: parent, group: { appId } },
      })
      if (!removed.count) stale()
      await tx.chatGroup.update({ where: { id: parent }, data: { updatedAt: new Date() } })
      return { action: 'delete', resource, id, parent }
    }
    case 'groups.messages':
      result = await tx.chatGroupMessage.deleteMany({ where: { id, groupId: parent, group: { appId } } })
      break
    case 'direct.messages': {
      result = await tx.directMessage.deleteMany({ where: { ...where, conversationId: parent } })
      const last = await tx.directMessage.findFirst({
        where: { appId, conversationId: parent, deletedAt: null },
        orderBy: { sentAt: 'desc' },
      })
      await tx.conversation.update({
        where: { appId, id: parent },
        data: { lastMessageAt: last?.sentAt ?? null },
      })
      break
    }
    case 'bottles.replies':
      result = await tx.driftBottleReply.deleteMany({ where: { ...where, bottleId: parent } })
      break
    case 'places.lists':
      result = await tx.placeList.deleteMany({ where })
      break
    case 'wallet.products':
      result = await tx.storeProduct.deleteMany({ where })
      break
    case 'wallet.purchases': {
      const order = await tx.purchaseTransaction.findFirstOrThrow({ where })
      const ledger = await tx.walletTransaction.findFirst({
        where: {
          appId,
          userId: order.userId,
          type: 'purchase',
          metadata: { path: '$.transactionId', equals: order.transactionId },
        },
      })
      if (!ledger || order.status === 'refunded')
        throw new FormError(409, '该订单缺少防重账本或已退款，不能直接删除')
      await tx.paymentAttempt.deleteMany({ where: { appId, transactionId: order.transactionId } })
      result = await tx.purchaseTransaction.deleteMany({ where })
      break
    }
    case 'shop.inventory':
      result = await tx.inventoryItem.deleteMany({ where })
      break
    case 'shop.orders': {
      const order = await tx.shopOrder.findFirstOrThrow({ where })
      const entries = await tx.walletTransaction.findMany({
        where: { appId, userId: order.userId, referenceId: id },
      })
      for (const entry of entries)
        await tx.walletTransaction.update({
          where: { id: entry.id, appId },
          data: {
            metadata: {
              ...(entry.metadata as Prisma.JsonObject),
              productId: order.productId,
              requestId: order.requestId,
            },
          },
        })
      await tx.inventoryItem.updateMany({ where: { appId, orderId: id }, data: { orderId: null } })
      result = await tx.shopOrder.deleteMany({ where })
      break
    }
    case 'places.notes':
    case 'content': {
      await tx.content.findFirstOrThrow({
        where: { ...where, kind: resource ? 'geo_note' : { not: 'geo_note' } },
      })
      await erasePublished(tx, appId, [id], [])
      return { action: 'delete', id, resource }
    }
    case 'activities':
    case 'places':
    case 'feeds': {
      await tx.discoverItem.findFirstOrThrow({ where: { ...where, kind: kinds[key] } })
      await erasePublished(tx, appId, [], [id])
      return { action: 'delete', id }
    }
    case 'rooms': {
      const messages = await tx.roomMessage.findMany({ where: { appId, roomId: id }, select: { id: true } })
      await clearReferences(
        tx,
        appId,
        messages.map((m) => m.id),
      )
      result = await tx.room.deleteMany({ where })
      break
    }
    case 'direct':
      return eraseConversation(tx, appId, id)
    case 'groups':
      result = await tx.chatGroup.deleteMany({ where })
      break
    case 'social':
      result = await tx.connectionRequest.deleteMany({ where })
      break
    case 'bottles': {
      const bottle = await tx.driftBottle.findFirstOrThrow({ where })
      const replies = await tx.driftBottleReply.findMany({
        where: { appId, bottleId: id },
        select: { id: true },
      })
      await clearReferences(
        tx,
        appId,
        replies.map((r) => r.id),
      )
      if (bottle.conversationId) await eraseConversation(tx, appId, bottle.conversationId)
      result = await tx.driftBottle.deleteMany({ where })
      break
    }
    case 'games':
      result = await tx.leaderboard.deleteMany({ where })
      break
    case 'shop':
      result = await tx.catalogProduct.deleteMany({ where })
      break
    case 'records':
      result = await tx.userRecord.deleteMany({
        where: { ...where, NOT: { recordType: { startsWith: 'mine-party-' } } },
      })
      break
    case 'calls':
      result = await tx.videoCall.deleteMany({ where: { ...where, endedAt: { not: null } } })
      break
    case 'push':
      result = await tx.pushJob.deleteMany({ where })
      break
    case 'realtime':
      result = await tx.notification.deleteMany({ where })
      break
    default:
      throw new FormError(422, '此资源不支持永久删除')
  }
  if (result.count !== 1) stale()
  await clearReferences(tx, appId, [id])
  return { action: 'delete', resource, id, parent }
}

// 仅平台管理员可操作。保留独立的管理员账号和操作审计。
export async function eraseApp(tx: Tx, appId: string, publicId: string, revision: string) {
  const [app] = await tx.$queryRaw<
    { publicId: string; revision: number }[]
  >`SELECT publicId,revision FROM App WHERE id=${appId} FOR UPDATE`
  if (!app || app.publicId !== publicId || String(app.revision) !== revision)
    throw new FormError(409, '应用 ID 不匹配或配置已变化')
  const where = { appId }
  await tx.adminSession.updateMany({ where, data: { appId: null, version: { increment: 1 } } })
  await tx.appKey.deleteMany({ where })
  await tx.appFeature.deleteMany({ where })
  await tx.appConfigRevision.deleteMany({ where })
  await tx.membership.deleteMany({ where })
  await tx.challenge.deleteMany({ where })
  await tx.signupConfig.deleteMany({ where })
  await tx.legalDocument.deleteMany({ where })
  await tx.ticket.deleteMany({ where })
  await tx.paymentAttempt.deleteMany({ where })
  await tx.migrationRecord.deleteMany({ where })
  await tx.user.updateMany({ where, data: { avatarId: null, voiceIntroId: null } })
  await tx.voiceRecording.deleteMany({ where })
  await tx.media.deleteMany({ where })
  await releaseObjects(tx, appId)
  await tx.user.deleteMany({ where })
  await tx.app.delete({ where: { id: appId } })
}
