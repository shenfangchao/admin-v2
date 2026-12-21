import { storeObject, readObject, releaseObjects } from './oss.js'
import type { Prisma } from '@prisma/client'
import { createHash } from 'node:crypto'
import type { FastifyReply } from 'fastify'
import { FormError } from './catalog.js'

type Tx = Prisma.TransactionClient
import { randomUUID } from 'node:crypto'
export const mediaFields = {
  publicUrl: true,
  id: true,
  mime: true,
  size: true,
  shared: true,
  createdAt: true,
}

export async function upload(
  tx: Tx,
  appId: string,
  ownerId: string | null,
  file: unknown,
  rule: string,
  category = 'content',
) {
  if (!Buffer.isBuffer(file) || file.length < 12) throw new FormError(422, '请提供 file 文件')
  let mime = ''
  if (file.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) mime = 'image/png'
  if (file.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) mime = 'image/jpeg'
  if (file.toString('latin1', 0, 4) === 'RIFF' && file.toString('latin1', 8, 12) === 'WEBP')
    mime = 'image/webp'
  if (
    rule === 'all' &&
    file.toString('latin1', 4, 8) === 'ftyp' &&
    ['isom', 'iso2', 'mp41', 'mp42', 'avc1', 'M4V '].includes(file.toString('latin1', 8, 12))
  )
    mime = 'video/mp4'
  if (rule === 'all') {
    if (file.toString('latin1', 4, 12) === 'ftypM4A ') mime = 'audio/mp4'
    if (file.toString('latin1', 0, 4) === 'RIFF' && file.toString('latin1', 8, 12) === 'WAVE')
      mime = 'audio/wav'
  }
  if (!mime) throw new FormError(415, '文件格式不支持或音视频上传未开启')
  if (file.length > 8 * 1024 * 1024) throw new FormError(413, '单个文件最大 8 MiB')
  const hash = createHash('sha256').update(file).digest('hex')
  await storeObject(tx, appId, hash, file, mime, category)
  const id = randomUUID()
  return tx.media.create({
    data: {
      id,
      publicUrl: `/api/v2/media/${id}/content`,
      category,
      appId,
      hash,
      ownerId,
      mime,
      size: file.length,
      shared: ownerId === null,
    },
    select: mediaFields,
  })
}

export async function removeMedia(tx: Tx, appId: string, id: string, ownerId?: string) {
  const media = await tx.media.findFirst({
    where: { appId, id, ownerId },
    include: { _count: true },
  })
  if (!media) throw new FormError(404, '媒体不存在')
  if (media._count.avatars) throw new FormError(409, '媒体仍被头像引用')
  const imageUrl = media.publicUrl
  if (
    Object.values(media._count).some((n) => n > 0) ||
    (await tx.room.count({ where: { appId, coverUrl: imageUrl } })) ||
    (await tx.catalogProduct.count({ where: { appId, imageUrl } })) ||
    (await tx.shopOrder.count({ where: { appId, imageUrl } })) ||
    (await tx.inventoryItem.count({ where: { appId, imageUrl } })) ||
    (await tx.directMessage.count({
      where: {
        appId,
        deletedAt: null,
        attributes: { path: '$.__socialMessage.payload.mediaId', equals: id },
      },
    }))
  )
    throw new FormError(409, '媒体仍被业务记录引用')
  await tx.media.delete({ where: { id } })
  await releaseObjects(tx, appId, [media.hash])
}

export async function readMedia(
  db: Tx,
  appId: string,
  id: string,
  ownerId: string | null,
  range: string | undefined,
  reply: FastifyReply,
) {
  const where: Prisma.MediaWhereInput = { appId, id }
  if (ownerId) {
    const allowed: Prisma.MediaWhereInput[] = [{ ownerId }, { shared: true }]
    const features = (await db.appFeature.findMany({ where: { appId, enabled: true } })).map((row) => row.key)
    if (features.includes('profile')) allowed.push({ avatars: { some: { appId, status: 'active' } } })
    if (features.includes('places')) {
      const { visibleNotes } = await import('./business/routes/place-notes.js')
      const { blockedUserIds } = await import('./business/services/user-blocks.js')
      allowed.push({
        contentMediaByMediaId: {
          some: { appId, contentIdRelation: visibleNotes(appId, await blockedUserIds(appId, ownerId)) },
        },
      })
    }
    if (features.includes('places'))
      allowed.push({ placeListCovers: { some: { appId, status: 'published', visibility: 'public' } } })
    if (features.includes('content') || features.includes('places')) {
      const kind = features.includes('content')
        ? features.includes('places')
          ? undefined
          : { not: 'geo_note' }
        : 'geo_note'
      allowed.push({
        contentMediaByMediaId: {
          some: {
            appId,
            contentIdRelation: {
              appId,
              kind,
              visibility: 'public',
              status: 'published',
              deletedAt: null,
              OR: [{ isPaid: false }, { contentUnlockByContentId: { some: { userId: ownerId, appId } } }],
            },
          },
        },
      })
    }
    const kinds: Prisma.DiscoverItemWhereInput[] = []
    if (features.includes('places')) kinds.push({ kind: 'geo_place' })
    if (features.includes('activities')) kinds.push({ kind: { in: ['event', 'activity'] } })
    if (features.includes('feeds')) kinds.push({ kind: { notIn: ['event', 'activity', 'geo_place'] } })
    if (kinds.length)
      allowed.push({
        discoverMediaByMediaId: {
          some: {
            appId,
            discoverItemIdRelation: { appId, status: 'published', deletedAt: null, isPaid: false, OR: kinds },
          },
        },
      })
    if (features.includes('rooms'))
      allowed.push({
        roomByAudioMediaId: { some: { appId, status: 'active', deletedAt: null, isPaid: false } },
      })
    if (features.includes('groups')) {
      const group = { appId, status: 'active', members: { some: { userId: ownerId } } }
      allowed.push({ groupAvatars: { some: group } })
      const message = await db.chatGroupMessage.findFirst({
        where: { mediaId: id, group },
        include: { group: { include: { members: { where: { userId: ownerId } } } } },
      })
      if (message && message.seq > message.group.members[0].joinedSeq) allowed.push({ id })
    }
    if (
      features.includes('direct') &&
      (await db.directMessage.findFirst({
        where: {
          appId,
          deletedAt: null,
          attributes: { path: '$.__socialMessage.payload.mediaId', equals: id },
          conversationIdRelation: {
            appId,
            conversationMemberByConversationId: { some: { userId: ownerId } },
          },
        },
      }))
    )
      allowed.push({ id })
    where.OR = allowed
  }
  const file = await db.media.findFirst({
    where,
    select: { size: true, mime: true, hash: true, blob: { select: { objectKey: true } } },
  })
  if (!file) throw new FormError(404, '媒体不存在')
  const { size, hash } = file
  let start = 0,
    end = size - 1
  reply.header('Accept-Ranges', 'bytes')
  if (range) {
    const parts = /^bytes=(\d*)-(\d*)$/.exec(range)
    if (parts) {
      if (!parts[1]) start = Math.max(0, size - Number(parts[2]))
      else {
        start = Number(parts[1])
        if (parts[2]) end = Math.min(end, Number(parts[2]))
      }
    }
    if (!parts || start > end)
      return reply
        .code(416)
        .header('Content-Range', 'bytes */' + size)
        .send()
    reply.code(206).header('Content-Range', `bytes ${start}-${end}/${size}`)
  }
  if (file.blob.objectKey) {
    const data = await readObject(appId, file.blob.objectKey, start, end, size)
    return reply.type(file.mime).send(data)
  }
  const [blob] = await db.$queryRaw<
    { chunk: Uint8Array }[]
  >`SELECT SUBSTRING(data,${start + 1},${end - start + 1}) AS chunk FROM MediaBlob WHERE appId=${appId} AND hash=${hash}`
  if (!blob?.chunk) throw new FormError(404, '文件已删除')
  return reply.type(file.mime).send(Buffer.from(blob.chunk))
}
