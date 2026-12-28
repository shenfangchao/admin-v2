import { guestCatalog } from './guest-permissions.js'
import { readOptions } from './module-options.js'
import { voiceCategories } from './profile-voice.js'
import { lockActiveUsers } from './business/services/social-common.js'
import { storeObject, readObject, releaseObjects } from './oss.js'
import type { Prisma } from '@prisma/client'
import { createHash } from 'node:crypto'
import type { FastifyReply } from 'fastify'
import { FormError, ruleFor } from './catalog.js'
import { onboardingStatus } from './accounts.js'

type Tx = Prisma.TransactionClient
import { randomUUID } from 'node:crypto'
export const mediaFields = {
  publicUrl: true,
  id: true,
  mime: true,
  size: true,
  durationMs: true,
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
  voice?: { requestId?: string; durationMs?: number },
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
  if (voiceCategories.includes(category) && !mime.startsWith('audio/'))
    throw new FormError(415, '录音只支持 M4A 和 WAV')
  const hash = createHash('sha256').update(file).digest('hex')
  if (voice?.requestId && ownerId) {
    await lockActiveUsers(tx, appId, [ownerId])
    const existing = await tx.media.findUnique({
      where: { appId_ownerId_voiceRequestId: { appId, ownerId, voiceRequestId: voice.requestId } },
      select: { ...mediaFields, hash: true },
    })
    if (existing) {
      const { hash: original, ...saved } = existing
      if (hash !== original) throw new FormError(409, '本次上传编号已用于其他录音')
      return saved
    }
  }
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
      durationMs: voice?.durationMs,
      voiceRequestId: voice?.requestId,
      shared: ownerId === null,
    },
    select: mediaFields,
  })
}

export async function removeMedia(
  tx: Tx,
  appId: string,
  id: string,
  ownerId?: string,
  { keepReferenced = false } = {},
) {
  const media = await tx.media.findFirst({
    where: { appId, id, ownerId },
    include: { _count: true, recording: { select: { id: true } } },
  })
  if (!media) throw new FormError(404, '媒体不存在')
  if (keepReferenced && media.shared) return
  if (media._count.avatars) throw new FormError(409, '媒体仍被头像引用')
  const imageUrl = media.publicUrl
  if (
    media.recording ||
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
  ) {
    if (keepReferenced) return
    throw new FormError(409, '媒体仍被业务记录引用')
  }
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
  guestPermissions?: string[],
) {
  const guestPreview = guestPermissions !== undefined
  const where: Prisma.MediaWhereInput = { appId, id }
  if (ownerId) {
    const allowed: Prisma.MediaWhereInput[] = guestPreview
      ? [{ shared: true, mime: { startsWith: 'image/' }, status: 'active', deletedAt: null }]
      : [{ ownerId }, { shared: true }]
    const enabled = await db.appFeature.findMany({ where: { appId, enabled: true } })
    const guestMedia = guestCatalog.filter(item => guestPermissions?.includes(item.key)).flatMap(item => item.media ?? [])
    const features = enabled.map((row) => row.key).filter(key => !guestPreview || guestMedia.includes(key))
    const voiceScope = ruleFor('profile', enabled.find((row) => row.key === 'profile')?.config)
    if (features.includes('profile')) allowed.push({ avatars: { some: { appId, status: 'active' } } })
    if (
      features.includes('social') &&
      features.includes('profile') &&
      (voiceScope === 'all' || voiceScope === 'friends')
    ) {
      const options = await readOptions(db, appId)
      // 未选中的历史录音仅本人可访问，除非同时作为个人介绍发布。
      const visible: Prisma.UserWhereInput = {
        appId,
        status: 'active',
        deletedAt: null,
        userBlockByBlockerId: { none: { appId, blockedId: ownerId } },
        userBlockByBlockedId: { none: { appId, blockerId: ownerId } },
      }
      if (voiceScope === 'friends') {
        visible.userFollowByFollowerId = { some: { appId, followingId: ownerId } }
        visible.userFollowByFollowingId = { some: { appId, followerId: ownerId } }
      }
      if (options.voiceIntro || options.recordings) allowed.push({
        category: { in: voiceCategories },
        status: 'active',
        deletedAt: null,
        OR: [
          ...(options.voiceIntro ? [{ voiceIntros: { some: visible } }] : []),
          ...(options.recordings ? [{ recording: { appId, selected: true, user: visible } }] : []),
        ],
      })
    }
    if (features.includes('places')) {
      const scope = ruleFor('places', enabled.find(row => row.key === 'places')?.config)
      const { readableLists } = await import('./business/routes/place-lists.js')
      const { visibleNotes } = await import('./business/routes/place-notes.js')
      const { blockedUserIds } = await import('./business/services/user-blocks.js')
      const blocked = await blockedUserIds(appId, ownerId)
      allowed.push({ placeListCovers: { some: {
        ...readableLists(appId, ownerId, blocked, scope), visibility: 'public',
      } } })
      allowed.push({
        contentMediaByMediaId: {
          some: { appId, contentIdRelation: visibleNotes(appId, blocked, ownerId, scope) },
        },
      })
    }
    if (features.includes('content')) {
      const kind = { not: 'geo_note' }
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
    if (features.includes('rooms')) {
      // 房间封面只授权房主本人上传的图片，不能靠填写别人的媒体地址公开私有文件。
      const cover = await db.room.findFirst({
        where: {
          appId,
          status: 'active',
          deletedAt: null,
          coverUrl: `/api/v2/media/${id}/content`,
          hostIdRelation: {
            status: 'active',
            deletedAt: null,
            userBlockByBlockerId: { none: { appId, blockedId: ownerId } },
            userBlockByBlockedId: { none: { appId, blockerId: ownerId } },
          },
        },
        select: { hostId: true },
      })
      if (cover)
        allowed.push({
          ownerId: cover.hostId,
          mime: { startsWith: 'image/' },
          status: 'active',
          deletedAt: null,
        })
      if (!guestPreview) allowed.push({
        roomByAudioMediaId: { some: { appId, status: 'active', deletedAt: null, isPaid: false } },
      })
    }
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
    select: {
      category: true,
      ownerId: true,
      size: true,
      mime: true,
      hash: true,
      blob: { select: { objectKey: true } },
    },
  })
  if (!file) throw new FormError(404, '媒体不存在')
  if (!guestPreview && ownerId && file.ownerId !== ownerId && voiceCategories.includes(file.category)) {
    const viewer = await onboardingStatus(db, { appId, id: ownerId })
    if (viewer.onboardingRequired) throw new FormError(403, '请先完成注册引导')
  }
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
