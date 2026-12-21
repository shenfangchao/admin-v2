import type { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'

export const ringMs = 60_000
export const disconnectMs = 20_000
export const tokenSeconds = 300
export const videoKey = 'video_calls'
export type VideoPolicy = { mode: 'off' | 'selected' | 'all'; userIds: string[] }

export function rtcCredentials() {
  const appId = process.env.AGORA_VIDEO_APP_ID ?? ''
  const certificate = process.env.AGORA_VIDEO_CERTIFICATE ?? ''
  const valid = /^[a-f0-9]{32}$/i
  return { appId, certificate, ready: valid.test(appId) && valid.test(certificate) }
}

// 声网凭证由服务共享，只有本应用显式授权后才允许通话。
export function videoPolicy(value: Prisma.JsonValue | undefined): VideoPolicy {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    if (value.mode === 'all') return { mode: 'all', userIds: [] }
    if (value.mode === 'selected' && Array.isArray(value.userIds)) {
      return { mode: 'selected', userIds: value.userIds.filter((id): id is string => typeof id === 'string') }
    }
  }
  return { mode: 'off', userIds: [] }
}

export async function loadVideoPolicy(
  app: { id: string },
  db: Prisma.TransactionClient = prisma,
) {
  const row = await db.appSetting.findUnique({ where: { appId_key: { appId: app.id, key: videoKey } } })
  const policy = videoPolicy(row?.value)
  const { ready } = rtcCredentials()
  return {
    ...policy,
    ready,
    allows: (id: string) => ready && (policy.mode === 'all' || policy.userIds.includes(id)),
  }
}
