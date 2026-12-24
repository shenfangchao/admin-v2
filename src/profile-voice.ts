import type { Prisma } from '@prisma/client'
import { FormError } from './catalog.js'

type Tx = Prisma.TransactionClient

// voiceIntro 兼容早期上传记录。录音用途由引用关系决定，不根据时长分类。
export const voiceCategories = ['voice', 'voiceIntro']
export const audioFields = { id: true, publicUrl: true, mime: true, durationMs: true } as const

export function activeVoice(appId: string): Prisma.MediaWhereInput {
  return {
    appId,
    category: { in: voiceCategories },
    status: 'active',
    deletedAt: null,
    mime: { startsWith: 'audio/' },
  }
}

export function ownedVoice(appId: string, ownerId: string): Prisma.MediaWhereInput {
  return { ...activeVoice(appId), ownerId }
}

export async function profileVoice(db: Tx, appId: string, ownerId: string, id: string | null) {
  if (!id) return null
  return db.media.findFirst({ where: { ...ownedVoice(appId, ownerId), id }, select: audioFields })
}

export async function requireVoice(db: Tx, appId: string, ownerId: string, id: string) {
  const voice = await profileVoice(db, appId, ownerId, id)
  if (!voice) throw new FormError(422, '录音不可用')
  return voice
}

export async function selectedRecording(db: Tx, appId: string, userId: string) {
  const current = await db.voiceRecording.findFirst({
    where: { appId, userId, selected: true, media: ownedVoice(appId, userId) },
    select: { media: { select: audioFields } },
  })
  return current?.media ?? null
}
