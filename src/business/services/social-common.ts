import { flush, persistPending } from './realtime-events.js'
import { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { pagination } from '../lib/http.js'
import { badRequest, forbidden, notFound } from '../lib/errors.js'

export async function socialTransaction<T>(work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      // 读已提交避免等待行锁后仍用旧快照判断防重记录。
      let committed: Prisma.TransactionClient | undefined
      const result = await prisma.$transaction(
        async (tx) => {
          committed = tx
          const value = await work(tx)
          await persistPending(tx)
          return value
        },
        {
          maxWait: 5000,
          timeout: 15000,
          isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
        },
      )
      if (committed) flush(committed)
      return result
    } catch (error) {
      const failure = error as { code?: string; meta?: { code?: string } }
      const retry =
        failure.code === 'P2034' ||
        (failure.code === 'P2010' && ['1213', '1205'].includes(failure.meta?.code ?? ''))
      if (!retry || attempt >= 2) throw error
    }
  }
}

// 固定顺序锁定双方，串行化拉黑、请求及扣费，避免跨 App 或并发状态穿透。
export async function lockActiveUsers(tx: Prisma.TransactionClient, appId: string, ids: string[]) {
  for (const id of [...new Set(ids)].sort()) {
    const rows = await tx.$queryRaw<
      Array<{ id: string }>
    >`SELECT id FROM User WHERE appId = ${appId} AND id = ${id} AND status = 'active' AND deleted_at IS NULL FOR UPDATE`
    if (!rows.length) notFound('用户不存在')
  }
}
export async function ensureNotBlocked(
  tx: Prisma.TransactionClient,
  appId: string,
  first: string,
  second: string,
) {
  const blocked = await tx.userBlock.findFirst({
    where: {
      appId,
      OR: [
        { blockerId: first, blockedId: second },
        { blockerId: second, blockedId: first },
      ],
    },
  })
  if (blocked) forbidden('存在拉黑关系，无法执行此操作')
}

export function socialPagination(query: Record<string, unknown>) {
  for (const key of ['page', 'pageSize']) {
    if (query[key] === undefined) continue
    const value = Number(query[key])
    if (!Number.isSafeInteger(value) || value < 1) badRequest('分页参数须为正整数')
  }
  const result = pagination(query)
  if (result.skip > 2147483647) badRequest('分页偏移超出范围')
  return result
}

// 好友只由双向关注决定，申请记录仅表示处理历史。
// 先限制可见用户再分页，搜索结果和总数使用同一范围。
export function profileFilter(appId: string, viewerId: string, scope: string): Prisma.UserWhereInput {
  if (scope === 'all') return {}
  if (scope === 'friends') return { OR: [{ id: viewerId }, friendFilter(appId, viewerId)] }
  return { id: viewerId }
}

export function friendFilter(appId: string, userId: string): Prisma.UserWhereInput {
  return {
    appId,
    status: 'active',
    deletedAt: null,
    id: { not: userId },
    userFollowByFollowerId: { some: { appId, followingId: userId } },
    userFollowByFollowingId: { some: { appId, followerId: userId } },
    userBlockByBlockerId: { none: { appId, blockedId: userId } },
    userBlockByBlockedId: { none: { appId, blockerId: userId } },
  }
}

export async function friends(tx: Prisma.TransactionClient, appId: string, a: string, b: string) {
  if (!a || !b || a === b) return false
  const active = { appId, status: 'active', deletedAt: null }
  const count = await tx.userFollow.count({
    where: {
      appId,
      OR: [
        { followerId: a, followingId: b },
        { followerId: b, followingId: a },
      ],
      followerIdRelation: { ...active, userBlockByBlockerId: { none: { appId, blockedId: { in: [a, b] } } } },
      followingIdRelation: active,
    },
  })
  return count === 2
}

export async function requireFriends(tx: Prisma.TransactionClient, appId: string, a: string, b: string) {
  if (!(await friends(tx, appId, a, b))) forbidden('仅限互相关注的好友')
}

export async function finishRequests(tx: Prisma.TransactionClient, appId: string, a: string, b: string) {
  await tx.connectionRequest.updateMany({
    where: { appId, status: 'pending', senderId: { in: [a, b] }, recipientId: { in: [a, b] } },
    data: { status: 'accepted', pendingKey: null },
  })
}

export async function endPeerCalls(tx: Prisma.TransactionClient, appId: string, a: string, b: string) {
  await tx.videoCall.updateMany({
    where: {
      appId,
      endedAt: null,
      OR: [
        { callerId: a, calleeId: b },
        { callerId: b, calleeId: a },
      ],
    },
    data: { status: 'ended', endedAt: new Date() },
  })
}
