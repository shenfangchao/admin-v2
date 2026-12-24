import { readOptions } from './module-options.js'
import { saveSupportOptions, supportOptions } from './support.js'
import { editRecord } from './admin-edit.js'
import { changeCalls } from './admin-calls.js'
import { Prisma } from '@prisma/client'
import { changeRelation } from './admin-social.js'
import { createPlaceData } from './admin-places.js'
import { initializeMinePoints } from './business/services/mine-party-points.js'
import {
  changeIdentity,
  correctScore,
  changeAvatar,
  profileDetails,
  resetPassword,
  setBalance,
} from './admin-profile.js'
import { addRelated } from './admin-related.js'
import { eraseRecord, eraseUserData } from './admin-delete.js'
import { addRecord } from './admin-create.js'
import { Grid, contains, matchingKeys, newest } from './grid.js'
import { businessSections, businessData, businessChange } from './business/management.js'
import {
  type Tx,
  type Body,
  deleteUser,
  normalize,
  newUser,
  updateUser,
  signupConfig,
  stepNames,
  checkSignupMedia,
  textField,
} from './accounts.js'
import { FormError } from './catalog.js'
import { matches } from './auth.js'
import { locales } from './platform.js'
import { upload, removeMedia } from './media.js'

export const sections: Record<string, string> = {
  ...businessSections,
  inbox: '站内通知',
  profile: '用户管理',
  media: '媒体库',
  policy: '协议发布',
  moderation: '举报与反馈',
}
function stale(): never {
  throw new FormError(409, '数据已变化，请刷新后重试')
}

export async function managementData(
  db: Tx,
  appId: string,
  key: string,
  grid: Grid,
  locale: string,
  viewer: boolean,
  manager: boolean,
) {
  if (businessSections[key]) return businessData(db, appId, key, grid, manager)
  const term = contains(grid.q)
  if (key === 'profile') {
    grid.placeholder = viewer ? '昵称或用户 ID' : '昵称、账号或用户 ID'
    const status = grid.filter({ active: '正常', suspended: '已停用' })
    const where = {
      appId,
      deletedAt: null,
      status,
      OR: grid.q
        ? [
            { displayName: term },
            { username: term },
            { id: term },
            ...(!viewer ? [{ identities: { some: { provider: { not: 'apple' }, subject: term } } }] : []),
          ]
        : undefined,
    }
    const users = await db.user.findMany({
      where,
      orderBy: newest,
      ...grid.range(await db.user.count({ where })),
      include: {
        identities: { select: { provider: true, subject: true } },
        signup: { select: { completedAt: true } },
        walletByUserId: { where: { appId, currency: 'COIN' }, select: { balance: true } },
        _count: {
          select: {
            media: true,
            userFollowByFollowerId: true,
            userFollowByFollowingId: true,
            userBlockByBlockerId: true,
          },
        },
      },
    })
    for (const user of users)
      for (const identity of user.identities) {
        if (identity.provider === 'guest') identity.subject = '游客'
        else if (viewer || identity.provider === 'apple') identity.subject = '已隐藏'
      }
    const child = grid.child('logins', '昵称或登录方式')
    const keyword = contains(child.q)
    const logs = {
      appId,
      OR: child.q ? [{ provider: keyword }, { user: { displayName: keyword } }] : undefined,
    }
    const logins = await db.loginLog.findMany({
      where: logs,
      orderBy: newest,
      ...child.range(await db.loginLog.count({ where: logs })),
      include: { user: { select: { displayName: true } } },
    })
    const friendCounts = new Map<string, number>()
    if (manager && users.length) {
      const counts = await db.$queryRaw<
        { userId: string; total: bigint }[]
      >`SELECT f.follower_id AS userId, COUNT(*) AS total
 FROM user_follows f JOIN user_follows r ON f.app_id=r.app_id AND f.follower_id=r.following_id AND f.following_id=r.follower_id
 WHERE f.app_id=${appId} AND f.follower_id IN (${Prisma.join(users.map((u) => u.id))}) GROUP BY f.follower_id`
      for (const row of counts) friendCounts.set(row.userId, Number(row.total))
    }
    return { rows: users, friendCounts, logins, settings: await signupConfig(db, appId), stepNames }
  }
  if (key === 'media') {
    grid.placeholder = '媒体编号、格式或备注'
    const scope = grid.filter({ shared: '应用共享', private: '用户私有' }, '可见范围')
    const where = {
      appId,
      shared: scope ? scope === 'shared' : undefined,
      OR: grid.q ? [{ id: term }, { mime: term }, { attributes: { path: "$.adminLabel", string_contains: grid.q } }] : undefined,
    }
    return {
      rows: await db.media.findMany({
        where,
        orderBy: newest,
        ...grid.range(await db.media.count({ where })),
        include: { blob: { select: { objectKey: true } }, _count: { select: { avatars: true } } },
      }),
    }
  }
  if (key === 'policy') {
    const rows = await db.legalDocument.findMany({
      where: { appId, locale },
      orderBy: { revision: 'desc' },
      take: 1,
    })
    const history = await db.legalDocument.findMany({
      where: { appId, locale },
      orderBy: { revision: 'desc' },
      select: { revision: true, createdAt: true },
      take: 20,
    })
    return { rows, history, locale }
  }
  if (key === 'moderation') {
    grid.placeholder = '原因、内容、用户或工单编号'
    const states = { pending: '待处理', resolved: '已解决', dismissed: '已驳回' }
    if (!grid.status && Object.hasOwn(states, grid.q)) {
      grid.status = grid.q
      grid.q = ''
    }
    const status = grid.filter(states)
    const where = {
      appId,
      status,
      OR: grid.q
        ? [
            { id: term },
            { reason: term },
            { detail: term },
            { reporterId: term },
            { targetId: term },
            { kind: { in: matchingKeys({ feedback: '反馈', report: '举报' }, grid.q) } },
          ]
        : undefined,
    }
    const rows = await db.ticket.findMany({
      where,
      orderBy: newest,
      ...grid.range(await db.ticket.count({ where })),
    })
    if (viewer) for (const row of rows) row.contact = null
    return { rows, support: await supportOptions(db, appId) }
  }
  throw new FormError(404, '管理模块不存在')
}

export async function manage(
  tx: Tx,
  appId: string,
  adminId: string,
  manager: boolean,
  key: string,
  body: Body,
  mediaRule: string,
  enabled: string[],
) {
  const action = textField(body.action, 24)
  if (
    [
      'identity',
      'score',
      'resetPassword',
      'balance',
      'avatar',
      'addRelated',
      'addRecord',
      'addComment',
      'delete',
      'create',
      'suspend',
      'activate',
      'supportOptions',
      'signup',
      'publish',
    ].includes(action) &&
    !manager
  )
    throw new FormError(403, '需要应用管理员权限')
  if (['delete', 'refund', 'balance', 'resetPassword', 'identity', 'score'].includes(action)) {
    const actor = await tx.admin.findUniqueOrThrow({ where: { id: adminId } })
    if (
      body.confirm !== 'yes' ||
      typeof body.password !== 'string' ||
      !(await matches(body.password, actor.passwordHash))
    )
      throw new FormError(403, '请勾选确认并输入管理员密码')
  }
  if (body.pictures && (!Buffer.isBuffer(body.pictures) || body.pictures.length)) {
    if (!manager || !enabled.includes('media')) throw new FormError(403, '需要管理员权限并开启媒体功能')
  }
  if (action === 'editRecord') {
    if (!manager) throw new FormError(403, '需要应用管理员权限')
    return editRecord(tx, appId, key, body, mediaRule)
  }
  if (key === 'places' && ['createNote', 'createList', 'saveVisit', 'saveReset'].includes(action)) {
    if (!manager) throw new FormError(403, '需要管理员权限')
    return createPlaceData(tx, appId, action, body, mediaRule)
  }
  if (key === 'social') {
    if (!manager) throw new FormError(403, '需要应用管理员权限')
    return changeRelation(tx, appId, action, body)
  }
  if (action === 'delete' && (body.resource || businessSections[key]))
    return eraseRecord(tx, appId, key, body)
  if (key === 'calls') {
    if (!manager) throw new FormError(403, '需要应用管理员权限')
    return changeCalls(tx, appId, action, body)
  }
  if (action === 'addRelated') {
    const row = await addRelated(tx, appId, key, body)
    return { action, resource: String(body.resource), id: row.id, parentId: String(body.parentId) }
  }
  if (action === 'addRecord' || action === 'addComment') {
    const row = await addRecord(tx, appId, key, action, body, mediaRule)
    return { action, id: row.id }
  }
  if (businessSections[key]) {
    if (!manager) throw new FormError(403, '需要应用管理员权限')
    return businessChange(tx, appId, key, action, body)
  }
  if (key === 'profile') {
    if (action === 'signup') {
      const old = await signupConfig(tx, appId)
      if (String(old.revision) !== body.configVersion) stale()
      const tags = [
        ...new Set(
          textField(body.tags, 3000, true)
            .split(/[,，\n]/)
            .map((v) => v.trim())
            .filter(Boolean),
        ),
      ]
      const minInterests = Number(body.minInterests)
      if (
        tags.length > 100 ||
        tags.some((v) => v.length > 40) ||
        !Number.isInteger(minInterests) ||
        minInterests < 0 ||
        minInterests > tags.length
      )
        throw new FormError(422, '请检查标签及最少选择数')
      const steps = Object.keys(stepNames).filter((name) => body[name] === 'on')
      if (steps.includes('voiceIntroId') && !(await readOptions(tx, appId)).voiceIntro)
        throw new FormError(422, '请先开启语音介绍')
      checkSignupMedia(steps, enabled.includes('media'), mediaRule)
      const data = {
        guestLogin: body.guestLogin === 'on',
        guestReadOnly: body.guestReadOnly !== 'off',
        recoveryEnabled: body.recoveryEnabled === 'on',
        enforceOnboarding: body.enforceOnboarding === 'on',
        registration: body.registration === 'on',
        email: body.email === 'on',
        steps,
        tags,
        minInterests,
        revision: old.revision + 1,
      }
      await tx.signupConfig.upsert({ where: { appId }, create: { ...data, appId }, update: data })
      return { action, revision: data.revision }
    }
    if (action === 'create') {
      const provider = body.provider === 'phone' ? 'phone' : 'email'
      const user = await newUser(tx, appId, provider, normalize(provider, body.subject), body, true)
      await profileDetails(tx, appId, user.id, body)
      if (body.bio) await updateUser(tx, appId, user.id, { bio: body.bio })
      if (enabled.includes('games')) await initializeMinePoints(tx, appId, user.id)
      if (body.balance) {
        if (!enabled.includes('wallet')) throw new FormError(403, '钱包功能未开启')
        if (!/^0+(\.0{1,2})?$/.test(String(body.balance)))
          await setBalance(tx, appId, user.id, { ...body, previousBalance: '0', note: '后台建号初始余额' })
      }
      return { action, id: user.id }
    }
    const id = textField(body.id, 36)
    const [user] = await tx.$queryRaw<
      { updatedAt: Date }[]
    >`SELECT updatedAt FROM User WHERE appId=${appId} AND id=${id} AND deleted_at IS NULL FOR UPDATE`
    if (!user || user.updatedAt.toISOString() !== body.updatedAt) stale()
    if (action === 'identity') return changeIdentity(tx, appId, id, body)
    if (action === 'score') {
      if (!enabled.includes('games')) throw new FormError(403, '排行榜未开启')
      return correctScore(tx, appId, id, body)
    }
    if (action === 'avatar') {
      if (!enabled.includes('media')) throw new FormError(403, '媒体功能未开启')
      return changeAvatar(tx, appId, id, body)
    }
    if (action === 'resetPassword') return resetPassword(tx, appId, id, body)
    if (action === 'balance') {
      if (!enabled.includes('wallet')) throw new FormError(403, '钱包功能未开启')
      return setBalance(tx, appId, id, body)
    }
    if (action === 'edit') {
      if (manager) await profileDetails(tx, appId, id, body)
      await updateUser(tx, appId, id, { displayName: body.displayName, bio: body.bio })
    } else if (action === 'delete') {
      await eraseUserData(tx, appId, id)
      await deleteUser(tx, appId, id, true)
    } else if (action === 'suspend' || action === 'activate') {
      await tx.user.update({
        where: { appId_id: { appId, id } },
        data: { status: action === 'suspend' ? 'suspended' : 'active' },
      })
      await tx.userSession.updateMany({
        where: { appId, userId: id, revokedAt: null },
        data: { revokedAt: new Date() },
      })
    } else throw new FormError(422, '操作无效')
    return { action, id }
  }
  if (key === 'media') {
    if (action === 'upload') {
      const media = await upload(tx, appId, null, body.file, mediaRule)
      return { action, id: media.id }
    }
    if (action === 'delete') {
      const id = textField(body.id, 36)
      await removeMedia(tx, appId, id)
      return { action, id }
    }
  }
  if (key === 'policy' && action === 'publish') {
    const locale = textField(body.locale, 24)
    if (!Object.hasOwn(locales, locale)) throw new FormError(422, '语言无效')
    const old = await tx.legalDocument.findFirst({ where: { appId, locale }, orderBy: { revision: 'desc' } })
    const revision = (old?.revision ?? 0) + 1
    if (String(revision - 1) !== body.documentVersion) stale()
    const userAgreement = textField(body.userAgreement, 200000)
    const privacyPolicy = textField(body.privacyPolicy, 200000)
    await tx.legalDocument.create({ data: { appId, locale, revision, userAgreement, privacyPolicy } })
    return { action, locale, revision }
  }
  if (key === 'moderation' && action === 'supportOptions') {
    await saveSupportOptions(tx, appId, body)
    return { action }
  }
  if (key === 'moderation') {
    const id = textField(body.id, 36)
    const ticket = await tx.ticket.findFirstOrThrow({ where: { appId, id } })
    if (ticket.updatedAt.toISOString() !== body.updatedAt) stale()
    if (action === 'delete') await tx.ticket.delete({ where: { appId, id } })
    else if (['pending', 'resolved', 'dismissed'].includes(action)) {
      await tx.ticket.update({
        where: { appId, id },
        data: { status: action, result: textField(body.result, 190, true) },
      })
    } else throw new FormError(422, '处理方式无效')
    return { id, action, previous: ticket.status }
  }
  throw new FormError(422, '操作无效')
}
