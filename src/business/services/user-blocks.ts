import { prisma } from '../lib/prisma.js'

interface UserBlockRelation {
  blockerId: string
  blockedId: string
}

interface HostedRoom {
  id: string
  hostId: string
}

export async function blockedUserIds(appId: string, userId: string): Promise<string[]> {
  const relations = await prisma.userBlock.findMany({
    where: { appId, OR: [{ blockerId: userId }, { blockedId: userId }] },
    select: { blockerId: true, blockedId: true },
  })
  return blockedCounterpartIds(userId, relations)
}

export async function hasUserBlock(
  appId: string,
  firstUserId: string,
  secondUserId: string,
  db: Pick<typeof prisma, 'userBlock'> = prisma,
): Promise<boolean> {
  if (firstUserId === secondUserId) return false
  const relation = await db.userBlock.findFirst({
    where: {
      appId,
      OR: [
        { blockerId: firstUserId, blockedId: secondUserId },
        { blockerId: secondUserId, blockedId: firstUserId },
      ],
    },
    select: { id: true },
  })
  return Boolean(relation)
}

export function blockedCounterpartIds(userId: string, relations: UserBlockRelation[]): string[] {
  return [
    ...new Set(
      relations.map((relation) => (relation.blockerId === userId ? relation.blockedId : relation.blockerId)),
    ),
  ]
}

export function crossRoomMembershipFilters(
  currentUserId: string,
  targetUserId: string,
  hostedRooms: HostedRoom[],
) {
  const currentHostedRoomIds = hostedRooms
    .filter((room) => room.hostId === currentUserId)
    .map((room) => room.id)
  const targetHostedRoomIds = hostedRooms
    .filter((room) => room.hostId === targetUserId)
    .map((room) => room.id)
  return [
    ...(currentHostedRoomIds.length ? [{ roomId: { in: currentHostedRoomIds }, userId: targetUserId }] : []),
    ...(targetHostedRoomIds.length ? [{ roomId: { in: targetHostedRoomIds }, userId: currentUserId }] : []),
  ]
}
