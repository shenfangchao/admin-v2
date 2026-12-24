import { randomBytes } from 'node:crypto'
import { digest } from './auth.js'
import { invalid, normalize, passwordDigest, textField, type Body, type Tx } from './accounts.js'
import { FormError } from './catalog.js'

function generateCode() {
  return randomBytes(12).toString('hex').toUpperCase()
}

export async function setRecovery(tx: Tx, appId: string, userId: string, enabled: boolean) {
  if (!enabled) return {}
  const recoveryCode = generateCode()
  await tx.identity.update({
    where: { appId_userId_provider: { appId, userId, provider: 'email' } },
    data: { recoveryHash: digest(recoveryCode) },
  })
  return { recoveryCode }
}

export async function bindGuest(tx: Tx, appId: string, userId: string, body: Body) {
  const subject = normalize('email', body.email)
  const passwordHash = await passwordDigest(body.password)
  // 原地升级身份，邮箱冲突时整笔事务回滚，保留游客的资料与引导进度。
  const result = await tx.identity.updateMany({
    where: { appId, userId, provider: 'guest', user: { status: 'active' } },
    data: { provider: 'email', subject, passwordHash },
  })
  if (!result.count) throw new FormError(409, '仅游客账号可绑定邮箱')
}

export async function recoverPassword(tx: Tx, appId: string, body: Body) {
  const subject = normalize('email', body.email)
  const code = textField(body.recoveryCode, 64).replace(/[-\s]/g, '').toUpperCase()
  if (!/^[0-9A-F]{24}$/.test(code)) invalid()
  const where = { appId, provider: 'email', subject, recoveryHash: digest(code) }
  const identity = await tx.identity.findFirst({ where, select: { userId: true } })
  if (!identity) invalid()
  const { userId } = identity
  const passwordHash = await passwordDigest(body.newPassword)
  const recoveryCode = generateCode()
  // 同登录签发使用同一行锁，旧恢复码只能成功消费一次。
  const [row] = await tx.$queryRaw<
    { status: string }[]
  >`SELECT status FROM User WHERE appId=${appId} AND id=${userId} FOR UPDATE`
  if (row?.status !== 'active') invalid()
  const result = await tx.identity.updateMany({
    where: { ...where, userId },
    data: { passwordHash, recoveryHash: digest(recoveryCode) },
  })
  if (result.count !== 1) invalid()
  const active = { appId, userId, revokedAt: null }
  const sessions = await tx.$queryRaw<
    { id: string }[]
  >`SELECT id FROM UserSession WHERE appId=${appId} AND userId=${userId} AND revokedAt IS NULL FOR UPDATE`
  await tx.userSession.updateMany({ where: active, data: { revokedAt: new Date() } })
  return { recoveryCode, sessions }
}
