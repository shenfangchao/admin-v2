import { roomKind, roomSettings } from './business/services/mine-party.js'
import { readOptions } from './module-options.js'
import { framePricing } from './business/services/shop-terms.js'
import { Prisma } from '@prisma/client'
import { textField, type Body, type Tx } from './accounts.js'
import { attachments } from './admin-media.js'
import { digest } from './auth.js'
import { commentScope, kinds } from './business/management.js'
import { placeFilter, placeInput } from './business/routes/places.js'
import { validateAttributes } from './business/services/schema-validator.js'
import { FormError } from './catalog.js'
import { upload } from './media.js'
import { releaseObjects } from './oss.js'

function stale(): never {
  throw new FormError(409, '记录已变化或不可用，请刷新后重试')
}

function updated(result: { count: number }) {
  if (result.count !== 1) stale()
}

function integer(input: unknown, min = 0, max = 2147483647) {
  const value = Number(textField(input, 12))
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new FormError(422, '请检查数值范围')
  return value
}

function json(value: Prisma.JsonValue) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value
  return {}
}

export function mediaVersion(row: { hash: string; attributes: Prisma.JsonValue }) {
  return digest(JSON.stringify([row.hash, json(row.attributes).adminLabel]))
}

async function editMedia(tx: Tx, appId: string, id: string, body: Body, rule: string) {
  await tx.$queryRaw`SELECT id FROM Media WHERE appId=${appId} AND id=${id} FOR UPDATE`
  const row = await tx.media.findFirst({ where: { appId, id, status: 'active', deletedAt: null } })
  if (!row || mediaVersion(row) !== body.editVersion) stale()
  const data: Prisma.MediaUncheckedUpdateManyInput = {
    attributes: { ...json(row.attributes), adminLabel: textField(body.adminLabel, 120, true) },
  }
  const replace = Buffer.isBuffer(body.file) && body.file.length > 0
  if (replace) {
    if (!row.shared || row.ownerId || body.confirmReplace !== 'on')
      throw new FormError(422, '仅允许确认后替换共享媒体')
    // 复用上传校验和存储去重，业务引用仍指向原媒体编号。
    const file = await upload(tx, appId, null, body.file, rule, row.category)
    if (file.mime !== row.mime) throw new FormError(422, '替换文件须与原格式一致')
    const next = await tx.media.delete({ where: { appId, id: file.id } })
    Object.assign(data, { hash: next.hash, size: next.size, width: null, height: null, durationMs: null })
  }
  await tx.media.update({ where: { appId, id }, data })
  if (replace) await releaseObjects(tx, appId, [row.hash])
  return replace
}

function date(value: unknown, original: Date | null) {
  const raw = textField(value, 16, true)
  if (!raw) return null
  if (original && new Date(original.getTime() + 28800000).toISOString().slice(0, 16) === raw) return original
  const time = new Date(raw + ':00+08:00')
  if (
    !Number.isFinite(time.getTime()) ||
    new Date(time.getTime() + 28800000).toISOString().slice(0, 16) !== raw
  )
    throw new FormError(422, '时间无效')
  return time
}

export async function editRecord(tx: Tx, appId: string, key: string, body: Body, rule: string) {
  const id = textField(body.id, 36)
  const resource = textField(body.resource, 32, true)
  const result = { action: 'editRecord', id, resource }
  if (key === 'media' && !resource) return { ...result, replaced: await editMedia(tx, appId, id, body, rule) }
  const updatedAt = new Date(textField(body.editVersion, 32))
  if (!Number.isFinite(updatedAt.getTime())) stale()
  const where = { appId, id, updatedAt }
  const active = { ...where, deletedAt: null }
  const title = () => textField(body.title, 255)
  const name = () => textField(body.name, 100)
  const sortOrder = () => integer(body.sortOrder)
  const tags = () =>
    textField(body.tags, 1000, true)
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean)
  const now = new Date(Math.max(Date.now(), updatedAt.getTime() + 1))
  if (resource === 'comments' && ['places', 'activities', 'feeds', 'content'].includes(key)) {
    updated(
      await tx.comment.updateMany({
        where: { ...active, AND: [commentScope(key)] },
        data: { body: textField(body.text, 2000), updatedAt: now },
      }),
    )
    return result
  }
  if (key === 'wallet' && resource === 'products') {
    const price = textField(body.price, 12)
    if (!/^\d+(\.\d{1,2})?$/.test(price) || Number(price) <= 0) throw new FormError(422, '价格格式错误')
    updated(
      await tx.storeProduct.updateMany({
        where: active,
        data: { name: name(), price, active: body.enabled === 'on', updatedAt: now },
      }),
    )
    return result
  }
  if (key === 'places' && resource === 'lists') {
    const list = await tx.placeList.findFirst({ where, include: { items: { orderBy: { position: 'asc' } } } })
    if (!list) stale()
    const [cover] = await attachments(tx, appId, body, list.ownerId, rule)
    const visibility = textField(body.visibility, 16)
    if (!['public', 'private'].includes(visibility)) throw new FormError(422, '可见范围无效')
    updated(
      await tx.placeList.updateMany({
        where,
        data: {
          title: textField(body.title, 100),
          description: textField(body.description, 500, true),
          coverId: cover?.id,
          visibility,
          updatedAt: now,
        },
      }),
    )
    if (body.changePlaces === 'on') {
      let raw = Array.isArray(body.placeIds) ? body.placeIds : [body.placeIds]
      if (typeof body.selectedPlaces === 'string') raw = body.selectedPlaces.split(',')
      const selected = new Set(raw.filter(Boolean).map((v) => textField(v, 36)))
      const original = list.items.map((x) => x.placeId)
      if (body.itemVersion !== digest(original.join(','))) stale()
      const added = [...selected].filter((x) => !original.includes(x))
      const removed = original.filter((x) => !selected.has(x))
      if (
        (await tx.discoverItem.count({ where: { ...placeFilter(appId, {}), id: { in: added } } })) !==
        added.length
      )
        throw new FormError(422, '请选择本应用已发布地点')
      if (
        removed.length &&
        ((await tx.placeNote.count({ where: { appId, listId: id, placeId: { in: removed } } })) ||
          (await tx.userPlace.count({ where: { appId, listId: id, placeId: { in: removed } } })))
      )
        throw new FormError(409, '地点仍关联笔记或收藏，请先解除关联')
      await tx.placeListItem.deleteMany({ where: { listId: id, placeId: { in: removed } } })
      const last = list.items.at(-1)?.position ?? -1
      if (added.length)
        await tx.placeListItem.createMany({
          data: added.map((placeId, i) => ({ listId: id, placeId, position: last + 1 + i })),
        })
    }
    return result
  }
  const note = key === 'places' && resource === 'notes'
  if (resource && !note) throw new FormError(422, '该表不支持编辑')
  if (note || key === 'content') {
    const scope = { ...active, kind: note ? 'geo_note' : { not: 'geo_note' } }
    const row = await tx.content.findFirst({ where: scope, include: { placeNote: true } })
    if (!row) stale()
    const files = await attachments(tx, appId, body, row.authorId, rule, true, true)
    if (row.kind === 'video' && files.length && !files.some((f) => f.mime === 'video/mp4'))
      throw new FormError(422, '视频内容必须保留视频')
    const data = note
      ? { body: textField(body.text, 2000) }
      : {
          title: textField(body.title, 255, true) || null,
          body: textField(body.text, 10000, true),
          tags: tags(),
          coverUrl: files.length
            ? (files.find((f) => f.mime.startsWith('image/'))?.publicUrl ?? null)
            : undefined,
        }
    updated(await tx.content.updateMany({ where: scope, data: { ...data, updatedAt: now } }))
    if (note) {
      const link = row.placeNote
      if (!link || link.appId !== appId) stale()
      // 客户端单独评价时不会更新正文时间。
      if (body.noteVersion !== digest(JSON.stringify([link.visitStatus, link.rating]))) stale()
      const visitStatus = textField(body.visitStatus, 16)
      const rating = textField(body.rating, 16, true) || null
      if (
        !['Visited', 'Want to try'].includes(visitStatus) ||
        (rating && (visitStatus !== 'Visited' || (rating !== link.rating && !(await readOptions(tx, appId)).ratings.includes(rating))))
      )
        throw new FormError(422, '仅已到访笔记可以设置评价')
      updated(
        await tx.placeNote.updateMany({
          where: { appId, contentId: id, visitStatus: link.visitStatus, rating: link.rating },
          data: { visitStatus, rating },
        }),
      )
      if (visitStatus === 'Visited' && link.visitStatus !== 'Visited') {
        const keys = { appId, userId: row.authorId, placeId: link.placeId }
        await tx.userPlace.upsert({
          where: { appId_userId_placeId: keys },
          create: { ...keys, visited: true },
          update: { visited: true },
        })
      }
    }
    if (files.length) {
      await tx.contentMedia.deleteMany({ where: { appId, contentId: id } })
      await tx.contentMedia.createMany({
        data: files.map((f, sortOrder) => ({ appId, contentId: id, mediaId: f.id, sortOrder })),
      })
    }
  } else if (Object.hasOwn(kinds, key)) {
    const scope = { ...active, kind: kinds[key] }
    const row = await tx.discoverItem.findFirst({ where: scope })
    if (!row) stale()
    const files = await attachments(tx, appId, body, key === 'places' ? null : row.ownerId, rule, true)
    let data: Prisma.DiscoverItemUpdateManyMutationInput
    if (key === 'places') {
      const fields = placeInput({
        ...body,
        lat: Number(textField(body.lat, 25)),
        lng: Number(textField(body.lng, 25)),
        sortOrder: sortOrder(),
        rating: Number(row.rating),
        status: 'published',
        starter: body.starter === 'on',
        interestIds: tags(),
      })
      const { status, rating, ...changes } = fields
      const prior = json(row.attributes)
      // 保留旧地点额外的搜索词，只有修改标签时才重新生成。
      if (prior.tag === fields.attributes.tag && typeof prior.searchTag === 'string') {
        fields.attributes.searchTag = prior.searchTag
      }
      data = { ...changes, attributes: { ...prior, ...fields.attributes } }
    } else {
      data = {
        title: title(),
        section: textField(body.section, 64, true) || null,
        description: textField(body.text, 10000, true),
        tags: tags(),
      }
      if (key === 'activities') {
        const startAt = date(body.startAt, row.startAt),
          endAt = date(body.endAt, row.endAt)
        if (startAt && endAt && endAt <= startAt) throw new FormError(422, '结束时间须晚于开始时间')
        Object.assign(data, { startAt, endAt })
      }
    }
    updated(
      await tx.discoverItem.updateMany({
        where: scope,
        data: { ...data, coverUrl: files[0]?.publicUrl, updatedAt: now },
      }),
    )
    if (files.length) {
      await tx.discoverMedia.deleteMany({ where: { appId, discoverItemId: id } })
      await tx.discoverMedia.createMany({
        data: files.map((f, sortOrder) => ({ appId, discoverItemId: id, mediaId: f.id, sortOrder })),
      })
    }
  } else if (key === 'direct') {
    updated(
      await tx.conversation.updateMany({
        where: { ...active, type: 'direct' },
        data: { title: textField(body.title, 255, true) || null, updatedAt: now },
      }),
    )
  } else if (key === 'groups') {
    const color = textField(body.color, 7)
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new FormError(422, '群组颜色无效')
    const [avatar] = await attachments(tx, appId, body, null, rule)
    updated(
      await tx.chatGroup.updateMany({
        where,
        data: { name: textField(body.name, 60), color, avatarId: avatar?.id, updatedAt: now },
      }),
    )
  } else if (key === 'rooms') {
    const room = await tx.room.findFirst({ where: active })
    if (!room) stale()
    const [cover] = await attachments(tx, appId, body, null, rule)
    updated(
      await tx.room.updateMany({
        where: active,
        data: {
          name: name(),
          topic: textField(body.topic, 100, true),
          settings: { ...roomSettings(room.settings), _roomKind: roomKind(room) } as Prisma.InputJsonValue,
          description: textField(body.description, 5000, true),
          coverUrl: cover?.publicUrl,
          updatedAt: now,
        },
      }),
    )
  } else if (key === 'shop') {
    const product = await tx.catalogProduct.findFirst({ where: active })
    if (!product) stale()
    const pricing = product.type === 'avatar_frame'
      ? framePricing(body, product.attributes, product.durationSeconds)
      : { price: integer(body.price, 1, 100000000) }
    const [image] = await attachments(tx, appId, body, null, rule)
    updated(
      await tx.catalogProduct.updateMany({
        where: active,
        data: {
          name: name(),
          ...pricing,
          sortOrder: sortOrder(),
          imageUrl: image?.publicUrl,
          updatedAt: now,
        },
      }),
    )
  } else if (key === 'games') {
    updated(
      await tx.leaderboard.updateMany({
        where,
        data: { name: name(), sortOrder: sortOrder(), updatedAt: now },
      }),
    )
  } else if (key === 'records') {
    const row = await tx.userRecord.findFirst({ where: active })
    if (!row) stale()
    if (row.recordType.startsWith('mine-party-')) throw new FormError(422, '游戏流水由系统维护')
    let payload
    try {
      payload = JSON.parse(textField(body.payload, 8000))
    } catch {
      throw new FormError(422, '请填写有效 JSON')
    }
    if (!payload || Array.isArray(payload) || typeof payload !== 'object')
      throw new FormError(422, '记录内容须为 JSON 对象')
    await validateAttributes(appId, 'record', row.recordType, row.schemaVersion, payload)
    updated(
      await tx.userRecord.updateMany({ where: active, data: { title: title(), payload, updatedAt: now } }),
    )
  } else throw new FormError(422, '该表不支持编辑')
  return result
}
