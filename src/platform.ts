import { effectiveGuestPermissions } from './guest-permissions.js'
import { moduleOptions, publicOptionKeys } from './module-options.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { digest, token } from './auth.js'

import { features, FormError, selected, checkDependencies, ruleFor, navigation } from './catalog.js'
export { features, FormError }
export const locales = { 'zh-CN': '简体中文', en: 'English', 'zh-TW': '繁體中文', ja: '日本語' }

export async function sessionFor(db: PrismaClient, cookie: string) {
  return db.adminSession.findFirst({
    where: { hash: digest(cookie), expiresAt: { gt: new Date() }, revokedAt: null, admin: { active: true } },
    include: { admin: { select: { id: true, role: true, email: true } } },
  })
}
export type Session = NonNullable<Awaited<ReturnType<typeof sessionFor>>>

export function scope(session: Session): Prisma.AppWhereInput {
  if (session.admin.role === 'PLATFORM') return {}
  return { members: { some: { adminId: session.adminId } } }
}

async function select(
  tx: Prisma.TransactionClient,
  session: Session,
  appId: string,
  requestId: string,
  action: string,
) {
  // 切换和创建都要更新会话版本，防止旧标签页覆盖当前选择。
  const result = await tx.adminSession.updateMany({
    where: { hash: session.hash, version: session.version, revokedAt: null, expiresAt: { gt: new Date() } },
    data: { appId, version: { increment: 1 } },
  })
  if (!result.count) throw new FormError(409, '应用已切换，请刷新页面')
  await tx.auditLog.create({ data: { adminId: session.adminId, appId, action, requestId } })
}

export async function selectApp(db: PrismaClient, session: Session, id: string, requestId: string) {
  await db.$transaction(async (tx) => {
    const app = await tx.app.findFirst({ where: { id, active: true, ...scope(session) } })
    if (!app) throw new FormError(404, '应用不存在或无权访问')
    await select(tx, session, id, requestId, 'app.select')
  })
}

export async function createApp(
  db: PrismaClient,
  session: Session,
  body: Record<string, unknown>,
  requestId: string,
) {
  if (session.admin.role !== 'PLATFORM') throw new FormError(403, '仅平台管理员可以创建应用')
  const name = typeof body.name === 'string' ? body.name.trim() : ''
  const publicId = typeof body.publicId === 'string' ? body.publicId.trim() : ''
  const locale = String(body.locale ?? '')
  const enabled = selected(body.features)
  checkDependencies(enabled)
  if (
    !name ||
    name.length > 80 ||
    !/^[a-zA-Z0-9_-]{3,48}$/.test(publicId) ||
    !Object.hasOwn(locales, locale)
  ) {
    throw new FormError(422, '请检查名称、应用 ID、语言和功能选项')
  }
  const key = 'v2_' + token()
  const menu = navigation(null)
  const flags = Object.keys(features).map((key) => ({
    key,
    enabled: enabled.includes(key),
    config: { value: ruleFor(key, null) },
  }))
  return db.$transaction(async (tx) => {
    const app = await tx.app.create({
      data: {
        name,
        publicId,
        locale,
        navigation: menu,
        features: { create: flags },
        versions: {
          create: {
            revision: 1,
            adminId: session.adminId,
            snapshot: { name, locale, features: flags, navigation: menu },
          },
        },
        members: { create: { adminId: session.adminId, role: 'owner' } },
        keys: { create: { keyHash: digest(key), prefix: key.slice(0, 10) } },
      },
    })
    await select(tx, session, app.id, requestId, 'app.create')
    return { app, key }
  })
}

export async function bootstrap(db: PrismaClient, publicId: string, key: string) {
  // 同一快照读取应用版本和功能，避免并发发布时混合两个版本。
  const app = await db.$transaction(
    (tx) =>
      tx.app.findFirst({
        where: {
          publicId,
          active: true,
          keys: {
            some: {
              keyHash: digest(key),
              revokedAt: null,
              OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
            },
          },
        },
        select: {
          id: true,
          publicId: true,
          name: true,
          locale: true,
          revision: true,
          appSettingByAppId: { where: { key: { in: publicOptionKeys } }, select: { key: true, value: true } },
          features: {
            where: { enabled: true },
            select: { key: true, config: true },
            orderBy: { key: 'asc' },
          },
        },
      }),
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  )
  if (!app || app.publicId !== publicId) return null
  const active = app.features.filter((row) => Object.hasOwn(features, row.key))
  const { appSettingByAppId, ...data } = app
  const options = moduleOptions(appSettingByAppId)
  const enabled = active.map(row => row.key)
  options.guestPermissions = options.guestPreview ? effectiveGuestPermissions(options.guestPermissions, enabled) : []
  return {
    ...data,
    options,
    features: enabled,
    rules: Object.fromEntries(active.map((row) => [row.key, ruleFor(row.key, row.config)])),
  }
}
