import { stage } from '../services/realtime-events.js'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify'
import type { Prisma } from '@prisma/client'
import { sha256 } from '../lib/crypto.js'
import { prisma } from '../lib/prisma.js'
import { AppError, badRequest, forbidden, notFound } from '../lib/errors.js'
import { jsonObject, pageMeta, stringArray } from '../lib/http.js'
import { applyFee, groupBusiness } from '../services/business-fees.js'
import { lockActiveUsers, socialPagination, socialTransaction } from '../services/social-common.js'
import { blockedUserIds } from '../services/user-blocks.js'
import { readableLists } from './place-lists.js'
import { placeFilter } from './places.js'

type Tx = Prisma.TransactionClient
type Query = Record<string, string | undefined>
type Params = { id: string }
const person = { id: true, displayName: true, avatarUrl: true }
const file = { appId: true, status: true, deletedAt: true, publicUrl: true }
const info = {
  avatar: { select: file },
  members: { orderBy: { id: 'asc' }, include: { user: { select: person } } },
} satisfies Prisma.ChatGroupInclude
const messageInfo = { sender: { select: person }, media: { select: file } }
type Group = Prisma.ChatGroupGetPayload<{ include: typeof info }>
type Message = Prisma.ChatGroupMessageGetPayload<{ include: typeof messageInfo }>
const ok = (data: unknown) => ({ code: 0, message: 'ok', data, meta: {} })

function pageResult(list: unknown[], page: number, pageSize: number, total: number) {
  const meta = pageMeta(page, pageSize, total)
  return { ...ok({ list, ...meta, hasMore: page < meta.totalPages }), meta }
}

function imageUrl(media: Group['avatar'], appId: string) {
  if (!media || media.appId !== appId || media.deletedAt || media.status !== 'active') return null
  return media.publicUrl
}

function summary(group: Group, blocked: string[] = []) {
  // 入群顺序由自增编号确定，群主退群或注销后由下一位成员接任。
  const members = group.members
    .filter((m) => !blocked.includes(m.userId))
    .map((m) => ({
      userId: m.userId,
      name: m.user.displayName,
      avatar: m.user.avatarUrl,
      joinedAt: m.joinedAt,
    }))
  return {
    groupId: group.id,
    conversationId: group.id,
    type: 'group',
    name: group.name,
    color: group.color,
    avatar: imageUrl(group.avatar, group.appId),
    creatorId: group.members[0]?.userId,
    memberIds: members.map((m) => m.userId),
    members,
    createdAt: group.createdAt,
    updatedAt: group.updatedAt,
  }
}

function invitees(value: unknown, userId: string, minimum: number) {
  const ids = [...new Set(stringArray(value).map((id) => id.trim().toLowerCase()))].sort()
  if (ids.length < minimum || ids.some((id) => !id || id === userId))
    badRequest('请至少选择 ' + minimum + ' 名不同的好友')
  return ids
}

async function checkFriends(tx: Tx, appId: string, userId: string, ids: string[], current: string[]) {
  const count = await tx.userFollow.count({
    where: {
      appId,
      OR: [
        { followerId: userId, followingId: { in: ids } },
        { followingId: userId, followerId: { in: ids } },
      ],
    },
  })
  if (count !== ids.length * 2) forbidden('仅可邀请互为好友的用户')
  const all = [...current, ...ids]
  const block = await tx.userBlock.findFirst({
    where: {
      appId,
      OR: [
        { blockerId: { in: ids }, blockedId: { in: all } },
        { blockedId: { in: ids }, blockerId: { in: all } },
      ],
    },
  })
  if (block) forbidden('存在拉黑关系，无法邀请')
}

async function imageId(tx: Tx, appId: string, ownerId: string, value: unknown, category: string) {
  if (typeof value !== 'string' || !value.trim()) badRequest('缺少图片编号')
  const media = await tx.media.findFirst({
    where: {
      id: value,
      appId,
      ownerId,
      category,
      mime: { startsWith: 'image/' },
      status: 'active',
      deletedAt: null,
    },
    select: { id: true },
  })
  if (!media) badRequest('请使用本人上传的有效图片')
  return media.id
}

async function settings(tx: Tx, appId: string, userId: string, body: Record<string, unknown>, old?: Group) {
  const name = body.name === undefined ? old?.name : body.name
  const color = body.color === undefined ? (old?.color ?? '#ac95e8') : body.color
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 60) badRequest('群名称应为 1 到 60 字')
  if (typeof color !== 'string' || !/^#[a-f0-9]{6}$/i.test(color)) badRequest('群颜色格式无效')
  let avatarId = old?.avatarId ?? null
  if (body.avatarId === null) avatarId = null
  else if (body.avatarId !== undefined) avatarId = await imageId(tx, appId, userId, body.avatarId, 'avatar')
  return { name: name.trim(), color, avatarId }
}

async function membership(tx: Tx, appId: string, id: string, userId: string, write = false) {
  if (write) {
    await tx.$queryRaw`SELECT id FROM chat_groups WHERE app_id = ${appId} AND id = ${id} FOR UPDATE`
  }
  const group = await tx.chatGroup.findFirst({
    where: { appId, id, status: 'active', members: { some: { userId } } },
    include: info,
  })
  const member = group?.members.find((m) => m.userId === userId)
  if (!group || !member) notFound('群组不可用')
  return { group, member }
}

async function presentMessages(tx: Tx, appId: string, viewer: string, scope: string, blocked: string[], rows: Message[]) {
  // 卡片仅保存引用，读取时重新检查地点和清单当前的可见范围。
  const targets = (kind: string) =>
    rows.flatMap((row) => (row.kind === kind && row.targetId ? [row.targetId] : []))
  const placeIds = targets('place')
  const listIds = targets('list')
  const places = placeIds.length
    ? await tx.discoverItem.findMany({
        where: { ...placeFilter(appId, {}), id: { in: placeIds } },
        select: { id: true, title: true },
      })
    : []
  const lists = listIds.length
    ? await tx.placeList.findMany({
        where: { ...readableLists(appId, viewer, blocked, scope), visibility: 'public', id: { in: listIds } },
        select: { id: true, title: true },
      })
    : []
  return rows.map((row) => {
    const place = row.kind === 'place' && places.find((item) => item.id === row.targetId)
    const list = row.kind === 'list' && lists.find((item) => item.id === row.targetId)
    const image = imageUrl(row.media, appId)
    return {
      messageId: row.id,
      conversationId: row.groupId,
      seq: row.seq,
      senderId: row.senderId,
      senderName: row.sender.displayName,
      type: row.kind,
      text: row.text ?? '',
      createdAt: row.createdAt,
      ...(image && { image }),
      ...(place && { placeId: place.id, title: place.title }),
      ...(list && { listId: list.id, title: list.title }),
      unavailable: row.kind !== 'text' && !image && !place && !list,
    }
  })
}

export default async function groups(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)

  app.post<{ Params: Params }>('/groups/:id/join', async (request) => {
    if (request.tenant.rules.groups !== 'open') forbidden('仅允许受邀用户加入')
    const appId = request.tenant.id,
      userId = request.currentUser!.id,
      groupId = request.params.id
    await socialTransaction(async (tx) => {
      await lockActiveUsers(tx, appId, [userId])
      await tx.$queryRaw`SELECT id FROM chat_groups WHERE id=${groupId} AND app_id=${appId} FOR UPDATE`
      const group = await tx.chatGroup.findFirstOrThrow({
        where: { appId, id: groupId, status: 'active' },
        include: { members: true },
      })
      const blocked = await blockedUserIds(appId, userId)
      if (group.members.some((member) => blocked.includes(member.userId))) forbidden('存在拉黑关系')
      if (group.members.some((member) => member.userId === userId)) return
      if (group.members.length >= 100) badRequest('群成员已满')
      await tx.chatGroupMember.create({
        data: { groupId, userId, joinedSeq: group.lastSeq, readSeq: group.lastSeq },
      })
    })
    return { data: { groupId }, meta: {} }
  })

  app.post('/groups', async (request, reply) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const body = jsonObject(request.body)
    const ids = invitees(body.memberIds, userId, request.tenant.rules.groups === 'open' ? 0 : 2)
    if (body.requestId == null && body.id == null) badRequest('请提供建群请求编号')
    const result = await socialTransaction(async (tx) => {
      await lockActiveUsers(tx, appId, [userId, ...ids])
      const fields = await settings(tx, appId, userId, body)
      await checkFriends(tx, appId, userId, ids, [userId])
      const fee = await applyFee(tx, {
        appId,
        userId,
        businessType: groupBusiness,
        requestId: body.requestId ?? body.id,
        expectedPrice: body.expectedPrice,
        digest: sha256(JSON.stringify({ ...fields, ids })),
        resultId: randomUUID(),
      })
      if (fee.error) return { error: fee.error }
      if (fee.replay) {
        const row = await tx.chatGroup.findFirst({
          where: { appId, id: fee.resultId, status: 'active', members: { some: { userId } } },
          include: info,
        })
        if (!row) throw new AppError(409, 'REQUEST_ALREADY_PROCESSED', '建群请求已完成，群组已不可用')
        return { row, fee }
      }
      await tx.chatGroup.create({
        data: {
          id: fee.resultId,
          appId,
          ...fields,
          members: { create: { userId, joinedSeq: 0, readSeq: 0 } },
        },
      })
      await tx.chatGroupMember.createMany({
        data: ids.map((id) => ({ groupId: fee.resultId, userId: id, joinedSeq: 0, readSeq: 0 })),
      })
      const row = await tx.chatGroup.findUniqueOrThrow({ where: { id: fee.resultId }, include: info })
      stage(tx, { appId, channel: 'groups', type: 'group.created', actor: userId, data: { groupId: row.id } })
      return { row, fee }
    })
    if (result.error) throw result.error
    const blocked = await blockedUserIds(appId, userId)
    return reply.code(result.fee.replay ? 200 : 201).send(
      ok({
        ...summary(result.row, blocked),
        charged: result.fee.charged ?? 0,
        idempotent: result.fee.replay,
      }),
    )
  })

  app.get<{ Params: Params }>('/groups/:id', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const { group } = await membership(prisma, appId, request.params.id, userId)
    return ok(summary(group, await blockedUserIds(appId, userId)))
  })

  for (const suffix of ['', '/members', '/leave']) {
    app.post<{ Params: Params }>('/groups/:id' + suffix, async (request) => {
      const appId = request.appContext.id
      const userId = request.currentUser!.id
      const body = jsonObject(request.body)
      const ids = suffix === '/members' ? invitees(body.memberIds, userId, 1) : []
      const result = await socialTransaction(async (tx) => {
        await lockActiveUsers(tx, appId, [userId, ...ids])
        const { group, member } = await membership(tx, appId, request.params.id, userId, true)
        const id = group.id
        if (suffix === '/leave') {
          await tx.chatGroupMember.delete({ where: { id: member.id } })
          if (group.members.length === 1) await tx.chatGroup.delete({ where: { id } })
          else await tx.chatGroup.update({ where: { id }, data: { updatedAt: new Date() } })
          stage(tx, {
            appId,
            channel: 'groups',
            type: 'group.member.left',
            actor: userId,
            data: { groupId: id },
          })
          return null
        }
        if (suffix === '/members') {
          const current = group.members.map((m) => m.userId)
          const added = ids.filter((id) => !current.includes(id))
          if (added.length) {
            await checkFriends(tx, appId, userId, added, current)
            stage(tx, {
              appId,
              channel: 'groups',
              type: 'group.member.joined',
              actor: userId,
              data: { groupId: id },
            })
            await tx.chatGroupMember.createMany({
              data: added.map((target) => ({
                groupId: id,
                userId: target,
                joinedSeq: group.lastSeq,
                readSeq: group.lastSeq,
              })),
            })
          }
          return tx.chatGroup.update({ where: { id }, data: { updatedAt: new Date() }, include: info })
        }
        if (group.members[0]?.userId !== userId) forbidden('仅群主可以修改群资料')
        const data = await settings(tx, appId, userId, body, group)
        stage(tx, { appId, channel: 'groups', type: 'group.updated', actor: userId, data: { groupId: id } })
        return tx.chatGroup.update({ where: { id }, data, include: info })
      })
      return ok(result ? summary(result, await blockedUserIds(appId, userId)) : { left: true })
    })
  }

  app.get<{ Querystring: Query }>('/groups', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const blocked = await blockedUserIds(appId, userId)
    const { page, pageSize, skip } = socialPagination(request.query)
    const where = { appId, status: 'active', members: { some: { userId } } }
    return prisma.$transaction(async (tx) => {
      const total = await tx.chatGroup.count({ where })
      const rows = await tx.chatGroup.findMany({
        where,
        skip,
        take: pageSize,
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        include: info,
      })
      if (!rows.length) return pageResult([], page, pageSize, total)
      // 按各自入群和已读序号批量统计，避免逐群查询消息。
      const cursors = rows.map((row) => row.members.find((m) => m.userId === userId)!)
      const sender = { appId, status: 'active', deletedAt: null }
      const unread = await tx.chatGroupMessage.groupBy({
        by: ['groupId'],
        _count: true,
        where: {
          sender,
          senderId: { notIn: [...blocked, userId] },
          OR: cursors.map((m) => ({ groupId: m.groupId, seq: { gt: m.readSeq } })),
        },
      })
      const latest = await tx.chatGroupMessage.groupBy({
        by: ['groupId'],
        _max: { seq: true },
        where: {
          sender,
          senderId: { notIn: blocked },
          OR: cursors.map((m) => ({ groupId: m.groupId, seq: { gt: m.joinedSeq } })),
        },
      })
      const messages = latest.length
        ? await tx.chatGroupMessage.findMany({
            where: { OR: latest.map((item) => ({ groupId: item.groupId, seq: item._max.seq! })) },
            include: messageInfo,
          })
        : []
      const previews = await presentMessages(tx, appId, userId, request.tenant.rules.places, blocked, messages)
      return pageResult(
        rows.map((row) => ({
          ...summary(row, blocked),
          unread: unread.find((item) => item.groupId === row.id)?._count ?? 0,
          lastMessage: previews.find((item) => item.conversationId === row.id) ?? null,
        })),
        page,
        pageSize,
        total,
      )
    })
  })

  app.get<{ Params: Params; Querystring: Query }>('/groups/:id/messages', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const blocked = await blockedUserIds(appId, userId)
    const { page, pageSize, skip } = socialPagination(request.query)
    const raw = request.query.afterSeq
    const after = raw === undefined ? undefined : Number(raw)
    if (
      raw !== undefined &&
      (typeof raw !== 'string' ||
        !/^\d+$/.test(raw) ||
        !Number.isSafeInteger(after) ||
        Number(raw) > 2147483647 ||
        request.query.beforeSeq !== undefined)
    ) {
      badRequest('请提供有效的 afterSeq，不能与 beforeSeq 同时使用')
    }
    const before = Number(request.query.beforeSeq)
    if (request.query.beforeSeq !== undefined && (!Number.isSafeInteger(before) || before < 1))
      badRequest('无效消息序号')
    return prisma.$transaction(async (tx) => {
      const { group, member } = await membership(tx, appId, request.params.id, userId)
      const where = {
        groupId: group.id,
        seq: { gt: Math.max(member.joinedSeq, after ?? 0), lt: before || undefined },
        senderId: { notIn: blocked },
        sender: { appId, status: 'active', deletedAt: null },
      }
      const total = await tx.chatGroupMessage.count({ where })
      const rows = await tx.chatGroupMessage.findMany({
        where,
        orderBy: { seq: after === undefined ? 'desc' : 'asc' },
        skip,
        take: pageSize,
        include: messageInfo,
      })
      if (after === undefined) rows.reverse()
      return pageResult(await presentMessages(tx, appId, userId, request.tenant.rules.places, blocked, rows), page, pageSize, total)
    })
  })

  app.post<{ Params: Params }>('/groups/:id/read', async (request) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const { seq } = jsonObject(request.body)
    return socialTransaction(async (tx) => {
      const { group, member } = await membership(tx, appId, request.params.id, userId, true)
      const end = seq === undefined ? group.lastSeq : seq
      if (typeof end !== 'number' || !Number.isInteger(end) || end < 0 || end > group.lastSeq)
        badRequest('无效消息序号')
      const readSeq = Math.max(end, member.readSeq)
      await tx.chatGroupMember.update({ where: { id: member.id }, data: { readSeq } })
      if (readSeq > member.readSeq)
        stage(tx, {
          appId,
          actor: userId,
          channel: 'groups',
          type: 'group.read',
          data: { groupId: group.id, readSeq },
        })
      return ok({ readSeq })
    })
  })

  app.post<{ Params: Params }>('/groups/:id/messages', async (request, reply) => {
    const appId = request.appContext.id
    const userId = request.currentUser!.id
    const body = jsonObject(request.body)
    const externalId = body.externalId ?? body.messageId
    if (typeof externalId !== 'string' || !externalId.trim() || externalId.length > 128)
      badRequest('请提供消息防重编号')
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    const parts = [text, body.mediaId, body.placeId, body.listId].filter(Boolean)
    if (parts.length !== 1 || text.length > 5000 || typeof parts[0] !== 'string')
      badRequest('请发送一项有效消息内容')
    const content = parts[0]
    let kind = 'text'
    if (body.mediaId) kind = 'image'
    if (body.placeId) kind = 'place'
    if (body.listId) kind = 'list'
    const digest = sha256(JSON.stringify([kind, parts[0]]))
    const blocked = await blockedUserIds(appId, userId)
    const result = await socialTransaction(async (tx) => {
      await lockActiveUsers(tx, appId, [userId])
      const { group, member } = await membership(tx, appId, request.params.id, userId, true)
      const keys = { groupId: group.id, senderId: userId, externalId: externalId.trim() }
      const old = await tx.chatGroupMessage.findUnique({
        where: { groupId_senderId_externalId: keys },
        include: messageInfo,
      })
      if (old) {
        if (old.digest !== digest || old.seq <= member.joinedSeq)
          throw new AppError(409, 'REQUEST_REUSED', '消息编号已使用')
        return { row: old, created: false }
      }
      let mediaId: string | undefined
      let targetId: string | undefined
      if (kind === 'image') mediaId = await imageId(tx, appId, userId, body.mediaId, 'message')
      if (kind === 'place') {
        const place = await tx.discoverItem.findFirst({ where: { ...placeFilter(appId, {}), id: content } })
        if (!place) notFound('地点不可用')
        targetId = place.id
      }
      if (kind === 'list') {
        const list = await tx.placeList.findFirst({
          where: { ...readableLists(appId, userId, blocked, request.tenant.rules.places), visibility: 'public', id: content },
        })
        if (!list) notFound('仅可分享公开清单')
        targetId = list.id
      }
      const seq = group.lastSeq + 1
      await tx.chatGroup.update({ where: { id: group.id }, data: { lastSeq: seq } })
      const row = await tx.chatGroupMessage.create({
        data: { ...keys, digest, kind, text: text || null, targetId, mediaId, seq },
        include: messageInfo,
      })
      stage(tx, {
        appId,
        actor: userId,
        channel: 'groups',
        type: 'group.message.created',
        data: { groupId: group.id, messageId: row.id, seq },
      })
      return { row, created: true }
    })
    const [message] = await presentMessages(prisma, appId, userId, request.tenant.rules.places, blocked, [result.row])
    return reply.code(result.created ? 201 : 200).send(ok(message))
  })
}
