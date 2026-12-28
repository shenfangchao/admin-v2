import type { Prisma, User } from '@prisma/client'
import type { FastifyRequest } from 'fastify'
import { activeVoice, audioFields } from '../../profile-voice.js'
import { equippedAvatarFrames } from './shop.js'
import { friendFilter, profileFilter, socialPagination } from './social-common.js'
import { pageMeta } from '../lib/http.js'
import { badRequest, forbidden } from '../lib/errors.js'
import { prisma } from '../lib/prisma.js'
import { publicUser } from '../lib/dto.js'

export function profileVoiceTag(attributes: Prisma.JsonValue | undefined, tags: ReadonlySet<unknown>) {
  if (!attributes || typeof attributes !== 'object' || Array.isArray(attributes)) return null
  const values = attributes.interests
  if (!Array.isArray(values)) return null
  return values.find(value => typeof value === 'string' && tags.has(value)) ?? null
}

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

export function includeVoices(query: Record<string, string | undefined>) {
  if (query.includeVoices !== undefined && !['true', 'false'].includes(query.includeVoices))
    badRequest('includeVoices 只允许 true 或 false')
  if (query.includeVoices === 'true' && query.withVoice === 'true')
    badRequest('includeVoices 与 withVoice 不能同时开启')
  return query.includeVoices === 'true'
}

export async function usersWithVoice(
  request: FastifyRequest<{ Querystring: Record<string, string | undefined> }>,
  friendsOnly = false,
) {
  const { query, tenant } = request
  const appId = tenant.id
  const viewerId = request.currentUser!.id
  const both = query.includeVoices === 'true'
  const mediaEnabled = tenant.features.includes('media')
  if ((!mediaEnabled && !both) || !tenant.features.includes('profile'))
    forbidden('用户资料或媒体功能未开启')
  if (query.favoritesOnly !== undefined && !['true', 'false'].includes(query.favoritesOnly))
    badRequest('favoritesOnly 只允许 true 或 false')
  if (query.q !== undefined && (typeof query.q !== 'string' || query.q.length > 128))
    badRequest('搜索词不能超过 128 个字符')
  const { page, pageSize, skip } = socialPagination(query)
  const scope = tenant.rules.profile
  if (scope !== 'all' && scope !== 'friends') return { data: [], meta: pageMeta(page, pageSize, 0) }

  const filters = [friendsOnly ? friendFilter(appId, viewerId) : profileFilter(appId, viewerId, scope)]
  const favorite = { appId, ownerId: viewerId, kind: 'favorite' }
  if (query.favoritesOnly === 'true') filters.push({ interactionsReceived: { some: favorite } })
  const audio = activeVoice(appId)
  const hasRecording = { recordings: { some: { appId, selected: true, media: audio } } }
  const q = query.q?.trim().replace(/^@/, '') || ''
  if (q) {
    // 用户名中的下划线按普通字符匹配。
    const term = q.replace(/[\\%_]/g, '\\$&')
    filters.push({ OR: [{ displayName: { contains: term } }, { username: { contains: term } }] })
  }
  // 好友与收藏属于用户关系，即使没有录音也保留该用户。
  if (!friendsOnly && query.favoritesOnly !== 'true' && (!request.guestPreview || tenant.options.guestPermissions.includes('voices.play'))) {
    const sources: Prisma.UserWhereInput[] = []
    if (tenant.options.recordings) sources.push(hasRecording)
    if (tenant.options.voiceIntro && (q || !tenant.options.recordings)) sources.push({ voiceIntro: audio })
    if (!sources.length) return { data: [], meta: pageMeta(page, pageSize, 0) }
    filters.push({ OR: sources })
  }
  const where: Prisma.UserWhereInput = {
    appId,
    status: 'active',
    deletedAt: null,
    id: { not: viewerId },
    userBlockByBlockerId: { none: { appId, blockedId: viewerId } },
    userBlockByBlockedId: { none: { appId, blockerId: viewerId } },
    AND: filters,
  }
  const signup = tenant.options.voiceTag
    ? await prisma.signupConfig.findUnique({ where: { appId }, select: { tags: true } })
    : null
  const tags = new Set(Array.isArray(signup?.tags) ? signup.tags : [])
  const [users, total] = await prisma.$transaction([
    prisma.user.findMany({
      where,
      skip,
      take: pageSize,
      orderBy: [{ sortOrder: { sort: 'asc', nulls: 'last' } }, { createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        displayName: true,
        username: true,
        avatarId: true,
        avatarUrl: true,
        attributes: tenant.options.voiceTag,
        interactionsReceived: { where: favorite, select: { id: true } },
      },
    }),
    prisma.user.count({ where }),
  ])
  const ids = users.map((user) => user.id)
  const [previews, frames] = await Promise.all([
    voicePreviews(appId, mediaEnabled ? ids : [], tenant.options, both ? 'both' : 'preview'),
    equippedAvatarFrames(appId, ids),
  ])
  return {
    data: users.map(({ interactionsReceived, attributes, ...user }) => ({
      ...user,
      ...(tenant.options.voiceTag ? { voiceTag: profileVoiceTag(attributes, tags) } : {}),
      ...(previews.get(user.id) ?? { selectedRecording: null, voiceIntro: null }),
      avatarFrame: frames.get(user.id) ?? null,
      viewerState: { favorited: interactionsReceived.length > 0 },
    })),
    meta: pageMeta(page, pageSize, total),
  }
}

// 只读取已获准展示的用户，按页批量取当前录音和个人介绍。
export async function voicePreviews(
  appId: string,
  userIds: string[],
  options: { recordings: boolean; voiceIntro: boolean },
  mode: 'preview' | 'both' = 'preview',
) {
  type Audio = Prisma.MediaGetPayload<{ select: typeof audioFields }>
  const previews = new Map<string, { selectedRecording: Audio | null; voiceIntro: Audio | null }>()
  if (!userIds.length) return previews
  for (const id of userIds) previews.set(id, { selectedRecording: null, voiceIntro: null })
  if (!options.voiceIntro && !options.recordings) return previews
  const files = await prisma.media.findMany({
    where: {
      ...activeVoice(appId),
      ownerId: { in: userIds },
      OR: [{ recording: { selected: true } }, { voiceIntros: { some: { appId } } }],
    },
    select: {
      ...audioFields,
      ownerId: true,
      recording: { select: { selected: true, userId: true } },
      voiceIntros: { where: { appId, id: { in: userIds } }, select: { id: true } },
    },
  })
  for (const { ownerId, recording, voiceIntros, ...audio } of files) {
    if (!ownerId) continue
    const preview = previews.get(ownerId)!
    if (options.recordings && recording?.selected && recording.userId === ownerId) {
      preview.selectedRecording = audio
      if (mode === 'preview') preview.voiceIntro = null
    }
    // 同一文件也可能同时被个人介绍和选中录音引用。
    if (options.voiceIntro && (mode === 'both' || !preview.selectedRecording) && voiceIntros.some(user => user.id === ownerId)) {
      preview.voiceIntro = audio
    }
  }
  return previews
}
