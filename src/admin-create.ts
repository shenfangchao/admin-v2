import { readOptions } from './module-options.js'
import { presenceUntil } from './business/services/room-live.js'
import { roomMicLimit } from './business/services/room-mic.js'
import { attachments } from './admin-media.js'
import { randomUUID } from 'node:crypto'
import { type Tx, type Body, textField } from './accounts.js'
import { FormError } from './catalog.js'
import { kinds } from './business/management.js'
import {
  requireFriends,
  friends,
  lockActiveUsers,
  ensureNotBlocked,
} from './business/services/social-common.js'
import { validateAttributes } from './business/services/schema-validator.js'

function date(input: unknown) {
  const value = textField(input, 16, true)
  if (!value) return null
  const result = new Date(value + ':00+08:00')
  if (!Number.isFinite(result.getTime())) throw new FormError(422, '时间无效')
  return result
}

async function addComment(tx: Tx, appId: string, key: string, authorId: string, body: Body) {
  const id = textField(body.targetId, 36)
  const parentId = textField(body.parentId, 36, true) || null
  const isContent = key === 'content' || (key === 'places' && body.note === 'yes')
  const target = isContent ? { contentId: id, discoverItemId: null } : { contentId: null, discoverItemId: id }
  if (isContent) {
    await tx.content.update({
      where: { id, appId, deletedAt: null, kind: key === 'content' ? { not: 'geo_note' } : 'geo_note' },
      data: { commentCount: { increment: 1 } },
    })
  } else {
    if (!Object.hasOwn(kinds, key)) throw new FormError(422, '不支持评论')
    await tx.discoverItem.update({
      where: { appId, id, deletedAt: null, kind: kinds[key] },
      data: { commentCount: { increment: 1 } },
    })
  }
  if (parentId)
    await tx.comment.findFirstOrThrow({ where: { appId, ...target, id: parentId, deletedAt: null } })
  return tx.comment.create({
    data: { appId, ...target, authorId, parentId, body: textField(body.text, 2000), attributes: {} },
  })
}

export async function addRecord(
  tx: Tx,
  appId: string,
  key: string,
  action: string,
  body: Body,
  mediaRule: string,
) {
  const userId = textField(body.userId, 36)
  const other = textField(body.otherId, 36, true)
  if (other === userId) throw new FormError(422, '请指定不同用户')
  await lockActiveUsers(tx, appId, other ? [userId, other] : [userId])
  if (action === 'addComment') return addComment(tx, appId, key, userId, body)
  if (key === 'direct' || key === 'social') {
    if (!other) throw new FormError(422, '请选择接收方')
    await ensureNotBlocked(tx, appId, userId, other)
    const ids = [userId, other].sort()
    if (key === 'social' && (await friends(tx, appId, userId, other)))
      throw new FormError(409, '双方已经是好友')
    if (key === 'social')
      return tx.connectionRequest.create({
        data: {
          appId,
          senderId: userId,
          recipientId: other,
          pendingKey: ids.join(':'),
          message: textField(body.text, 500, true),
        },
      })
    await requireFriends(tx, appId, userId, other)
    const record = await tx.conversation.create({
      data: { appId, type: 'direct', externalId: 'direct:' + ids.join(':'), attributes: {} },
    })
    await tx.conversationMember.createMany({
      data: ids.map((userId) => ({ appId, userId, conversationId: record.id })),
    })
    return record
  }
  if (key === 'bottles')
    return tx.driftBottle.create({
      data: { appId, userId, requestId: randomUUID(), body: textField(body.text, 1000) },
    })
  if (key === 'moderation')
    return tx.ticket.create({
      data: {
        appId,
        reporterId: userId,
        kind: body.kind === 'report' ? 'report' : 'feedback',
        reason: textField(body.title, 100),
        detail: textField(body.text, 4000),
        targetId: textField(body.targetId, 36, true) || null,
      },
    })
  const title = textField(body.title, 100)
  const gallery = ['content', 'activities', 'feeds'].includes(key)
  const files = await attachments(
    tx,
    appId,
    body,
    ['groups', 'rooms'].includes(key) ? null : userId,
    mediaRule,
    gallery,
    key === 'content',
  )
  if (key === 'groups')
    return tx.chatGroup.create({
      data: {
        appId,
        name: title,
        color: '#2878EB',
        avatarId: files[0]?.id,
        members: { create: { userId, joinedSeq: 0, readSeq: 0 } },
      },
    })
  if (key === 'rooms') {
    const micLimit = await roomMicLimit(tx, appId)
    const room = await tx.room.create({
      data: {
        appId,
        hostId: userId,
        activeHostKey: userId,
        micLimit,
        coverUrl: files[0]?.publicUrl,
        name: title,
        topic: textField(body.text, 100, true),
        settings: { _roomKind: 'standard' },
        tags: [],
      },
    })
    await tx.roomMember.create({
      data: { appId, userId, roomId: room.id, role: 'host', activeUserKey: userId, seatNumber: micLimit ? 1 : null, presenceUntil: micLimit ? presenceUntil(true) : null, muted: !!micLimit && (await readOptions(tx, appId)).muted },
    })
    return room
  }
  if (key === 'realtime')
    return tx.notification.create({
      data: { appId, userId, type: 'system', title, body: textField(body.text, 2000), data: {} },
    })
  if (key === 'records') {
    const recordType = textField(body.kind, 64)
    if (recordType.startsWith('mine-party-')) throw new FormError(422, '游戏流水由系统维护')
    let payload
    try {
      payload = JSON.parse(textField(body.text, 8000))
    } catch {
      throw new FormError(422, '请填写 JSON 对象')
    }
    if (!payload || Array.isArray(payload) || typeof payload !== 'object')
      throw new FormError(422, '记录内容须为 JSON 对象')
    await validateAttributes(appId, 'record', recordType, 1, payload)
    return tx.userRecord.create({
      data: { appId, userId, title, recordType, payload, visibility: 'private' },
    })
  }
  const text = textField(body.text, 10000, true)
  const mediaId = textField(body.mediaId, 36, true)
  const media = mediaId
    ? await tx.media.findFirstOrThrow({
        where: { appId, id: mediaId, OR: [{ ownerId: userId }, { shared: true }] },
      })
    : null
  if (media && !files.length) files.push(media)
  const tags = textField(body.tags, 500, true)
    .split(/[,，]/)
    .map((t) => t.trim())
    .filter(Boolean)
  const data = {
    appId,
    title,
    tags,
    coverUrl: files.find((file) => file.mime.startsWith('image/'))?.publicUrl,
    attributes: {},
    publishedAt: new Date(),
  }
  if (key === 'content') {
    const kind = body.kind === 'video' ? 'video' : 'post'
    if (kind === 'video' && !files.some((file) => file.mime.startsWith('video/')))
      throw new FormError(422, '请上传 MP4 视频')
    const row = await tx.content.create({ data: { ...data, authorId: userId, kind, body: text } })
    if (files.length)
      await tx.contentMedia.createMany({
        data: files.map((file, sortOrder) => ({ appId, mediaId: file.id, contentId: row.id, sortOrder })),
      })
    return row
  }
  if (key === 'activities' || key === 'feeds') {
    const startAt = date(body.startAt)
    const endAt = date(body.endAt)
    if (startAt && endAt && endAt <= startAt) throw new FormError(422, '结束时间须晚于开始时间')
    const row = await tx.discoverItem.create({
      data: {
        ...data,
        ownerId: userId,
        kind: key === 'activities' ? 'activity' : 'post',
        description: text,
        section: textField(body.section, 64, true) || null,
        startAt,
        endAt,
      },
    })
    if (files.length)
      await tx.discoverMedia.createMany({
        data: files.map((file, sortOrder) => ({
          appId,
          mediaId: file.id,
          discoverItemId: row.id,
          sortOrder,
        })),
      })
    return row
  }
  throw new FormError(422, '不支持新增此类记录')
}
