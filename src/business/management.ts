import { readOptions } from '../module-options.js'
import { pushFormDefaults } from '../config.js'
import { saveSettingFields } from '../settings-fields.js'
import { framePricing } from './services/shop-terms.js'
import { roomOptions } from './services/room-live.js'
import { rtcCredentials } from './services/video-settings.js'
import { attachments } from '../admin-media.js'
import { Grid, contains, matchingKeys, statusNames, newest } from '../grid.js'
import {
  normalizeTagCatalog,
  tagCatalogSettingKeys,
  usedTagsForKind,
  topicNames,
} from './services/tag-catalog.js'
import { randomUUID } from 'node:crypto'
import { Ajv } from 'ajv'
import { Prisma } from '@prisma/client'
import { textField, type Tx, type Body } from '../accounts.js'
import { FormError } from '../catalog.js'
import { placeInput } from './routes/places.js'
import { parseRule, checkPlaces } from './routes/place-actions.js'
import { feeItems } from './services/business-fees.js'
import { validLeaderboardKey } from './services/leaderboard-definitions.js'
import { templates } from './services/push-events.js'
import { seal, transport, validateKey } from './services/apns.js'

export const businessSections: Record<string, string> = {
  wallet: '充值与账本',
  shop: '商品与道具',
  fees: '业务收费',

  games: '排行榜',
  places: '地点与清单',
  social: '用户关系',
  direct: '私信会话',
  groups: '聊天群组',
  rooms: '语聊房间',
  calls: '视频通话',
  feeds: '动态管理',
  activities: '活动管理',
  content: '内容管理',
  records: '记录与预算',
  bottles: '漂流瓶',
  push: '推送任务与 APNs 配置',
  realtime: '实时消息',
}
const catalogs = { rooms: 'room', feeds: 'discover', content: 'video' } as const
export const kinds: Record<string, Prisma.StringFilter> = {
  places: { equals: 'geo_place' },
  activities: { in: ['event', 'activity'] },
  feeds: { notIn: ['geo_place', 'event', 'activity'] },
}
export function commentScope(key: string): Prisma.CommentWhereInput {
  if (key === 'content') return { contentIdRelation: { kind: { not: 'geo_note' } } }
  if (key === 'places')
    return {
      OR: [{ contentIdRelation: { kind: 'geo_note' } }, { discoverItemIdRelation: { kind: 'geo_place' } }],
    }
  return { discoverItemIdRelation: { kind: kinds[key] } }
}
export async function businessData(db: Tx, appId: string, key: string, grid: Grid, manager: boolean) {
  const kind = catalogs[key as keyof typeof catalogs]
  const catalog = kind
    ? await db.appSetting.findFirst({ where: { appId, key: tagCatalogSettingKeys[kind] } })
    : null
  const extras: Record<string, unknown> = { catalog }
  if (['places', 'feeds', 'activities', 'content'].includes(key)) {
    const child = grid.child('comments', '评论内容或编号')
    const visibility = manager ? child.filter({ visible: '正常', hidden: '已隐藏' }) : 'visible'
    const base = {
      appId,
      deletedAt: visibility === 'hidden' ? { not: null } : visibility === 'visible' ? null : undefined,
      AND: [commentScope(key)],
    }
    const term = contains(child.q)
    const where = {
      ...base,
      OR: child.q
        ? [
            { id: term },
            { body: term },
            { authorIdRelation: { displayName: term } },
            { authorId: term },
            { contentId: term },
            { discoverItemId: term },
          ]
        : undefined,
    }
    const range = child.range(await db.comment.count({ where }))
    extras.comments = await db.comment.findMany({
      where,
      ...range,
      orderBy: newest,
      select: {
        id: true,
        body: true,
        updatedAt: true,
        createdAt: true,
        deletedAt: true,
        authorIdRelation: { select: { displayName: true } },
        contentIdRelation: {
          select: { title: true, placeNote: { select: { place: { select: { title: true } } } } },
        },
        discoverItemIdRelation: { select: { title: true } },
        authorId: true,
        contentId: true,
        discoverItemId: true,
      },
    })
  }
  if (key === 'wallet') {
    const child = grid.child('orders', '交易号、商品编号或状态')
    const base = { appId }
    const term = contains(child.q)
    const states = await db.paymentAttempt.groupBy({
      by: ['status'],
      where: base,
      orderBy: { status: 'asc' },
    })
    const status = child.states(states)
    const where = {
      ...base,
      status,
      OR: child.q
        ? [
            { transactionId: term },
            { productId: term },
            { status: term },
            { status: { in: matchingKeys(statusNames, child.q) } },
          ]
        : undefined,
    }
    const range = child.range(await db.paymentAttempt.count({ where }))
    extras.orders = await db.paymentAttempt.findMany({
      where,
      ...range,
      orderBy: [{ updatedAt: 'desc' }, { transactionId: 'desc' }],
    })
  }
  if (key === 'shop') {
    const child = grid.child('orders', '订单编号、商品编号或名称')
    const base = { appId }
    const term = contains(child.q)
    const where = {
      ...base,
      OR: child.q ? [{ id: term }, { productId: term }, { productName: term }] : undefined,
    }
    const range = child.range(await db.shopOrder.count({ where }))
    extras.orders = await db.shopOrder.findMany({ where, ...range, orderBy: newest })
  }
  if (key === 'shop') {
    const child = grid.child('inventory', '道具名称或用户 ID')
    const base = { appId }
    const term = contains(child.q)
    const where = { ...base, OR: child.q ? [{ id: term }, { userId: term }, { name: term }] : undefined }
    const range = child.range(await db.inventoryItem.count({ where }))
    extras.inventory = await db.inventoryItem.findMany({
      where,
      ...range,
      orderBy: [{ acquiredAt: 'desc' }, { id: 'desc' }],
    })
  }
  if (key === 'push') {
    const child = grid.child('devices', '用户 ID、环境或权限')
    const base = { appId }
    const term = contains(child.q)
    const flag = child.filter({ on: '已绑定', off: '已停用' })
    const where = {
      ...base,
      enabled: flag ? flag === 'on' : undefined,
      OR: child.q ? [{ userId: term }, { environment: term }, { permission: term }] : undefined,
    }
    const range = child.range(await db.pushDevice.count({ where }))
    extras.devices = await db.pushDevice.findMany({
      where,
      ...range,
      orderBy: [{ registeredAt: 'desc' }, { id: 'desc' }],
      select: { id: true, userId: true, enabled: true, environment: true, permission: true },
    })
  }
  if (key === 'records') {
    const child = grid.child('schemas', '记录类型或版本')
    const base = { appId, resourceGroup: 'record' }
    const term = contains(child.q)
    const number = Number(child.q)
    const where = {
      ...base,
      OR: child.q
        ? [
            { id: term },
            { kind: term },
            ...(Number.isSafeInteger(number) && Math.abs(number) <= 2147483647 ? [{ version: number }] : []),
          ]
        : undefined,
    }
    const range = child.range(await db.resourceSchema.count({ where }))
    extras.schemas = await db.resourceSchema.findMany({ where, ...range, orderBy: newest })
  }
  switch (key) {
    case 'wallet': {
      const base = { appId }
      const term = contains(grid.q)
      const where = {
        ...base,
        OR: grid.q
          ? [
              { id: term },
              { type: term },
              { userId: term },
              { referenceId: term },
              ...(/^-?\d{1,16}(\.\d{1,2})?$/.test(grid.q)
                ? [{ amount: grid.q }, { balanceAfter: grid.q }]
                : []),
            ]
          : undefined,
      }
      const range = grid.range(await db.walletTransaction.count({ where }))
      const rows = await db.walletTransaction.findMany({ where, ...range, orderBy: newest })
      return {
        ...extras,
        rows,
        products: await db.storeProduct.findMany({ where: { appId }, orderBy: { sortOrder: 'asc' } }),
        settings: await db.appSetting.findMany({
          where: { appId, key: { in: ['wallet_rewards', 'apple_iap'] } },
        }),
      }
    }
    case 'shop': {
      const base = { appId }
      const term = contains(grid.q)
      const flag = grid.filter({ on: '已启用', off: '已停用' })
      const where = {
        ...base,
        active: flag ? flag === 'on' : undefined,
        OR: grid.q
          ? [
              { id: term },
              { name: term },
              { code: term },
              { type: term },
              ...(/^\d{1,16}(\.\d{1,2})?$/.test(grid.q) ? [{ price: grid.q }] : []),
            ]
          : undefined,
      }
      const range = grid.range(await db.catalogProduct.count({ where }))
      const rows = await db.catalogProduct.findMany({ where, ...range, orderBy: newest })
      return { ...extras, rows }
    }
    case 'games': {
      const base = { appId }
      const term = contains(grid.q)
      const flag = grid.filter({ on: '已启用', off: '已停用' })
      const number = Number(grid.q)
      const where = {
        ...base,
        active: flag ? flag === 'on' : undefined,
        OR: grid.q
          ? [
              { id: term },
              { key: term },
              { name: term },
              { source: term },
              ...(Number.isSafeInteger(number) && Math.abs(number) <= 2147483647
                ? [{ sortOrder: number }]
                : []),
            ]
          : undefined,
      }
      const range = grid.range(await db.leaderboard.count({ where }))
      const rows = await db.leaderboard.findMany({ where, ...range, orderBy: newest })
      return { ...extras, rows }
    }
    case 'places':
    case 'feeds':
    case 'activities': {
      const base = { appId, kind: kinds[key], deletedAt: null }
      const term = contains(grid.q)
      const states = await db.discoverItem.groupBy({
        by: ['status'],
        where: base,
        orderBy: { status: 'asc' },
      })
      const status = grid.states(states)
      const where = {
        ...base,
        status,
        OR: grid.q
          ? [
              { id: term },
              { title: term },
              { ownerId: term },
              { ownerIdRelation: { displayName: term } },
              { kind: term },
              { section: term },
              { subtitle: term },
              { locationAddress: term },
              { status: term },
              { status: { in: matchingKeys(statusNames, grid.q) } },
            ]
          : undefined,
      }
      const range = grid.range(await db.discoverItem.count({ where }))
      const rows = await db.discoverItem.findMany({
        where,
        ...range,
        orderBy: newest,
        include: {
          ownerIdRelation: { select: { displayName: true } },
          discoverMediaByDiscoverItemId: { orderBy: { sortOrder: 'asc' }, select: { mediaId: true } },
        },
      })
      return {
        ...extras,
        rows,
        reset:
          key === 'places' ? await db.appSetting.findFirst({ where: { appId, key: 'place_reset' } }) : null,
      }
    }
    case 'content': {
      const base = { appId, deletedAt: null, kind: { not: 'geo_note' } }
      const term = contains(grid.q)
      const states = await db.content.groupBy({ by: ['status'], where: base, orderBy: { status: 'asc' } })
      const status = grid.states(states)
      const where = {
        ...base,
        status,
        OR: grid.q
          ? [
              { id: term },
              { title: term },
              { authorId: term },
              { authorIdRelation: { displayName: term } },
              { kind: term },
              { status: term },
              { status: { in: matchingKeys(statusNames, grid.q) } },
            ]
          : undefined,
      }
      const range = grid.range(await db.content.count({ where }))
      const rows = await db.content.findMany({
        where,
        ...range,
        orderBy: newest,
        include: {
          authorIdRelation: { select: { displayName: true } },
          contentMediaByContentId: {
            orderBy: { sortOrder: 'asc' },
            select: { mediaId: true, mediaIdRelation: { select: { mime: true } } },
          },
        },
      })
      return { ...extras, rows }
    }
    case 'direct': {
      grid.placeholder = '私信双方、会话名称或编号'
      const base = { appId }
      const term = contains(grid.q)
      const where = {
        ...base,
        OR: grid.q
          ? [
              { id: term },
              { type: term },
              { title: term },
              {
                conversationMemberByConversationId: {
                  some: { appId, userIdRelation: { appId, displayName: term } },
                },
              },
            ]
          : undefined,
      }
      const range = grid.range(await db.conversation.count({ where }))
      const rows = await db.conversation.findMany({
        include: {
          conversationMemberByConversationId: {
            where: { appId, userIdRelation: { appId } },
            orderBy: { joinedAt: 'asc' },
            select: { userIdRelation: { select: { displayName: true } } },
          },
        },
        where,
        ...range,
        orderBy: newest,
      })
      return { ...extras, rows }
    }
    case 'groups': {
      const base = { appId }
      const term = contains(grid.q)
      const states = await db.chatGroup.groupBy({ by: ['status'], where: base, orderBy: { status: 'asc' } })
      const status = grid.states(states)
      const number = Number(grid.q)
      const where = {
        ...base,
        status,
        OR: grid.q
          ? [
              { id: term },
              { name: term },
              { members: { some: { user: { appId, displayName: term } } } },
              { status: term },
              { status: { in: matchingKeys(statusNames, grid.q) } },
              ...(Number.isSafeInteger(number) && Math.abs(number) <= 2147483647
                ? [{ lastSeq: number }]
                : []),
            ]
          : undefined,
      }
      const range = grid.range(await db.chatGroup.count({ where }))
      const rows = await db.chatGroup.findMany({
        include: {
          members: {
            where: { user: { appId } },
            orderBy: { joinedAt: 'asc' },
            select: { joinedAt: true, user: { select: { displayName: true } } },
          },
        },
        where,
        ...range,
        orderBy: newest,
      })
      return { ...extras, rows }
    }
    case 'rooms': {
      const base = { appId }
      const term = contains(grid.q)
      const states = await db.room.groupBy({ by: ['status'], where: base, orderBy: { status: 'asc' } })
      const status = grid.states(states)
      const where = {
        ...base,
        status,
        OR: grid.q
          ? [
              { id: term },
              { name: term },
              { hostId: term },
              { hostIdRelation: { displayName: term } },
              { topic: term },
              { status: term },
              { status: { in: matchingKeys(statusNames, grid.q) } },
            ]
          : undefined,
      }
      const range = grid.range(await db.room.count({ where }))
      const rows = await db.room.findMany({ where, ...range, orderBy: newest })
      return { ...extras, rows, roomRuntime: await roomOptions(db, appId), rtcReady: rtcCredentials().ready }
    }
    case 'bottles': {
      const pickers = grid.q
        ? await db.user.findMany({ where: { appId, displayName: contains(grid.q) }, select: { id: true } })
        : []
      const base = { appId }
      const term = contains(grid.q)
      const states = await db.driftBottle.groupBy({ by: ['status'], where: base, orderBy: { status: 'asc' } })
      const status = grid.states(states)
      const where = {
        ...base,
        status,
        OR: grid.q
          ? [
              { id: term },
              { userId: term },
              { pickerId: term },
              { body: term },
              { user: { displayName: term } },
              { pickerId: { in: pickers.map((u) => u.id) } },
              { status: term },
              { status: { in: matchingKeys(statusNames, grid.q) } },
            ]
          : undefined,
      }
      const range = grid.range(await db.driftBottle.count({ where }))
      const rows = await db.driftBottle.findMany({ where, ...range, orderBy: newest })
      return {
        ...extras,
        rows,
        limits: await db.appSetting.findFirst({ where: { appId, key: 'bottle_rules' } }),
      }
    }
    case 'records': {
      const base = { appId, deletedAt: null }
      const term = contains(grid.q)
      const where = {
        ...base,
        OR: grid.q
          ? [{ id: term }, { userId: term }, { title: term }, { recordType: term }, { visibility: term }]
          : undefined,
      }
      const range = grid.range(await db.userRecord.count({ where }))
      const rows = await db.userRecord.findMany({ where, ...range, orderBy: newest })
      return {
        ...extras,
        rows,
        totals: await db.expense.groupBy({
          where: { appId, deletedAt: null },
          by: ['currency'],
          _sum: { amount: true },
        }),
      }
    }
    case 'push': {
      const base = { appId }
      const term = contains(grid.q)
      const states = await db.pushJob.groupBy({ by: ['status'], where: base, orderBy: { status: 'asc' } })
      const status = grid.states(states)
      const number = Number(grid.q)
      const where = {
        ...base,
        status,
        OR: grid.q
          ? [
              { id: term },
              { eventType: term },
              { userId: term },
              { status: term },
              { status: { in: matchingKeys(statusNames, grid.q) } },
              ...(Number.isSafeInteger(number) && Math.abs(number) <= 2147483647
                ? [{ attempts: number }]
                : []),
            ]
          : undefined,
      }
      const range = grid.range(await db.pushJob.count({ where }))
      const rows = await db.pushJob.findMany({ where, ...range, orderBy: newest })
      return {
        ...extras,
        rows,
        pushDefaults: pushFormDefaults(appId),
        mode: transport(),
        hasPushKey: Boolean(await db.pushConfig.count({ where: { appId, secret: { not: null } } })),
        canEncryptPush: Buffer.from(process.env.PUSH_ENCRYPTION_KEY ?? '', 'base64').length === 32,
        config: await db.pushConfig.findUnique({
          where: { appId },
          select: {
            enabled: true,
            transport: true,
            bundleId: true,
            keyId: true,
            teamId: true,
            sandbox: true,
            production: true,
          },
        }),
      }
    }
  }
  throw new FormError(404, '管理模块不存在')
}

function amount(value: unknown, min = 1) {
  const number = Number(textField(value, 12))
  if (!Number.isSafeInteger(number) || number < min || number > 100000000)
    throw new FormError(422, '金额或数量超出范围')
  return number
}
function parse(value: unknown) {
  try {
    return JSON.parse(textField(value, 8000))
  } catch {
    throw new FormError(422, '请填写有效 JSON')
  }
}

export async function businessChange(tx: Tx, appId: string, key: string, action: string, body: Body) {
  const id = textField(body.id, 191, true)
  const name = textField(body.name, 100, true)
  const enabled = body.enabled === 'on'
  if (key === 'rooms' && action === 'roomRuntime') {
    const practice = textField(body.practice, 12)
    if (!['always', 'empty', 'off'].includes(practice)) throw new FormError(422, '练习房入口规则无效')
    const rtcEnabled = body.rtcEnabled === 'on'
    const old = await roomOptions(tx, appId)
    if (body.runtimeVersion !== old.version) throw new FormError(409, '配置已修改，请刷新后重试')
    if (rtcEnabled) {
      if (!rtcCredentials().ready) throw new FormError(422, '请先配置服务端声网凭证')
      if (!old.rtcEnabled && body.confirmCoHost !== 'on') throw new FormError(422, '请确认声网已开启联合主持人鉴权')
      if (!(await readOptions(tx, appId)).limit) throw new FormError(422, '请先配置该应用的麦位上限')
    }
    await saveSettingFields(tx, appId, 'room_runtime', { practice, rtcEnabled })
    return { action, practice, rtcEnabled }
  }
  if (action === 'tags' && Object.hasOwn(catalogs, key)) {
    const kind = catalogs[key as keyof typeof catalogs]
    const catalog = normalizeTagCatalog(parse(body.catalog))
    const topics = topicNames(catalog)
    const used = await usedTagsForKind(appId, kind)
    if (used.some((tag) => !topics.has(tag))) throw new FormError(409, '不能移除使用中的标签')
    await saveSettingFields(tx, appId, tagCatalogSettingKeys[kind], catalog as unknown as Prisma.InputJsonObject)
    return { action, id: key }
  }
  if (action === 'hideComment' && ['places', 'content', 'feeds', 'activities'].includes(key)) {
    const result = await tx.comment.updateMany({
      where: { id, appId, deletedAt: null, ...commentScope(key) },
      data: { deletedAt: new Date() },
    })
    if (!result.count) throw new FormError(409, '评论已变化')
    const comment = await tx.comment.findFirstOrThrow({ where: { id, appId } })
    if (comment.contentId)
      await tx.content.updateMany({
        where: { id: comment.contentId, appId, commentCount: { gt: 0 } },
        data: { commentCount: { decrement: 1 } },
      })
    if (comment.discoverItemId)
      await tx.discoverItem.updateMany({
        where: { id: comment.discoverItemId, appId, commentCount: { gt: 0 } },
        data: { commentCount: { decrement: 1 } },
      })
    return { action, id }
  }
  if (key === 'places' && ['listStatus', 'noteStatus'].includes(action)) {
    const status = enabled ? 'published' : 'hidden'
    const result =
      action === 'noteStatus'
        ? await tx.content.updateMany({
            where: { appId, id, kind: 'geo_note', deletedAt: null },
            data: { status },
          })
        : await tx.placeList.updateMany({ where: { id, appId }, data: { status } })
    if (!result.count) throw new FormError(404, '记录不存在')
    return { action, id }
  }
  if (key === 'bottles' && action === 'limits') {
    const timezone = textField(body.timezone, 60)
    try {
      new Intl.DateTimeFormat('en', { timeZone: timezone })
    } catch {
      throw new FormError(422, '时区无效')
    }
    const throwLimit = amount(body.throwLimit),
      pickLimit = amount(body.pickLimit),
      maxLength = amount(body.maxLength)
    if (throwLimit > 100000 || pickLimit > 100000 || maxLength > 5000)
      throw new FormError(422, '次数或字数超限')
    await saveSettingFields(tx, appId, 'bottle_rules', { timezone, throwLimit, pickLimit, maxLength })
    return { action, id }
  }
  if (key === 'wallet' && action === 'refund') {
    const order = await tx.purchaseTransaction.findFirstOrThrow({
      where: { appId, transactionId: textField(body.transactionId, 191) },
    })
    const { userId, amountGranted, transactionId } = order
    const note = textField(body.note, 300)
    await tx.$queryRaw`SELECT id FROM User WHERE appId=${appId} AND id=${userId} FOR UPDATE`
    const changed = await tx.purchaseTransaction.updateMany({
      where: { id: order.id, appId, status: 'completed' },
      data: { status: 'refunded' },
    })
    if (!changed.count) throw new FormError(409, '该订单已冲正或不可操作')
    const currency = 'COIN'
    const debit = await tx.wallet.updateMany({
      where: { appId, userId, currency, balance: { gte: amountGranted } },
      data: { balance: { decrement: amountGranted } },
    })
    if (!debit.count) throw new FormError(409, '可冲正余额不足，请核对账本')
    const wallet = await tx.wallet.findUniqueOrThrow({
      where: { appId_userId_currency: { appId, userId, currency } },
    })
    await tx.walletTransaction.create({
      data: {
        appId,
        userId,
        currency,
        amount: amountGranted.negated(),
        balanceAfter: wallet.balance,
        type: 'refund',
        referenceType: 'purchase',
        referenceId: order.id,
        note,
        metadata: { transactionId },
      },
    })
    await tx.paymentAttempt.updateMany({ where: { appId, transactionId }, data: { status: 'refunded' } })
    return { action, id: transactionId }
  }
  if (key === 'wallet' && action === 'product') {
    const productId = textField(body.code, 191)
    const price = textField(body.price, 12)
    if (!/^\d+(\.\d{1,2})?$/.test(price) || Number(price) <= 0) throw new FormError(422, '价格格式错误')
    const data = { name: textField(name, 100), price, active: enabled }
    await tx.storeProduct.upsert({
      where: { appId_productId: { appId, productId } },
      create: {
        ...data,
        appId,
        productId,
        priceCurrency: 'USD',
        grantAmount: amount(body.grant),
        grantCurrency: 'COIN',
        attributes: {},
      },
      update: data,
    })
    return { action, id: productId }
  }
  if (key === 'wallet' && action === 'payment') {
    const bundleId = textField(body.bundleId, 191, !enabled)
    if (enabled && !/^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/.test(bundleId))
      throw new FormError(422, 'Bundle ID 无效')
    await saveSettingFields(tx, appId, 'apple_iap', { enabled, bundleId, allowSandbox: body.sandbox === 'on' })
  } else if (key === 'wallet' && action === 'rewards') {
    await saveSettingFields(tx, appId, 'wallet_rewards', {
      dailyCheckInReward: amount(body.daily),
      referralReward: amount(body.referral),
    })
  } else if (key === 'fees' && action === 'fee') {
    const item = feeItems.find((row) => row.type === body.businessType)
    if (!item) throw new FormError(422, '收费项目无效')
    const businessType = item.type
    const period = textField(body.period, 12)
    if (!['daily', 'monthly', 'lifetime'].includes(period)) throw new FormError(422, '周期无效')
    const data = {
      enabled,
      price: amount(body.price, enabled ? 1 : 0),
      freeLimit: amount(body.freeLimit, 0),
      period,
    }
    await tx.businessFee.upsert({
      where: { appId_businessType: { appId, businessType } },
      create: { appId, businessType, name: item.name, description: '', ...data },
      update: data,
    })
    return { action, id: businessType, ...data }
  } else if (key === 'shop' && action === 'goods') {
    const type = textField(body.type, 32)
    if (!['avatar_frame', 'direct_gift', 'room_gift'].includes(type)) throw new FormError(422, '商品类型无效')
    await tx.catalogProduct.create({
      data: {
        appId,
        name: textField(name, 100),
        type,
        ...(type === 'avatar_frame' ? framePricing(body, {}, null) : { price: amount(body.price), attributes: {} }),
        imageUrl:
          (await attachments(tx, appId, body, null, 'image'))[0]?.publicUrl || textField(body.imageUrl, 1000),
        code: textField(body.code, 100),
      },
    })
  } else if (key === 'games' && action === 'board') {
    const code = textField(body.code, 64)
    if (!validLeaderboardKey(code)) throw new FormError(422, '排行榜标识无效')
    await tx.leaderboard.create({
      data: {
        appId,
        name: textField(name, 100),
        key: code,
        source: body.source === 'wallet' ? 'wallet' : 'score',
        currency: body.source === 'wallet' ? 'COIN' : null,
      },
    })
  } else if (key === 'places' && action === 'place') {
    const fields = placeInput({
      ...body,
      lat: Number(body.lat),
      lng: Number(body.lng),
      sortOrder: 0,
      rating: 0,
      status: 'published',
      starter: body.starter === 'on',
      interestIds: textField(body.tags, 1000, true)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    })
    const files = await attachments(tx, appId, body, null, 'image', true)
    await tx.discoverItem.create({
      data: {
        ...fields,
        appId,
        kind: 'geo_place',
        publishedAt: new Date(),
        coverUrl: files[0]?.publicUrl,
        discoverMediaByDiscoverItemId: {
          create: files.map((file, sortOrder) => ({ appId, mediaId: file.id, sortOrder })),
        },
      },
    })
  } else if (key === 'places' && action === 'resetRule') {
    const rule = parseRule(parse(body.rule))
    await checkPlaces(tx, appId, rule)
    await saveSettingFields(tx, appId, 'place_reset', rule)
  } else if (key === 'records' && action === 'schema') {
    const schema = parse(body.schema)
    if (
      !schema ||
      typeof schema !== 'object' ||
      Array.isArray(schema) ||
      !new Ajv({ strict: false }).validateSchema(schema)
    )
      throw new FormError(422, 'Schema 无效')
    await tx.resourceSchema.create({
      data: {
        appId,
        kind: textField(body.code, 64),
        resourceGroup: 'record',
        version: amount(body.schemaVersion),
        schema,
      },
    })
  } else if (key === 'push' && action === 'push') {
    const mode = transport()
    if (enabled && mode === 'off') throw new FormError(422, '请先配置推送通道')
    const old = await tx.pushConfig.findUnique({ where: { appId } })
    const bundleId = textField(body.bundleId, 191, mode !== 'apns'),
      teamId = textField(body.teamId, 10, true),
      keyId = textField(body.keyId, 10, true)
    let secret = old?.secret ?? null
    if (body.privateKey) {
      if (mode !== 'apns') throw new FormError(422, '请先配置 APNs 传输通道')
      const privateKey = textField(body.privateKey, 4096)
      validateKey(privateKey)
      secret = seal(privateKey, appId + ':apns')
    }
    if (mode === 'apns' && secret && !body.privateKey && (old?.teamId !== teamId || old?.keyId !== keyId))
      throw new FormError(422, '更换 Team ID 或 Key ID 时请重新上传对应私钥')
    if (mode === 'apns' && (enabled || body.privateKey)) {
      if (!secret || !/^[A-Z0-9]{10}$/.test(teamId) || !/^[A-Z0-9]{10}$/.test(keyId))
        throw new FormError(422, '请上传 .p8 并填写正确的 Team ID 和 Key ID')
      if (!/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/.test(bundleId))
        throw new FormError(422, 'Bundle ID 格式无效')
      if (enabled && body.sandbox !== 'on' && body.production !== 'on')
        throw new FormError(422, '请至少选择一个推送环境')
    }
    const data = {
      enabled,
      transport: mode,
      teamId,
      keyId,
      bundleId,
      secret,
      sandbox: body.sandbox === 'on',
      production: body.production === 'on',
      revision: randomUUID(),
    }
    const events = mode === 'apns' ? { selected: Object.keys(templates) } : {}
    await tx.pushConfig.upsert({ where: { appId }, create: { appId, ...data, events }, update: data })
  } else if (action === 'toggle' && id) {
    const where = { appId, id }
    let count = 0
    if (key === 'shop')
      count = (await tx.catalogProduct.updateMany({ where, data: { active: enabled } })).count
    if (key === 'games') count = (await tx.leaderboard.updateMany({ where, data: { active: enabled } })).count
    if (key === 'groups')
      count = (await tx.chatGroup.updateMany({ where, data: { status: enabled ? 'active' : 'disabled' } }))
        .count
    const status = enabled ? 'published' : 'draft'
    if (key === 'content')
      count = (
        await tx.content.updateMany({ where: { ...where, kind: { not: 'geo_note' } }, data: { status } })
      ).count
    if (kinds[key])
      count = (await tx.discoverItem.updateMany({ where: { ...where, kind: kinds[key] }, data: { status } }))
        .count
    if (!count) throw new FormError(404, '数据不存在')
  } else throw new FormError(422, '无效操作')
  return { action, id }
}
