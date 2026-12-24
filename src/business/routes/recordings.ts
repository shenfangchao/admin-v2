import type { FastifyInstance } from 'fastify'
import { textField } from '../../accounts.js'
import { FormError } from '../../catalog.js'
import { removeMedia } from '../../media.js'
import { audioFields, ownedVoice, requireVoice, selectedRecording } from '../../profile-voice.js'
import { pageMeta } from '../lib/http.js'
import { prisma } from '../lib/prisma.js'
import { lockActiveUsers, socialPagination } from '../services/social-common.js'

export default async function recordings(app: FastifyInstance) {
  app.get<{ Querystring: Record<string, unknown> }>('/recordings', async (req) => {
    const { appId, id: userId } = req.currentUser!
    const { page, pageSize, skip } = socialPagination(req.query)
    const where = { appId, userId, media: ownedVoice(appId, userId) }
    const [rows, total] = await prisma.$transaction([
      prisma.voiceRecording.findMany({
        where,
        orderBy: { id: 'desc' },
        skip,
        take: pageSize,
        select: { selected: true, createdAt: true, media: { select: audioFields } },
      }),
      prisma.voiceRecording.count({ where }),
    ])
    return {
      data: rows.map((row) => ({ ...row.media, selected: !!row.selected, createdAt: row.createdAt })),
      meta: pageMeta(page, pageSize, total),
    }
  })

  app.post<{ Body: { mediaId: string } }>('/recordings', async (req, reply) => {
    const { appId, id: userId } = req.currentUser!
    if (req.tenant.rules.media !== 'all') throw new FormError(403, '音视频上传未开启')
    const mediaId = textField(req.body?.mediaId, 36)
    const result = await prisma.$transaction(async (tx) => {
      await lockActiveUsers(tx, appId, [userId])
      const media = await requireVoice(tx, appId, userId, mediaId)
      const existing = await tx.voiceRecording.findFirst({ where: { appId, userId, mediaId } })
      // 请求重试时保留用户后来选中的声音，不重复插入或覆盖选择。
      if (existing) return { media, row: existing, created: false }
      await tx.voiceRecording.updateMany({
        where: { appId, userId, selected: true },
        data: { selected: null },
      })
      const row = await tx.voiceRecording.create({
        data: { appId, userId, mediaId: media.id, selected: true },
      })
      return { media, row, created: true }
    })
    return reply.code(result.created ? 201 : 200).send({
      data: { ...result.media, selected: !!result.row.selected, createdAt: result.row.createdAt },
      meta: { idempotent: !result.created },
    })
  })

  app.put<{ Params: { id: string } }>('/recordings/:id/select', async (req) => {
    const { appId, id: userId } = req.currentUser!
    const mediaId = req.params.id
    const data = await prisma.$transaction(async (tx) => {
      await lockActiveUsers(tx, appId, [userId])
      const row = await tx.voiceRecording.findFirst({
        where: { appId, userId, mediaId, media: ownedVoice(appId, userId) },
        select: { id: true, selected: true, media: { select: audioFields } },
      })
      if (!row) throw new FormError(404, '录音不存在')
      if (!row.selected) {
        // 唯一索引允许多个 NULL，同一账号只能有一个 true。
        await tx.voiceRecording.updateMany({
          where: { appId, userId, selected: true },
          data: { selected: null },
        })
        await tx.voiceRecording.update({ where: { id: row.id }, data: { selected: true } })
      }
      return row.media
    })
    return { data: { selectedRecording: data }, meta: {} }
  })

  app.delete<{ Params: { id: string } }>('/recordings/:id', async (req) => {
    const { appId, id: userId } = req.currentUser!
    const data = await prisma.$transaction(async (tx) => {
      await lockActiveUsers(tx, appId, [userId])
      const row = await tx.voiceRecording.findFirst({ where: { appId, userId, mediaId: req.params.id } })
      if (!row) throw new FormError(404, '录音不存在')
      await tx.voiceRecording.delete({ where: { id: row.id } })
      if (row.selected) {
        const next = await tx.voiceRecording.findFirst({
          where: { appId, userId, media: ownedVoice(appId, userId) },
          orderBy: { id: 'desc' },
          select: { id: true },
        })
        if (next) await tx.voiceRecording.update({ where: { id: next.id }, data: { selected: true } })
      }
      await removeMedia(tx, appId, row.mediaId, userId, { keepReferenced: true })
      return { deleted: true, selectedRecording: await selectedRecording(tx, appId, userId) }
    })
    return { data, meta: {} }
  })
}
