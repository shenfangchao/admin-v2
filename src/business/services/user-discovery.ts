import type { Prisma, User } from '@prisma/client'
import { badRequest } from '../lib/errors.js'
import { prisma } from '../lib/prisma.js'
import { publicUser } from '../lib/dto.js'

export function userDiscoveryFilters(
  query: Record<string, string | undefined>,
  now = new Date(),
): Prisma.UserWhereInput[] {
  const filters: Prisma.UserWhereInput[] = []
  const ages: Record<string, number> = {}
  for (const key of ['minAge', 'maxAge']) {
    if (query[key] === undefined) continue
    if (typeof query[key] !== 'string' || !/^\d{1,3}$/.test(query[key]!) || Number(query[key]) > 150)
      badRequest('年龄须为 0–150 的整数')
    ages[key] = Number(query[key])
  }
  if (ages.minAge !== undefined && ages.maxAge !== undefined && ages.minAge > ages.maxAge)
    badRequest('最小年龄不能大于最大年龄')
  function birthday(years: number) {
    const year = now.getUTCFullYear() - years,
      month = now.getUTCMonth()
    const day = Math.min(now.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate())
    return new Date(Date.UTC(year, month, day))
  }
  if (ages.minAge !== undefined) filters.push({ birthDate: { lte: birthday(ages.minAge) } })
  if (ages.maxAge !== undefined) filters.push({ birthDate: { gt: birthday(ages.maxAge + 1) } })
  if (query.gender !== undefined) {
    if (typeof query.gender !== 'string') badRequest('性别筛选格式不正确')
    const gender = query.gender.trim()
    if (!gender || gender.length > 32) badRequest('性别筛选不能为空且不能超过 32 个字符')
    filters.push({ OR: [{ gender }, { gender: null, attributes: { path: '$.gender', equals: gender } }] })
  }
  for (const field of ['country', 'company', 'school', 'interest']) {
    if (query[field] === undefined) continue
    if (typeof query[field] !== 'string') badRequest('筛选格式不正确')
    const value = query[field]!.trim()
    if (!value || value.length > 128) badRequest('筛选值不能为空且不能超过 128 个字符')
    filters.push({
      attributes:
        field === 'interest'
          ? { path: '$.interests', array_contains: [value] }
          : { path: `$.${field}`, equals: value },
    })
  }
  for (const flag of ['excludeSelf', 'includeViewerState']) {
    if (query[flag] !== undefined && !['true', 'false'].includes(query[flag]!))
      badRequest(`${flag} 只允许 true 或 false`)
  }
  return filters
}

export async function userListWithState(appId: string, viewerId: string | undefined, users: User[]) {
  const ids = users.map((user) => user.id)
  const [follows, interactions] =
    viewerId && ids.length
      ? await Promise.all([
          prisma.userFollow.findMany({
            where: {
              appId,
              OR: [
                { followerId: viewerId, followingId: { in: ids } },
                { followingId: viewerId, followerId: { in: ids } },
              ],
            },
          }),
          prisma.userInteraction.findMany({ where: { appId, ownerId: viewerId, targetId: { in: ids } } }),
        ])
      : [[], []]
  return users.map((user) => {
    const following = follows.some((row) => row.followerId === viewerId && row.followingId === user.id)
    const followsYou = follows.some((row) => row.followingId === viewerId && row.followerId === user.id)
    const attributes =
      user.attributes && typeof user.attributes === 'object' && !Array.isArray(user.attributes)
        ? (user.attributes as Record<string, unknown>)
        : {}
    return {
      ...publicUser(user),
      gender: user.gender ?? attributes.gender ?? null,
      age: attributes.showAge === false ? null : ageFromBirthday(user.birthDate),
      viewerState: {
        following,
        followsYou,
        mutual: following && followsYou,
        liked: interactions.some((row) => row.targetId === user.id && row.kind === 'like'),
        favorited: interactions.some((row) => row.targetId === user.id && row.kind === 'favorite'),
      },
    }
  })
}
function ageFromBirthday(date: Date | null) {
  if (!date) return null
  const now = new Date()
  let age = now.getUTCFullYear() - date.getUTCFullYear()
  if (
    now.getUTCMonth() < date.getUTCMonth() ||
    (now.getUTCMonth() === date.getUTCMonth() && now.getUTCDate() < date.getUTCDate())
  )
    age--
  return age
}
