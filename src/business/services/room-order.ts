import type { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'

export async function findOrderedRooms(where: Prisma.RoomWhereInput, skip: number, take: number) {
  const sortedWhere: Prisma.RoomWhereInput = { AND: [where, { sortOrder: { not: null } }] }
  const defaultWhere: Prisma.RoomWhereInput = { AND: [where, { sortOrder: null }] }
  const sortedCount = await prisma.room.count({ where: sortedWhere })
  const sortedTake = skip < sortedCount ? Math.min(take, sortedCount - skip) : 0
  const sorted = sortedTake
    ? await prisma.room.findMany({
        where: sortedWhere,
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }, { id: 'desc' }],
        skip,
        take: sortedTake,
      })
    : []
  const remaining = take - sorted.length
  const defaults = remaining
    ? await prisma.room.findMany({
        where: defaultWhere,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: Math.max(0, skip - sortedCount),
        take: remaining,
      })
    : []
  return [...sorted, ...defaults]
}
