import type { Prisma } from '@prisma/client'
import { frameReward, grantFrameReward } from './game-frame-rewards.js'

export const DETECTIVE_KEY = 'great-detective'
export const DETECTIVE_REWARD_SECONDS = 7 * 24 * 3600
export const DETECTIVE_REWARD_THRESHOLD = 80
const rule = {
  key: 'detective',
  requestId: 'great-detective-reward-v2',
  threshold: DETECTIVE_REWARD_THRESHOLD,
  durationSeconds: DETECTIVE_REWARD_SECONDS,
}

export function validDetectiveScore(score: number) {
  return Number.isInteger(score) && score >= 0 && score <= 100 && score % 10 === 0
}
export const detectiveReward = (tx: Prisma.TransactionClient, appId: string, userId: string) =>
  frameReward(tx, appId, userId, rule)
export const grantDetectiveReward = (
  tx: Prisma.TransactionClient,
  appId: string,
  userId: string,
  bestScore: number,
) => grantFrameReward(tx, appId, userId, bestScore, rule)
