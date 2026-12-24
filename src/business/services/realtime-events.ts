import { persistPush } from './push-events.js'
import type { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { blockedUserIds } from './user-blocks.js'

export const channels = ['direct', 'groups', 'friends', 'places', 'notifications', 'rooms'] as const
export type Channel = (typeof channels)[number]
export function channelFeature(channel: Channel) {
  if (channel === 'friends') return 'social'
  if (channel === 'notifications') return 'profile'
  return channel
}

export type Change = {
  pushId?: string
  appId: string
  channel: Channel
  type: string
  actor?: string
  users?: string[]
  data: Record<string, string | number | boolean>
}

const listeners = new Set<(event: Change) => void>()
const pending = new WeakMap<Prisma.TransactionClient, Change[]>()

export function subscribe(listener: (event: Change) => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function publish(event: Change) {
  for (const listener of listeners) {
    // 实时服务故障不能影响已经提交的业务请求。
    try {
      listener(event)
    } catch {
      /* 客户端重连时从业务表补拉 */
    }
  }
}

export function stage(tx: Prisma.TransactionClient, event: Change) {
  if (!listeners.size) return
  const batch = pending.get(tx) ?? []
  batch.push(event)
  pending.set(tx, batch)
}

export async function persistPending(tx: Prisma.TransactionClient) {
  const batch = pending.get(tx)
  if (batch) await persistPush(tx, batch)
}

// 仅在事务成功提交后取出本次尝试的事件。
export function flush(tx: Prisma.TransactionClient) {
  const events = pending.get(tx)
  pending.delete(tx)
  if (events) for (const event of events) publish(event)
}

export async function audience(event: Change) {
  const { appId, actor, data } = event
  let users = event.users ?? []
  if (event.channel === 'rooms') {
    if (event.type !== 'room.ended') {
      const rows = await prisma.roomMember.findMany({
        where: { appId, roomId: String(data.roomId), leftAt: null },
        select: { userId: true },
      })
      users = rows.map((row) => row.userId)
    }
  } else if (event.channel === 'direct') {
    const rows = await prisma.conversationMember.findMany({
      where: {
        appId,
        conversationId: String(data.conversationId),
        conversationIdRelation: { appId, type: 'direct', deletedAt: null },
      },
      select: { userId: true },
    })
    if (!actor || !rows.some((row) => row.userId === actor)) return new Set<string>()
    users = rows.map((row) => row.userId)
    if (event.type === 'conversation.updated') users = [actor]
  } else if (event.channel === 'groups') {
    const rows = await prisma.chatGroupMember.findMany({
      where: {
        groupId: String(data.groupId),
        group: { appId, status: 'active' },
        joinedSeq: typeof data.seq === 'number' ? { lt: data.seq } : undefined,
      },
      select: { userId: true },
    })
    users = rows.map((row) => row.userId)
    if (event.type === 'group.read') users = users.filter((id) => id === actor)
    if (event.type === 'group.member.left' && actor) users.push(actor)
  } else if (event.type.startsWith('note.')) {
    const note = await prisma.content.findFirst({
      where: {
        appId,
        id: String(data.noteId),
        kind: 'geo_note',
        status: 'published',
        deletedAt: null,
        placeNote: { appId, place: { appId, kind: 'geo_place', status: 'published', deletedAt: null } },
      },
      select: { authorId: true },
    })
    users = note && note.authorId !== actor ? [note.authorId] : []
  } else if (event.type.startsWith('list.')) {
    const list = await prisma.placeList.findFirst({
      where: {
        appId,
        id: String(data.listId),
        status: 'published',
        owner: { appId, status: 'active', deletedAt: null },
      },
      select: { ownerId: true, members: { select: { userId: true, accepted: true } } },
    })
    if (!list) return new Set<string>()
    if (event.type === 'list.invited') {
      users = list.members.filter((m) => !m.accepted && users.includes(m.userId)).map((m) => m.userId)
    } else {
      users = [list.ownerId, ...list.members.filter((m) => m.accepted).map((m) => m.userId)]
    }
    if (actor !== list.ownerId) {
      const excluded = new Set(await blockedUserIds(appId, list.ownerId))
      users = users.filter((id) => !excluded.has(id))
    }
  }
  const result = new Set(users)
  if (actor && result.size) for (const id of await blockedUserIds(appId, actor)) result.delete(id)
  return result
}
