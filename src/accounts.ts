import { requireVoice } from './profile-voice.js'
import { releaseObjects } from './oss.js'
import { Prisma, type User } from '@prisma/client'
import { createRemoteJWKSet, jwtVerify } from 'jose'
import { digest, hashPassword, token } from './auth.js'
import { FormError } from './catalog.js'

export type Tx = Prisma.TransactionClient
export type Body = Record<string, unknown>
export function textField(value: unknown, max: number, optional = false) {
  if (optional && (value === undefined || value === null)) return ''
  if (typeof value !== 'string' || value.trim().length > max || (!optional && !value.trim()))
    throw new FormError(422, '请检查必填项及字段长度')
  return value.trim()
}
export function normalize(provider: string, value: unknown) {
  const raw = textField(value, 190)
  if (provider === 'phone') {
    const phone = raw
      .replace(/[\s()-]/g, '')
      .replace(/^00/, '+')
      .replace(/^\+/, '')
    if (!/^[1-9]\d{6,14}$/.test(phone)) throw new FormError(422, '手机号格式无效，请包含国家区号')
    return '+' + phone
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(raw)) throw new FormError(422, '邮箱格式无效')
  return raw.toLowerCase()
}
export function invalid(): never {
  throw new FormError(401, '凭证无效或会话已过期')
}
export function publicUser(user: User) {
  const { id, displayName, bio, avatarId, createdAt } = user
  return {
    id,
    displayName,
    bio,
    avatarId,
    avatarUrl: user.avatarUrl,
    createdAt,
    username: user.username ?? undefined,
    voiceIntroId: user.voiceIntroId ?? undefined,
  }
}

export async function passwordDigest(value: unknown) {
  if (typeof value !== 'string' || value.trim().length < 8 || value.length > 128)
    throw new FormError(422, '密码需要 8 至 128 个字符')
  return hashPassword(value)
}

function usernameField(value: unknown) {
  const name = textField(value, 80).normalize('NFC')
  if (!/^[\p{L}\p{N}_.-]+$/u.test(name)) throw new FormError(422, '用户名仅支持文字、数字、点、短横和下划线')
  return name
}
export async function newUser(
  tx: Tx,
  appId: string,
  provider: string,
  subject: string,
  body: Body,
  needsPassword: boolean,
) {
  const passwordHash = needsPassword ? await passwordDigest(body.password) : null
  const displayName = textField(body.displayName ?? '新用户', 80)
  const user = await tx.user.create({ data: { appId, displayName } })
  await tx.identity.create({ data: { appId, userId: user.id, provider, subject, passwordHash } })
  return user
}

export function credentials() {
  const accessToken = token(),
    refreshToken = token()
  const expiresIn = 1800
  return {
    tokens: { accessToken, refreshToken, expiresIn },
    record: {
      accessHash: digest(accessToken),
      refreshHash: digest(refreshToken),
      accessUntil: new Date(Date.now() + expiresIn * 1000),
    },
  }
}

export async function issue(tx: Tx, user: User, provider: string, deviceId: unknown) {
  const { appId, id: userId } = user
  // 与后台封禁、注销互斥，防止旧登录请求在撤销后创建会话。
  const [row] = await tx.$queryRaw<
    { status: string }[]
  >`SELECT status FROM User WHERE appId=${appId} AND id=${userId} FOR UPDATE`
  if (row?.status !== 'active') invalid()
  const pair = credentials()
  await tx.userSession.create({
    data: {
      ...pair.record,
      appId,
      userId,
      deviceId: textField(deviceId, 128, true),
      expiresAt: new Date(Date.now() + 30 * 86400000),
    },
  })
  await tx.loginLog.create({ data: { appId, userId, provider } })
  const onboarding = await onboardingStatus(tx, user)
  return { ...pair.tokens, user: publicUser(user), isGuest: provider === 'guest', ...onboarding }
}
export async function updateUser(tx: Tx, appId: string, id: string, body: Body) {
  const data: Prisma.UserUncheckedUpdateManyInput = {}
  if (body.username !== undefined) data.username = usernameField(body.username)
  if (body.displayName !== undefined) data.displayName = textField(body.displayName, 80)
  if (body.bio !== undefined) data.bio = textField(body.bio, 500, true)
  if (body.avatarId !== undefined) {
    const avatarId = textField(body.avatarId, 36, true) || null
    if (avatarId) {
      const media = await tx.media.findFirst({
        where: {
          appId,
          id: avatarId,
          mime: { startsWith: 'image/' },
          OR: [{ ownerId: id }, { shared: true }],
        },
      })
      if (!media) throw new FormError(404, '头像不可用')
    }
    data.avatarId = avatarId
    data.avatarUrl = avatarId ? `/api/v2/media/${avatarId}/content` : null
  }
  const updated = await tx.user.update({ where: { appId_id: { appId, id } }, data })
  return publicUser(updated)
}

export async function deleteUser(tx: Tx, appId: string, id: string, permanent = false) {
  const [row] = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM User WHERE appId=${appId} AND id=${id} FOR UPDATE`
  if (!row) throw new FormError(404, '用户不存在')
  await tx.user.update({ where: { id }, data: { avatarId: null, voiceIntroId: null, username: null } })
  await tx.voiceRecording.deleteMany({ where: { appId, userId: id } })
  const owned = await tx.media.findMany({ where: { appId, ownerId: id }, select: { hash: true } })
  await tx.media.updateMany({
    where: { appId, ownerId: id, OR: [{ shared: true }, { avatars: { some: {} } }] },
    data: { ownerId: null, shared: true },
  })
  await tx.media.updateMany({
    where: {
      appId,
      ownerId: id,
      OR: [
        { groupAvatars: { some: {} } },
        { groupImages: { some: {} } },
        { placeListCovers: { some: { ownerId: { not: id } } } },
        { discoverMediaByMediaId: { some: { discoverItemIdRelation: { ownerId: { not: id } } } } },
        { contentMediaByMediaId: { some: { contentIdRelation: { authorId: { not: id } } } } },
      ],
    },
    data: { ownerId: null },
  })
  await tx.media.deleteMany({ where: { appId, ownerId: id } })
  await releaseObjects(
    tx,
    appId,
    owned.map((f) => f.hash),
  )
  await tx.ticket.deleteMany({ where: { appId, reporterId: id } })
  // 被举报人注销后，其他用户仍可查看自己提交的工单。
  await tx.ticket.updateMany({ where: { appId, targetType: 'user', targetId: id }, data: { targetId: null } })
  const requests = await tx.connectionRequest.findMany({
    where: { appId, OR: [{ senderId: id }, { recipientId: id }] },
    select: { id: true },
  })
  await tx.notification.deleteMany({
    where: {
      appId,
      OR: [
        { targetType: 'user', targetId: id },
        { targetType: 'connection_request', targetId: { in: requests.map((request) => request.id) } },
      ],
    },
  })
  // 保留具备财务关联的用户主键，移除身份、会话和可见资料。
  if (
    !permanent &&
    ((await tx.walletTransaction.findFirst({ where: { appId, userId: id } })) ||
      (await tx.userReferral.count({ where: { appId, inviteeId: id } })))
  ) {
    const where = { appId, userId: id }
    // 保留交易账本时不会触发用户外键级联，显式清理关联状态。
    await tx.userEquipment.deleteMany({ where })
    await tx.inventoryItem.deleteMany({ where })
    await tx.userInteraction.deleteMany({ where: { appId, OR: [{ ownerId: id }, { targetId: id }] } })
    await tx.userBlock.deleteMany({ where: { appId, OR: [{ blockerId: id }, { blockedId: id }] } })
    await tx.conversationState.deleteMany({ where })
    await tx.notification.deleteMany({ where })
    await tx.pushPreference.deleteMany({ where })
    await tx.acceptance.deleteMany({ where })
    await tx.roomInvitation.deleteMany({ where: { appId, OR: [{ inviterId: id }, { inviteeId: id }] } })
    await tx.roomReservation.deleteMany({ where })
    await tx.roomMember.deleteMany({ where })
    await tx.roomMessage.deleteMany({ where: { appId, senderId: id } })
    await tx.room.updateMany({
      where: { appId, hostId: id },
      data: {
        deletedAt: new Date(), activeHostKey: null, name: '已注销', description: null,
        topic: null, coverUrl: null, audioUrl: null, audioMediaId: null, tags: Prisma.DbNull,
      },
    })
    await tx.userFollow.deleteMany({ where: { appId, OR: [{ followerId: id }, { followingId: id }] } })
    await tx.connectionRequest.deleteMany({ where: { appId, OR: [{ senderId: id }, { recipientId: id }] } })
    await tx.discoverItem.updateMany({ where: { appId, ownerId: id }, data: { deletedAt: new Date() } })
    await tx.content.updateMany({
      where: { appId, authorId: id },
      data: { deletedAt: new Date(), body: null, title: null, summary: null },
    })
    await tx.comment.updateMany({ where: { appId, authorId: id }, data: { deletedAt: new Date(), body: '' } })
    await tx.chatGroupMember.deleteMany({ where: { userId: id, group: { appId } } })
    await tx.placeList.updateMany({ where: { appId, ownerId: id }, data: { status: 'deleted' } })
    await tx.userPlace.deleteMany({ where })
    await tx.identity.deleteMany({ where })
    await tx.userSession.deleteMany({ where })
    await tx.signupProfile.deleteMany({ where })
    await tx.loginLog.deleteMany({ where })
    await tx.pushDevice.deleteMany({ where })
    await tx.user.update({
      where: { id },
      data: {
        status: 'deleted',
        deletedAt: new Date(),
        displayName: '已注销',
        locale: null,
        gameScores: Prisma.DbNull,
        bio: '',
        avatarUrl: null,
        attributes: {},
        externalId: null,
        inviteCode: null,
        birthDate: null,
        gender: null,
      },
    })
    return
  }
  await tx.user.delete({ where: { appId_id: { appId, id } } })
}

export const defaults = {
  revision: 0,
  registration: true,
  email: true,
  guestLogin: false,
  guestReadOnly: true,
  recoveryEnabled: false,
  enforceOnboarding: false,
  steps: [] as string[],
  tags: [] as string[],
  minInterests: 0,
}
export const stepNames: Record<string, string> = {
  ageConfirmed: '年满 18 岁确认',
  displayName: '昵称',
  username: '唯一用户名',
  avatarId: '头像',
  bio: '个人简介',
  voiceIntroId: '语音介绍',
  source: '注册来源',
  birthday: '生日',
  gender: '性别',
  notifications: '通知偏好',
}
export async function signupConfig(db: Tx, appId: string) {
  const row = await db.signupConfig.findUnique({ where: { appId } })
  if (!row) return defaults
  const { revision, registration, email, minInterests } = row
  return {
    revision,
    registration,
    email,
    minInterests,
    guestLogin: row.guestLogin,
    guestReadOnly: row.guestReadOnly,
    recoveryEnabled: row.recoveryEnabled,
    enforceOnboarding: row.enforceOnboarding,
    steps: row.steps as string[],
    tags: row.tags as string[],
  }
}

type SignupRules = typeof defaults

export function missingSteps(cfg: SignupRules, draft: Body) {
  const missing = cfg.steps.filter((key) => {
    if (key === 'ageConfirmed') return draft[key] !== true
    return draft[key] === undefined || draft[key] === null || draft[key] === ''
  })
  const ids = Array.isArray(draft.interestIds) ? draft.interestIds : []
  if (ids.filter((id) => cfg.tags.includes(id)).length < cfg.minInterests) missing.push('interestIds')
  return missing
}

export function needsOnboarding(cfg: SignupRules, completedAt?: Date | null) {
  return cfg.enforceOnboarding && !completedAt && (cfg.steps.length > 0 || cfg.minInterests > 0)
}

export async function onboardingStatus(tx: Tx, user: Pick<User, 'appId' | 'id'>) {
  const appId = user.appId
  const profile = await tx.signupProfile.findUnique({
    where: { appId_userId: { appId, userId: user.id } },
  })
  const cfg = await signupConfig(tx, appId)
  const pendingSteps = profile?.completedAt ? [] : missingSteps(cfg, (profile?.draft ?? {}) as Body)
  return {
    onboardingCompleted: !!profile?.completedAt,
    onboardingRequired: needsOnboarding(cfg, profile?.completedAt),
    pendingSteps,
  }
}

export function checkSignupMedia(steps: string[], mediaEnabled: boolean, rule: string) {
  if (steps.includes('avatarId') && !mediaEnabled) throw new FormError(422, '必填头像需要开启媒体资源')
  if (steps.includes('voiceIntroId') && (!mediaEnabled || rule !== 'all'))
    throw new FormError(422, '必填语音介绍需要开启音视频上传')
}

export async function saveDraft(tx: Tx, user: User, body: Body, complete: boolean, mediaEnabled: boolean, introEnabled = true) {
  const { appId, id: userId } = user
  const where = { appId_userId: { appId, userId } }
  const old = await tx.signupProfile.findUnique({ where })
  if (old?.completedAt) {
    if (complete) return { revision: old.revision, draft: old.draft, completedAt: old.completedAt }
    throw new FormError(409, '注册引导已完成')
  }
  if (body.revision !== (old?.revision ?? 0)) throw new FormError(409, '草稿已更新')
  const cfg = await signupConfig(tx, appId)
  const draft = (old?.draft ?? {}) as Record<string, Prisma.InputJsonValue>
  if (body.ageConfirmed !== undefined) {
    if (typeof body.ageConfirmed !== 'boolean') throw new FormError(422, '年龄确认无效')
    draft.ageConfirmed = body.ageConfirmed
  }
  if (body.bio !== undefined) draft.bio = textField(body.bio, 500, true)
  if (body.username !== undefined) {
    const name = textField(body.username, 80, true)
    if (name) {
      const username = usernameField(name)
      draft.username = username
      const owner = await tx.user.findUnique({
        where: { appId_username: { appId, username } },
        select: { id: true },
      })
      if (owner && owner.id !== userId) throw new FormError(409, '用户名已被使用', 'USERNAME_TAKEN')
    } else delete draft.username
  }
  if (!introEnabled && body.voiceIntroId) throw new FormError(403, '语音介绍未开启')
  if (body.voiceIntroId !== undefined) draft.voiceIntroId = textField(body.voiceIntroId, 36, true)
  if (introEnabled && draft.voiceIntroId) {
    if (!mediaEnabled) throw new FormError(403, '媒体未开启')
    await requireVoice(tx, appId, userId, String(draft.voiceIntroId))
  }
  for (const key of ['displayName', 'source', 'birthday', 'gender'])
    if (body[key] !== undefined) draft[key] = textField(body[key], 80, true)
  if (body.placeIds !== undefined) {
    if (
      !Array.isArray(body.placeIds) ||
      body.placeIds.length > 100 ||
      body.placeIds.some((v) => typeof v !== 'string')
    )
      throw new FormError(422, '地点列表格式错误')
    draft.placeIds = [...new Set(body.placeIds)]
  }
  if (Array.isArray(draft.placeIds) && draft.placeIds.length) {
    const places = await tx.appFeature.findFirst({ where: { appId, key: 'places', enabled: true } })
    if (
      !places ||
      (await tx.discoverItem.count({
        where: {
          appId,
          id: { in: draft.placeIds as string[] },
          kind: 'geo_place',
          status: 'published',
          deletedAt: null,
        },
      })) !== draft.placeIds.length
    )
      throw new FormError(422, '包含无效地点')
  }
  if (body.notifications !== undefined) {
    if (typeof body.notifications !== 'boolean') throw new FormError(422, '通知选项无效')
    draft.notifications = body.notifications
  }
  if (body.avatarId !== undefined) {
    const avatarId = textField(body.avatarId, 36, true)
    if (
      avatarId &&
      (!mediaEnabled ||
        !(await tx.media.findFirst({
          where: {
            appId,
            id: avatarId,
            mime: { startsWith: 'image/' },
            OR: [{ ownerId: userId }, { shared: true }],
          },
        })))
    )
      throw new FormError(404, '头像不可用')
    draft.avatarId = avatarId
  }
  if (body.interestIds !== undefined) {
    if (!Array.isArray(body.interestIds) || body.interestIds.some((v) => !cfg.tags.includes(v)))
      throw new FormError(422, '兴趣标签无效')
    draft.interestIds = [...new Set(body.interestIds)]
  }
  if (draft.birthday) {
    const date = new Date(String(draft.birthday))
    if (!(date.getTime() <= Date.now()) || date.toISOString().slice(0, 10) !== draft.birthday)
      throw new FormError(422, '生日无效')
  }
  const interests = Array.isArray(draft.interestIds)
    ? draft.interestIds.filter((v) => cfg.tags.includes(v))
    : []
  draft.interestIds = interests
  if (complete) {
    if (missingSteps(cfg, draft).length) throw new FormError(422, '请完成必填引导项')
    if (!draft.displayName) delete draft.displayName
    if (draft.avatarId && !mediaEnabled) throw new FormError(403, '媒体未开启')
    await updateUser(tx, appId, userId, draft)
    await tx.user.update({
      where: { id: userId },
      data: {
        voiceIntroId: introEnabled && draft.voiceIntroId ? String(draft.voiceIntroId) : undefined,
        attributes: { ...(user.attributes as Prisma.InputJsonObject), interests },
        gender: typeof draft.gender === 'string' ? draft.gender : null,
        birthDate: draft.birthday ? new Date(String(draft.birthday)) : null,
      },
    })
    if (Array.isArray(draft.placeIds)) {
      // 想去和到访是两种独立关系，未指定时沿用原来的到访行为。
      const relation = body.placeAction === 'save' ? { saved: true } : { visited: true }
      for (const placeId of draft.placeIds) {
        const data = { appId, userId, placeId: String(placeId) }
        await tx.userPlace.upsert({
          where: { appId_userId_placeId: data },
          create: { ...data, ...relation },
          update: relation,
        })
      }
    }
  }
  const ageConfirmedAt = draft.ageConfirmed ? (old?.ageConfirmedAt ?? new Date()) : null
  const data = {
    revision: (old?.revision ?? 0) + 1,
    draft,
    ageConfirmedAt,
    completedAt: complete ? new Date() : null,
  }
  if (!old) await tx.signupProfile.create({ data: { appId, userId, ...data } })
  else if (
    !(await tx.signupProfile.updateMany({ where: { appId, userId, revision: old.revision }, data })).count
  )
    throw new FormError(409, '草稿已更新')
  return data
}

const appleKeys = createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'))
export function appleClients(publicId: string): string[] {
  const config = JSON.parse(process.env.APPLE_CLIENT_IDS || '{}')
  const ids = config?.[publicId]
  if (!Array.isArray(ids) || ids.some((v) => typeof v !== 'string' || !v.trim())) return []
  return ids
}
export async function appleSubject(publicId: string, body: Body) {
  const ids = appleClients(publicId)
  if (!ids.length) throw new FormError(503, '当前应用未配置 Apple 登录')
  const nonce = textField(body.nonce, 128)
  const jwt = textField(body.identityToken, 12000)
  try {
    const { payload } = await jwtVerify(jwt, appleKeys, {
      issuer: 'https://appleid.apple.com',
      audience: ids,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'sub', 'nonce', 'iat'],
      maxTokenAge: '10m',
    })
    if (typeof payload.sub !== 'string' || !payload.sub || payload.nonce !== digest(nonce)) invalid()
    return digest(payload.sub)
  } catch {
    invalid()
  }
}
