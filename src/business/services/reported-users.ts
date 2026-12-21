import { prisma } from '../lib/prisma.js'

// 以原始举报为准解析作者，不额外生成“举报用户”记录，兼容已存在的内容举报。
export async function reportedUsers(appId: string, reporterId: string) {
  const reports = await prisma.ticket.findMany({
    where: { appId, reporterId, kind: 'report' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  })
  const ids = (type: string) =>
    reports.filter((report) => report.targetType === type).map((report) => report.targetId!)
  const [contents, discovers, comments, rooms] = await Promise.all([
    prisma.content.findMany({
      where: { appId, id: { in: ids('content') } },
      select: { id: true, authorId: true },
    }),
    prisma.discoverItem.findMany({
      where: { appId, id: { in: [...ids('discover'), ...ids('activity')] } },
      select: { id: true, ownerId: true },
    }),
    prisma.comment.findMany({
      where: { appId, id: { in: ids('comment') } },
      select: { id: true, authorId: true },
    }),
    prisma.room.findMany({ where: { appId, id: { in: ids('room') } }, select: { id: true, hostId: true } }),
  ])
  const owners = new Map<string, string>()
  contents.forEach((item) => owners.set(`content:${item.id}`, item.authorId))
  discovers.forEach((item) => {
    if (item.ownerId) {
      owners.set(`discover:${item.id}`, item.ownerId)
      owners.set(`activity:${item.id}`, item.ownerId)
    }
  })
  comments.forEach((item) => owners.set(`comment:${item.id}`, item.authorId))
  rooms.forEach((item) => owners.set(`room:${item.id}`, item.hostId))
  const latest = new Map<string, { reason: string; reportId: string }>()
  for (const report of reports) {
    const userId =
      report.targetType === 'user' ? report.targetId : owners.get(`${report.targetType}:${report.targetId}`)
    if (userId && userId !== reporterId && !latest.has(userId))
      latest.set(userId, { reason: report.reason, reportId: report.id })
  }
  const users = await prisma.user.findMany({
    where: { appId, id: { in: [...latest.keys()] }, deletedAt: null, status: 'active' },
    select: { id: true, displayName: true, avatarUrl: true },
  })
  const people = new Map(users.map((user) => [user.id, user]))
  return [...latest].flatMap(([id, report]) => {
    const user = people.get(id)
    return user ? [{ ...user, ...report }] : []
  })
}
