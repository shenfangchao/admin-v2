import { Prisma } from '@prisma/client'
import { validLeaderboardKey } from './business/services/leaderboard-definitions.js'
import { normalize, textField, updateUser, type Body, type Tx } from './accounts.js'
import { hashPassword } from './auth.js'
import { FormError } from './catalog.js'
import { upload } from './media.js'

export async function profileDetails(tx: Tx, appId: string, id: string, body: Body) {
  const data: Prisma.UserUncheckedUpdateManyInput = {}
  if (body.externalId !== undefined) data.externalId = textField(body.externalId, 128, true) || null
  if (body.attributes !== undefined) {
    let attrs
    try {
      attrs = JSON.parse(textField(body.attributes, 8000))
    } catch {
      throw new FormError(422, '扩展资料 JSON 无效')
    }
    if (!attrs || typeof attrs !== 'object' || Array.isArray(attrs))
      throw new FormError(422, '扩展资料须为 JSON 对象')
    data.attributes = attrs
  }
  if (body.gender !== undefined) data.gender = textField(body.gender, 32, true) || null
  if (body.locale !== undefined) data.locale = textField(body.locale, 24, true) || null
  if (body.sortOrder !== undefined) {
    const value = textField(body.sortOrder, 9, true)
    if (value && !/^\d+$/.test(value)) throw new FormError(422, '排序请填写非负整数')
    data.sortOrder = value ? Number(value) : null
  }
  if (body.birthDate !== undefined) {
    const value = textField(body.birthDate, 10, true)
    const date = new Date(value)
    if (
      value &&
      (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value || date > new Date())
    )
      throw new FormError(422, '生日无效')
    data.birthDate = value ? date : null
  }
  if (Array.isArray(body.pictures)) throw new FormError(422, '只能上传一张头像')
  const hasAvatar = Buffer.isBuffer(body.pictures) && body.pictures.length > 0
  if (hasAvatar) {
    await changeAvatar(tx, appId, id, { file: body.pictures })
  } else if (body.avatarId !== undefined) await updateUser(tx, appId, id, { avatarId: body.avatarId })
  if (body.avatarUrl !== undefined && !body.avatarId && !hasAvatar) {
    const url = textField(body.avatarUrl, 1000, true)
    if (url && (!URL.canParse(url) || new URL(url).protocol !== 'https:'))
      throw new FormError(422, '头像地址必须使用 HTTPS')
    data.avatarUrl = url || null
    data.avatarId = null
  }
  if (Object.keys(data).length) await tx.user.update({ where: { appId_id: { appId, id } }, data })
}

export async function changeAvatar(tx: Tx, appId: string, id: string, body: Body) {
  const image = await upload(tx, appId, id, body.file, 'image', 'avatar')
  await updateUser(tx, appId, id, { avatarId: image.id })
  return { action: 'avatar', id, mediaId: image.id }
}

export async function resetPassword(tx: Tx, appId: string, id: string, body: Body) {
  const password = body.newPassword
  if (
    typeof password !== 'string' ||
    password.trim().length < 8 ||
    password.length > 128 ||
    password !== body.repeatPassword
  )
    throw new FormError(422, '两次密码必须一致，长度为 8 至 128 个字符')
  const provider = textField(body.provider, 16)
  if (!['email', 'phone'].includes(provider)) throw new FormError(422, '请选择邮箱或手机登录身份')
  const result = await tx.identity.updateMany({
    where: { appId, userId: id, provider },
    data: { passwordHash: await hashPassword(password), recoveryHash: null },
  })
  if (!result.count) throw new FormError(404, '该登录身份不存在')
  await tx.userSession.updateMany({
    where: { appId, userId: id, revokedAt: null },
    data: { revokedAt: new Date() },
  })
  await tx.user.update({ where: { appId_id: { appId, id } }, data: { updatedAt: new Date() } })
  return { action: 'resetPassword', id, provider }
}

export async function setBalance(tx: Tx, appId: string, userId: string, body: Body) {
  const value = textField(body.balance, 19)
  if (!/^\d{1,16}(\.\d{1,2})?$/.test(value)) throw new FormError(422, '余额应为非负数，最多两位小数')
  const currency = 'COIN'
  const key = { appId, userId, currency }
  const balance = new Prisma.Decimal(value)
  const note = textField(body.note, 300)
  const wallet = await tx.wallet.upsert({ where: { appId_userId_currency: key }, create: key, update: {} })
  const before = wallet.balance
  if (before.toString() !== body.previousBalance) throw new FormError(409, '余额已变化，请刷新后重试')
  const amount = balance.minus(before)
  if (amount.isZero()) throw new FormError(422, '余额没有变化')
  const changed = await tx.wallet.updateMany({ where: { ...key, balance: before }, data: { balance } })
  if (!changed.count) throw new FormError(409, '余额已变化，请刷新后重试')
  const entry = await tx.walletTransaction.create({
    data: { ...key, amount, balanceAfter: balance, type: 'admin_adjustment', note, metadata: {} },
  })
  return {
    action: 'balance',
    id: userId,
    entryId: entry.id,
    before: before.toString(),
    after: balance.toString(),
  }
}

export async function changeIdentity(tx: Tx, appId: string, userId: string, body: Body) {
  const provider = textField(body.provider, 16)
  if (!['email', 'phone'].includes(provider)) throw new FormError(422, '只能修改邮箱或手机号')
  const subject = normalize(provider, body.subject)
  const where = { appId_userId_provider: { appId, userId, provider } }
  const old = await tx.identity.findUnique({ where })
  if (old?.subject === subject) throw new FormError(422, '登录账号没有变化')
  if (old) await tx.identity.update({ where, data: { subject, recoveryHash: null } })
  else {
    if (
      typeof body.newPassword !== 'string' ||
      body.newPassword.trim().length < 8 ||
      body.newPassword.length > 128
    )
      throw new FormError(422, '绑定新账号需要设置 8 至 128 位密码')
    await tx.identity.deleteMany({ where: { appId, userId, provider: 'guest' } })
    await tx.identity.create({
      data: { appId, userId, provider, subject, passwordHash: await hashPassword(body.newPassword) },
    })
  }
  await tx.challenge.deleteMany({
    where: { appId, subject: { in: old ? [old.subject, subject] : [subject] } },
  })
  await tx.userSession.updateMany({
    where: { appId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  })
  await tx.user.update({ where: { appId_id: { appId, id: userId } }, data: { updatedAt: new Date() } })
  return { action: 'identity', provider, id: userId }
}

export async function correctScore(tx: Tx, appId: string, id: string, body: Body) {
  const key = textField(body.gameKey, 64)
  if (!validLeaderboardKey(key)) throw new FormError(422, '排行榜标识无效')
  await tx.leaderboard.findFirstOrThrow({ where: { appId, key, source: 'score' } })
  const input = textField(body.score, 10, true)
  if (input && (!/^\d+$/.test(input) || Number(input) > 2147483647)) throw new FormError(422, '分数超出范围')
  const path = '$."' + key + '"'
  const expression = input
    ? Prisma.sql`JSON_SET(COALESCE(game_scores,JSON_OBJECT()),${path},CAST(${Number(input)} AS UNSIGNED))`
    : Prisma.sql`JSON_REMOVE(COALESCE(game_scores,JSON_OBJECT()),${path})`
  await tx.$executeRaw(
    Prisma.sql`UPDATE User SET game_scores=${expression}, updatedAt=NOW(3) WHERE id=${id} AND appId=${appId}`,
  )
  return { action: 'score', id, key, score: input || null }
}
