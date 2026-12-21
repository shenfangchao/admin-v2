import { Prisma } from '@prisma/client'
import { type Tx, type Body, textField } from './accounts.js'
import { addRelated } from './admin-related.js'
import { addRecord } from './admin-create.js'
import { FormError, ruleFor } from './catalog.js'
import { Grid, contains, newest } from './grid.js'
import {
  friendFilter,
  endPeerCalls,
  ensureNotBlocked,
  finishRequests,
  lockActiveUsers,
} from './business/services/social-common.js'

const tabs = {
  following: '关注关系',
  followers: '粉丝关系',
  friends: '好友关系',
  requests: '好友申请',
  blocked: '黑名单',
}
const states = { pending: '待处理', accepted: '已同意', declined: '已拒绝', cancelled: '已撤销' }
type Relation = {
  id: string
  a: string
  b: string
  createdAt: Date
  updatedAt?: Date
  reverseId?: string
  status?: string
  message?: string | null
}

export async function relationPanel(db: Tx, appId: string, grid: Grid) {
  grid.resource ||= 'following'
  const { resource, parentId, q } = grid
  if (!Object.hasOwn(tabs, resource)) throw new FormError(404, '关系类型不存在')
  const owner = parentId
    ? await db.user.findFirst({ where: { appId, id: parentId }, select: { displayName: true } })
    : null
  if (parentId && !owner) throw new FormError(404, '用户不存在')
  grid.placeholder = '双方昵称或用户编号'
  const term = contains(q)
  const match = { OR: [{ displayName: term }, { id: term }] }
  let rows: Relation[]
  if (resource === 'requests') {
    const status = grid.filter(states)
    const where = {
      appId,
      status,
      AND: [
        parentId ? { OR: [{ senderId: parentId }, { recipientId: parentId }] } : {},
        q ? { OR: [{ sender: match }, { recipient: match }] } : {},
      ],
    }
    const records = await db.connectionRequest.findMany({
      where,
      orderBy: newest,
      ...grid.range(await db.connectionRequest.count({ where })),
    })
    rows = records.map((r) => ({ ...r, a: r.senderId, b: r.recipientId }))
  } else if (resource === 'blocked') {
    const where = {
      appId,
      blockerId: parentId || undefined,
      OR: q ? [{ blockerIdRelation: match }, { blockedIdRelation: match }] : undefined,
    }
    const records = await db.userBlock.findMany({
      where,
      orderBy: newest,
      ...grid.range(await db.userBlock.count({ where })),
    })
    rows = records.map((r) => ({ ...r, a: r.blockerId, b: r.blockedId }))
  } else {
    const fans = resource === 'followers'
    const mutual = resource === 'friends'
    const status = mutual ? 'mutual' : grid.filter({ single: '单向关注', mutual: '已互关' }, '关注状态')
    const conditions = [Prisma.sql`f.app_id=${appId}`]
    if (parentId)
      conditions.push(fans ? Prisma.sql`f.following_id=${parentId}` : Prisma.sql`f.follower_id=${parentId}`)
    // 全局只展示一次，按用户查看时保留该用户所在方向。
    else if (mutual) conditions.push(Prisma.sql`f.follower_id<f.following_id`)
    if (status === 'mutual') conditions.push(Prisma.sql`r.id IS NOT NULL`)
    if (status === 'single') conditions.push(Prisma.sql`r.id IS NULL`)
    if (q)
      conditions.push(
        Prisma.sql`(LOCATE(${q},u.displayName)>0 OR LOCATE(${q},v.displayName)>0 OR LOCATE(${q},u.id)>0 OR LOCATE(${q},v.id)>0)`,
      )
    const from = Prisma.sql`FROM user_follows f JOIN User u ON u.id=f.follower_id AND u.appId=f.app_id
 JOIN User v ON v.id=f.following_id AND v.appId=f.app_id
 LEFT JOIN user_follows r ON r.app_id=f.app_id AND r.follower_id=f.following_id AND r.following_id=f.follower_id
 WHERE ${Prisma.join(conditions, ' AND ')}`
    const [count] = await db.$queryRaw<{ total: bigint }[]>`SELECT COUNT(*) total ${from}`
    const { skip, take } = grid.range(Number(count.total))
    const date = mutual ? Prisma.sql`GREATEST(f.created_at,r.created_at)` : Prisma.sql`f.created_at`
    rows = await db.$queryRaw<
      Relation[]
    >`SELECT f.id,f.follower_id AS a,f.following_id AS b,r.id AS reverseId,${date} AS createdAt ${from} ORDER BY createdAt DESC,f.id DESC LIMIT ${take} OFFSET ${skip}`
    if (fans) for (const row of rows) [row.a, row.b] = [row.b, row.a]
  }
  const people = await db.user.findMany({
    where: { appId, id: { in: rows.flatMap((r) => [r.a, r.b]) } },
    select: { id: true, displayName: true, avatarId: true },
  })
  return { tabs, owner, rows, states, people: new Map(people.map((u) => [u.id, u])) }
}

export async function candidateFilter(
  db: Tx,
  appId: string,
  id: string,
  resource: string,
): Promise<Prisma.UserWhereInput> {
  if (!(await db.user.count({ where: { appId, id, status: 'active', deletedAt: null } })))
    throw new FormError(404, '用户不存在')
  const where: Prisma.UserWhereInput = {
    id: { not: id },
    userBlockByBlockedId: { none: { appId, blockerId: id } },
  }
  if (resource === 'blocked') return where
  if (resource === 'peers') return friendFilter(appId, id)
  where.userBlockByBlockerId = { none: { appId, blockedId: id } }
  const follows = { appId, followingId: id }
  const followed = { appId, followerId: id }
  const mutual = { userFollowByFollowerId: { some: follows }, userFollowByFollowingId: { some: followed } }
  if (resource === 'following') where.userFollowByFollowingId = { none: followed }
  else if (resource === 'followers') where.userFollowByFollowerId = { none: follows }
  else if (resource === 'friends' || resource === 'requests') {
    where.NOT = mutual
    if (resource === 'requests') {
      where.requestsSent = { none: { appId, recipientId: id, status: 'pending' } }
      where.requestsReceived = { none: { appId, senderId: id, status: 'pending' } }
    }
  } else throw new FormError(422, '未知关系')
  return where
}

async function makeFriends(tx: Tx, appId: string, a: string, b: string) {
  await lockActiveUsers(tx, appId, [a, b])
  await ensureNotBlocked(tx, appId, a, b)
  const added = await tx.userFollow.createMany({
    data: [
      { appId, followerId: a, followingId: b },
      { appId, followerId: b, followingId: a },
    ],
    skipDuplicates: true,
  })
  if (!added.count) throw new FormError(409, '双方已经是好友')
  await finishRequests(tx, appId, a, b)
}

export async function changeRelation(tx: Tx, appId: string, action: string, body: Body) {
  const resource = textField(body.resource, 24, true) || 'requests'
  if (!Object.hasOwn(tabs, resource)) throw new FormError(422, '未知关系')
  const feature = await tx.appFeature.findUnique({ where: { appId_key: { appId, key: 'social' } } })
  const mode = ruleFor('social', feature?.config)
  if (resource === 'requests' && mode === 'follow' && ['relation', 'addRecord', 'accept'].includes(action))
    throw new FormError(403, '关注模式不支持发起或同意好友申请')
  if (action === 'relation' || action === 'addRecord') {
    const a = textField(body.userId, 36),
      b = textField(body.otherId, 36)
    if (a === b) throw new FormError(422, '不能选择自己')
    if (resource === 'requests') await addRecord(tx, appId, 'social', 'addRecord', body, '')
    else if (resource === 'friends') await makeFriends(tx, appId, a, b)
    else await addRelated(tx, appId, 'profile', { resource, parentId: a, userId: b })
    return { action, resource, userId: a, otherId: b }
  }
  const id = textField(body.id, 36)
  const stale = new FormError(409, '关系已变更，请刷新后重试')
  if (resource === 'requests') {
    const row = await tx.connectionRequest.findFirst({ where: { id, appId } })
    if (!row) throw stale
    if (action === 'delete') {
      if (
        body.updatedAt !== row.updatedAt.toISOString() ||
        !(await tx.connectionRequest.deleteMany({ where: { appId, id, updatedAt: row.updatedAt } })).count
      )
        throw stale
    } else {
      if (!['accept', 'reject', 'cancel'].includes(action)) throw new FormError(422, '未知操作')
      await lockActiveUsers(tx, appId, [row.senderId, row.recipientId])
      const status = action === 'accept' ? 'accepted' : action === 'reject' ? 'declined' : 'cancelled'
      if (
        !(
          await tx.connectionRequest.updateMany({
            where: { appId, id, status: 'pending' },
            data: { status, pendingKey: null },
          })
        ).count
      )
        throw stale
      if (action === 'accept') await makeFriends(tx, appId, row.senderId, row.recipientId)
    }
  } else if (action !== 'delete') throw new FormError(422, '未知操作')
  else if (resource === 'blocked') {
    if (!(await tx.userBlock.deleteMany({ where: { appId, id } })).count) throw stale
  } else {
    const row = await tx.userFollow.findFirst({ where: { appId, id } })
    if (!row) throw stale
    const { followerId: a, followingId: b } = row
    await tx.$queryRaw`SELECT id FROM User WHERE appId=${appId} AND id IN (${a},${b}) ORDER BY id FOR UPDATE`
    if (!(await tx.userFollow.deleteMany({ where: { appId, id } })).count) throw stale
    if (
      resource === 'friends' &&
      !(
        await tx.userFollow.deleteMany({
          where: { appId, id: textField(body.reverseId, 36), followerId: b, followingId: a },
        })
      ).count
    )
      throw stale
    await endPeerCalls(tx, appId, a, b)
  }
  return { action, resource, id }
}
