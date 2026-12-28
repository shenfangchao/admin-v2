import { presenceUntil } from './business/services/room-live.js'
import { randomUUID } from 'node:crypto'
import { digest } from './auth.js'
import { type Tx, type Body, textField } from './accounts.js'
import { Grid, contains, newest } from './grid.js'
import { FormError } from './catalog.js'
import {
  requireFriends,
  friends,
  finishRequests,
  endPeerCalls,
  lockActiveUsers,
  ensureNotBlocked,
} from './business/services/social-common.js'
import { crossRoomMembershipFilters } from './business/services/user-blocks.js'

export const related: Record<string, Record<string, string>> = {
  profile: { following: '关注', followers: '粉丝', blocked: '黑名单', logins: '登录记录' },
  rooms: { members: '房间成员', reservations: '预约', messages: '房间消息' },
  activities: { participants: '参与用户' },
  direct: { messages: '私信消息' },
  groups: { members: '群成员', messages: '群消息' },
  places: { notes: '地点笔记', lists: '公开清单' },
  wallet: { products: '充值商品', purchases: '充值记录' },
  shop: { inventory: '用户道具', orders: '商城订单' },
  bottles: { replies: '漂流瓶回复' },
}

export async function groupCandidates(db: Tx, appId: string, groupId: string) {
  const group = await db.chatGroup.findFirstOrThrow({
    where: { id: groupId, appId, status: 'active' },
    select: { lastSeq: true, members: { select: { userId: true } } },
  })
  const ids = group.members.map((member) => member.userId)
  const where = {
    appId,
    status: 'active',
    deletedAt: null,
    chatMemberships: { none: { groupId } },
    userBlockByBlockerId: { none: { appId, blockedId: { in: ids } } },
    userBlockByBlockedId: { none: { appId, blockerId: { in: ids } } },
  }
  return { where, ids, lastSeq: group.lastSeq }
}

export function checkResource(key: string, resource: string) {
  if (!Object.hasOwn(related, key) || !Object.hasOwn(related[key], resource))
    throw new FormError(404, '明细类型无效')
}

export async function relatedData(db: Tx, appId: string, key: string, grid: Grid) {
  const { resource, parentId } = grid
  checkResource(key, resource)
  const term = contains(grid.q)
  grid.placeholder = '名称、内容或编号'
  const scope = { appId, id: parentId }
  if (key === 'profile' && resource !== 'logins') {
    const parent = await db.user.findFirstOrThrow({
      where: { ...scope, deletedAt: null },
      select: { displayName: true },
    })
    const match = grid.q ? { OR: [{ displayName: term }, { id: term }] } : undefined
    const title = parent.displayName
    if (resource === 'blocked') {
      const where = { appId, blockerId: parentId, blockedIdRelation: match }
      const rows = await db.userBlock.findMany({
        where,
        orderBy: newest,
        ...grid.range(await db.userBlock.count({ where })),
        include: { blockedIdRelation: { select: { displayName: true } } },
      })
      return {
        title,
        rows: rows.map((r) => ({
          id: r.id,
          name: r.blockedIdRelation.displayName,
          target: r.blockedId,
          time: r.createdAt,
        })),
      }
    }
    const following = resource === 'following'
    const where = following
      ? { appId, followerId: parentId, followingIdRelation: match }
      : { appId, followingId: parentId, followerIdRelation: match }
    const select = { select: { displayName: true } }
    const rows = await db.userFollow.findMany({
      where,
      orderBy: newest,
      ...grid.range(await db.userFollow.count({ where })),
      include: { followerIdRelation: select, followingIdRelation: select },
    })
    return {
      title,
      rows: rows.map((r) => ({
        id: r.id,
        name: following ? r.followingIdRelation.displayName : r.followerIdRelation.displayName,
        target: following ? r.followingId : r.followerId,
        time: r.createdAt,
      })),
    }
  }
  let title = ''
  if (key === 'rooms') title = (await db.room.findFirstOrThrow({ where: scope, select: { name: true } })).name
  if (key === 'activities')
    title = (
      await db.discoverItem.findFirstOrThrow({
        where: { ...scope, kind: { in: ['event', 'activity'] } },
        select: { title: true },
      })
    ).title
  if (key === 'direct') {
    const chat = await db.conversation.findFirstOrThrow({
      where: scope,
      select: {
        conversationMemberByConversationId: {
          where: { appId, userIdRelation: { appId } },
          orderBy: { joinedAt: 'asc' },
          select: { userIdRelation: { select: { displayName: true } } },
        },
      },
    })
    title =
      chat.conversationMemberByConversationId.map((m) => m.userIdRelation.displayName).join(' ↔ ') ||
      '暂无成员'
  }
  if (key === 'bottles') {
    const bottle = await db.driftBottle.findFirstOrThrow({
      where: scope,
      select: { body: true, user: { select: { displayName: true } } },
    })
    title = bottle.user.displayName + ' · ' + bottle.body.slice(0, 50)
  }
  if (key === 'groups') {
    const group = await db.chatGroup.findFirstOrThrow({ where: scope, select: { name: true, status: true } })
    if (resource === 'members') {
      grid.placeholder = '搜索成员昵称'
      const where = { groupId: parentId, user: { appId, displayName: grid.q ? term : undefined } }
      const owner = await db.chatGroupMember.findFirst({
        where: { groupId: parentId },
        orderBy: { id: 'asc' },
        select: { id: true },
      })
      const count = await db.chatGroupMember.count({ where: { groupId: parentId } })
      const members = await db.chatGroupMember.findMany({
        where,
        orderBy: { id: 'asc' },
        ...grid.range(grid.q ? await db.chatGroupMember.count({ where }) : count),
      })
      return {
        title: group.name,
        count,
        active: group.status === 'active',
        rows: members.map((m) => ({
          id: String(m.id),
          target: m.userId,
          name: m.id === owner?.id ? '群主' : '成员',
          time: m.joinedAt,
        })),
      }
    }
    const where = {
      groupId: parentId,
      group: { appId },
      OR: grid.q ? [{ text: term }, { sender: { displayName: term } }, { id: term }] : undefined,
    }
    const messages = await db.chatGroupMessage.findMany({
      where,
      orderBy: { seq: 'desc' },
      ...grid.range(await db.chatGroupMessage.count({ where })),
    })
    return {
      title: group.name,
      rows: messages.map((m) => ({
        id: m.id,
        name: m.text || '[' + m.kind + ']',
        target: m.senderId,
        time: m.createdAt,
      })),
    }
  }
  if (key === 'profile' && resource === 'logins') {
    const where = { appId, OR: grid.q ? [{ id: term }, { provider: term }, { userId: term }] : undefined }
    const rows = await db.loginLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...grid.range(await db.loginLog.count({ where })),
      select: { id: true, provider: true, userId: true, createdAt: true },
    })
    return {
      title,
      rows: rows.map((r) => ({ id: r.id, name: r.provider, target: r.userId, time: r.createdAt })),
    }
  }
  if (key === 'rooms' && resource === 'members') {
    const where = {
      appId,
      roomId: parentId,
      leftAt: null,
      OR: grid.q
        ? [{ id: term }, { role: term }, { userId: term }, { userIdRelation: { displayName: term } }]
        : undefined,
    }
    const rows = await db.roomMember.findMany({
      where,
      orderBy: [{ joinedAt: 'desc' }, { id: 'desc' }],
      ...grid.range(await db.roomMember.count({ where })),
      select: { id: true, role: true, userId: true, joinedAt: true },
    })
    return {
      title,
      rows: rows.map((r) => ({ id: r.id, name: r.role, target: r.userId, time: r.joinedAt })),
    }
  }
  if (key === 'rooms' && resource === 'reservations') {
    const where = {
      appId,
      roomId: parentId,
      OR: grid.q
        ? [{ id: term }, { status: term }, { userId: term }, { userIdRelation: { displayName: term } }]
        : undefined,
    }
    const rows = await db.roomReservation.findMany({
      where,
      orderBy: [{ reservedAt: 'desc' }, { id: 'desc' }],
      ...grid.range(await db.roomReservation.count({ where })),
      select: { id: true, status: true, userId: true, reservedAt: true },
    })
    return {
      title,
      rows: rows.map((r) => ({ id: r.id, name: r.status, target: r.userId, time: r.reservedAt })),
    }
  }
  if (key === 'rooms' && resource === 'messages') {
    const where = {
      appId,
      roomId: parentId,
      OR: grid.q
        ? [{ id: term }, { body: term }, { senderId: term }, { senderIdRelation: { displayName: term } }]
        : undefined,
    }
    const rows = await db.roomMessage.findMany({
      where,
      orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
      ...grid.range(await db.roomMessage.count({ where })),
      select: { id: true, body: true, senderId: true, sentAt: true },
    })
    return {
      title,
      rows: rows.map((r) => ({ id: r.id, name: r.body, target: r.senderId, time: r.sentAt })),
    }
  }
  if (key === 'activities' && resource === 'participants') {
    const where = {
      appId,
      discoverItemId: parentId,
      OR: grid.q
        ? [{ id: term }, { status: term }, { userId: term }, { userIdRelation: { displayName: term } }]
        : undefined,
    }
    const rows = await db.discoverParticipant.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...grid.range(await db.discoverParticipant.count({ where })),
      select: { id: true, status: true, userId: true, createdAt: true },
    })
    return {
      title,
      rows: rows.map((r) => ({ id: r.id, name: r.status, target: r.userId, time: r.createdAt })),
    }
  }
  if (key === 'direct' && resource === 'messages') {
    const where = {
      appId,
      conversationId: parentId,
      OR: grid.q
        ? [{ id: term }, { body: term }, { senderId: term }, { senderIdRelation: { displayName: term } }]
        : undefined,
    }
    const rows = await db.directMessage.findMany({
      where,
      orderBy: [{ sentAt: 'desc' }, { id: 'desc' }],
      ...grid.range(await db.directMessage.count({ where })),
      select: { id: true, body: true, senderId: true, sentAt: true },
    })
    return {
      title,
      rows: rows.map((r) => ({ id: r.id, name: r.body, target: r.senderId, time: r.sentAt })),
    }
  }
  if (key === 'bottles' && resource === 'replies') {
    const where = {
      appId,
      bottleId: parentId,
      OR: grid.q
        ? [{ id: term }, { body: term }, { userId: term }, { user: { displayName: term } }]
        : undefined,
    }
    const rows = await db.driftBottleReply.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...grid.range(await db.driftBottleReply.count({ where })),
      select: { id: true, body: true, userId: true, createdAt: true },
    })
    return {
      title,
      rows: rows.map((r) => ({ id: r.id, name: r.body, target: r.userId, time: r.createdAt })),
    }
  }
  if (key === 'places' && resource === 'notes') {
    const where = {
      appId,
      kind: 'geo_note',
      OR: grid.q ? [{ id: term }, { body: term }, { authorId: term }] : undefined,
    }
    const rows = await db.content.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...grid.range(await db.content.count({ where })),
      select: { id: true, body: true, authorId: true, createdAt: true },
    })
    return {
      title,
      rows: rows.map((r) => ({ id: r.id, name: r.body, target: r.authorId, time: r.createdAt })),
    }
  }
  if (key === 'places' && resource === 'lists') {
    const where = {
      appId,
      visibility: 'public',
      OR: grid.q ? [{ id: term }, { title: term }, { ownerId: term }] : undefined,
    }
    const rows = await db.placeList.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...grid.range(await db.placeList.count({ where })),
      select: { id: true, title: true, ownerId: true, createdAt: true },
    })
    return {
      title,
      rows: rows.map((r) => ({ id: r.id, name: r.title, target: r.ownerId, time: r.createdAt })),
    }
  }
  if (key === 'wallet' && resource === 'products') {
    const where = { appId, OR: grid.q ? [{ id: term }, { name: term }, { productId: term }] : undefined }
    const rows = await db.storeProduct.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...grid.range(await db.storeProduct.count({ where })),
      select: { id: true, name: true, productId: true, createdAt: true, updatedAt: true, active: true, price: true, priceCurrency: true, grantAmount: true, deletedAt: true },
    })
    return {
      title,
      rows: rows.map((r) => ({ ...r, target: r.productId, time: r.createdAt })),
    }
  }
  if (key === 'wallet' && resource === 'purchases') {
    const where = {
      appId,
      OR: grid.q ? [{ id: term }, { transactionId: term }, { productId: term }, { userId: term }] : undefined,
    }
    const rows = await db.purchaseTransaction.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...grid.range(await db.purchaseTransaction.count({ where })),
      select: { id: true, transactionId: true, userId: true, createdAt: true },
    })
    return {
      title,
      rows: rows.map((r) => ({ id: r.id, name: r.transactionId, target: r.userId, time: r.createdAt })),
    }
  }
  if (key === 'shop' && resource === 'inventory') {
    const where = { appId, OR: grid.q ? [{ id: term }, { name: term }, { userId: term }] : undefined }
    const rows = await db.inventoryItem.findMany({
      where,
      orderBy: [{ acquiredAt: 'desc' }, { id: 'desc' }],
      ...grid.range(await db.inventoryItem.count({ where })),
      select: { id: true, name: true, userId: true, acquiredAt: true },
    })
    return {
      title,
      rows: rows.map((r) => ({ id: r.id, name: r.name, target: r.userId, time: r.acquiredAt })),
    }
  }
  if (key === 'shop' && resource === 'orders') {
    const where = { appId, OR: grid.q ? [{ id: term }, { productName: term }, { userId: term }] : undefined }
    const rows = await db.shopOrder.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...grid.range(await db.shopOrder.count({ where })),
      select: { id: true, productName: true, userId: true, createdAt: true },
    })
    return {
      title,
      rows: rows.map((r) => ({ id: r.id, name: r.productName, target: r.userId, time: r.createdAt })),
    }
  }
  throw new FormError(404, '明细类型无效')
}

export async function addRelated(tx: Tx, appId: string, key: string, body: Body) {
  const resource = textField(body.resource, 32)
  checkResource(key, resource)
  if (key === 'shop' && resource === 'inventory') {
    const userId = textField(body.userId, 36)
    await lockActiveUsers(tx, appId, [userId])
    const product = await tx.catalogProduct.findFirstOrThrow({
      where: { appId, id: textField(body.productId, 36), deletedAt: null, active: true },
    })
    const acquiredAt = new Date()
    const expiresAt = product.durationSeconds
      ? new Date(acquiredAt.getTime() + product.durationSeconds * 1000)
      : null
    return tx.inventoryItem.create({
      data: {
        appId,
        userId,
        productId: product.id,
        type: product.type,
        name: product.name,
        imageUrl: product.imageUrl,
        acquiredAt,
        expiresAt,
        attributes: { source: 'admin' },
      },
    })
  }
  const parentId = textField(body.parentId, 36)
  const userId = textField(body.userId, 36)
  if (key === 'profile' && ['following', 'followers', 'blocked'].includes(resource)) {
    if (parentId === userId) throw new FormError(422, '不能选择自己')
    await lockActiveUsers(tx, appId, [parentId, userId])
    if (resource === 'blocked') {
      const ids = [parentId, userId]
      await tx.connectionRequest.updateMany({
        where: { appId, status: 'pending', senderId: { in: ids }, recipientId: { in: ids } },
        data: { status: 'cancelled', pendingKey: null },
      })
      await tx.userFollow.deleteMany({ where: { appId, followerId: { in: ids }, followingId: { in: ids } } })
      await endPeerCalls(tx, appId, parentId, userId)
      const rooms = await tx.room.findMany({
        where: { appId, hostId: { in: ids }, status: 'active' },
        select: { id: true, hostId: true },
      })
      await tx.roomMember.updateMany({
        where: { appId, leftAt: null, OR: crossRoomMembershipFilters(parentId, userId, rooms) },
        data: { leftAt: new Date(), activeUserKey: null, presenceUntil: null, seatNumber: null, requestedSeatNumber: null, handRaisedAt: null },
      })
      return tx.userBlock.create({ data: { appId, blockerId: parentId, blockedId: userId } })
    }
    await ensureNotBlocked(tx, appId, parentId, userId)
    const [followerId, followingId] = resource === 'following' ? [parentId, userId] : [userId, parentId]
    const added = await tx.userFollow.create({ data: { appId, followerId, followingId } })
    if (await friends(tx, appId, parentId, userId)) await finishRequests(tx, appId, parentId, userId)
    return added
  }
  if (key !== 'direct') await lockActiveUsers(tx, appId, [userId])
  if (key === 'activities') {
    const activity = await tx.discoverItem.findFirstOrThrow({
      where: { appId, id: parentId, kind: { in: ['event', 'activity'] }, deletedAt: null },
    })
    if (activity.ownerId) await ensureNotBlocked(tx, appId, userId, activity.ownerId)
    const data = { appId, userId, discoverItemId: parentId }
    return tx.discoverParticipant.upsert({
      where: { appId_discoverItemId_userId: data },
      create: data,
      update: { status: 'joined' },
    })
  }
  if (key === 'rooms') {
    const room = await tx.room.findFirstOrThrow({
      where: { appId, id: parentId, deletedAt: null, status: 'active' },
    })
    if (room.hostId === userId && resource !== 'messages') throw new FormError(422, '房主已在房间中')
    if (room.hostId !== userId) await ensureNotBlocked(tx, appId, userId, room.hostId)
    const data = { appId, userId, roomId: parentId }
    // 只恢复已取消或已退出的记录，避免重复提交刷新原有时间。
    if (resource === 'reservations') {
      const existing = await tx.roomReservation.findUnique({
        where: { appId_roomId_userId: data },
        select: { id: true },
      })
      if (!existing) return tx.roomReservation.create({ data })
      const restored = await tx.roomReservation.updateMany({
        where: { id: existing.id, ...data, status: 'cancelled' },
        data: { status: 'reserved', reservedAt: new Date(), cancelledAt: null },
      })
      if (!restored.count) throw new FormError(409, '该用户已预约当前房间')
      return existing
    }
    if (resource === 'members') {
      const existing = await tx.roomMember.findUnique({
        where: { appId_roomId_userId: data },
        select: { id: true },
      })
      if (!existing) return tx.roomMember.create({ data: { ...data, activeUserKey: userId, presenceUntil: room.micLimit ? presenceUntil(false) : null } })
      const restored = await tx.roomMember.updateMany({
        where: { id: existing.id, ...data, leftAt: { not: null } },
        data: { activeUserKey: userId, leftAt: null, presenceUntil: room.micLimit ? presenceUntil(false) : null, joinedAt: new Date(), role: 'listener', muted: !!room.micLimit, seatNumber: null, requestedSeatNumber: null, handRaisedAt: null },
      })
      if (!restored.count) throw new FormError(409, '该用户已在当前房间')
      return existing
    }
    const members = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM room_members WHERE app_id=${appId} AND room_id=${parentId} AND user_id=${userId} AND left_at IS NULL FOR UPDATE`
    if (!members.length) throw new FormError(422, '发言用户不在房间内')
    return tx.roomMessage.create({
      data: { appId, roomId: parentId, senderId: userId, body: textField(body.text, 2000), attributes: {} },
    })
  }
  if (key === 'groups') {
    const groupId = parentId
    // 与客户端共用群序号，删除消息不回退序号。
    await tx.$queryRaw`SELECT id FROM chat_groups WHERE app_id=${appId} AND id=${groupId} FOR UPDATE`
    if (resource === 'members') {
      const { where, ids, lastSeq } = await groupCandidates(tx, appId, groupId)
      if (ids.includes(userId)) throw new FormError(409, '该用户已在群内')
      if (ids.length >= 100) throw new FormError(409, '群成员已满')
      if (!(await tx.user.count({ where: { ...where, id: userId } })))
        throw new FormError(403, '与群成员存在拉黑关系，无法加入')
      const member = await tx.chatGroupMember.create({
        data: { groupId, userId, joinedSeq: lastSeq, readSeq: lastSeq },
      })
      await tx.chatGroup.update({ where: { id: groupId }, data: { updatedAt: new Date() } })
      return { id: String(member.id) }
    }
    const text = textField(body.text, 2000)
    const group = await tx.chatGroup.findFirstOrThrow({
      where: { appId, id: groupId, status: 'active', members: { some: { userId } } },
    })
    const seq = group.lastSeq + 1
    await tx.chatGroup.update({ where: { id: groupId }, data: { lastSeq: seq } })
    return tx.chatGroupMessage.create({
      data: {
        groupId,
        senderId: userId,
        text,
        kind: 'text',
        seq,
        externalId: randomUUID(),
        digest: digest(text),
      },
    })
  }
  if (key === 'direct') {
    await tx.conversation.findFirstOrThrow({ where: { appId, id: parentId, deletedAt: null } })
    const conversationId = parentId
    await tx.conversationMember.findFirstOrThrow({ where: { appId, userId, conversationId } })
    const others = await tx.conversationMember.findMany({
      where: { appId, conversationId, userId: { not: userId } },
    })
    if (others.length !== 1) throw new FormError(422, '私信会话需要两位成员')
    await lockActiveUsers(tx, appId, [userId, others[0].userId])
    await requireFriends(tx, appId, userId, others[0].userId)
    const message = await tx.directMessage.create({
      data: { appId, conversationId, senderId: userId, body: textField(body.text, 2000), attributes: {} },
    })
    await tx.conversation.update({
      where: { appId, id: conversationId, deletedAt: null },
      data: { lastMessageAt: message.sentAt },
    })
    return message
  }
  throw new FormError(422, '此明细不支持手工新增')
}
