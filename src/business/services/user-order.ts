import type { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'

export async function findOrderedUsers(where: Prisma.UserWhereInput, skip: number, take: number) {
  const sortedWhere: Prisma.UserWhereInput = { AND: [where, { sortOrder: { not: null } }] }
  const defaultWhere: Prisma.UserWhereInput = { AND: [where, { sortOrder: null }] }
  const sortedCount = await prisma.user.count({ where: sortedWhere })
  const sortedTake = skip < sortedCount ? Math.min(take, sortedCount - skip) : 0
  const sorted = sortedTake
    ? await prisma.user.findMany({
        where: sortedWhere,
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
        skip,
        take: sortedTake,
      })
    : []
  const remaining = take - sorted.length
  const defaults = remaining
    ? await prisma.user.findMany({
        where: defaultWhere,
        orderBy: { createdAt: 'desc' },
        skip: Math.max(0, skip - sortedCount),
        take: remaining,
      })
    : []
  return [...sorted, ...defaults]
}
