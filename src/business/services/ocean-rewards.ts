import type { Prisma } from '@prisma/client'
import { frameReward, grantFrameReward } from './game-frame-rewards.js'

export const OCEAN_KEY = 'ocean-riches'
export const OCEAN_REWARD_SECONDS = 7 * 24 * 3600
export const OCEAN_REWARD_THRESHOLD = 1000
const rule = {
  key: 'ocean',
  requestId: 'ocean-riches-reward-v1',
  threshold: OCEAN_REWARD_THRESHOLD,
  durationSeconds: OCEAN_REWARD_SECONDS,
}

export const oceanReward = (tx: Prisma.TransactionClient, appId: string, userId: string) =>
  frameReward(tx, appId, userId, rule)
export const grantOceanReward = (
  tx: Prisma.TransactionClient,
  appId: string,
  userId: string,
  bestScore: number,
) => grantFrameReward(tx, appId, userId, bestScore, rule)
