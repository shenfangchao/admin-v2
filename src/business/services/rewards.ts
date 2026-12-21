import { randomBytes } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { badRequest } from '../lib/errors.js'
import { prisma } from '../lib/prisma.js'

const DEFAULT_DAILY_REWARD = new Prisma.Decimal(80)
const DEFAULT_REFERRAL_REWARD = new Prisma.Decimal(500)

export interface RewardSettings {
  currency: string
  dailyCheckInReward: Prisma.Decimal
  dailyCheckInRewards: Prisma.Decimal[] | null
  referralReward: Prisma.Decimal
  inviteBaseUrl: string
}

export async function rewardSettings(
  appId: string,
  db: Prisma.TransactionClient = prisma,
): Promise<RewardSettings> {
  const setting = await db.appSetting.findUnique({ where: { appId_key: { appId, key: 'wallet_rewards' } } })
  const value = isRecord(setting?.value) ? setting.value : {}
  return {
    currency: textSetting(value.currency, 'COIN', 8),
    dailyCheckInReward: positiveDecimal(value.dailyCheckInReward, DEFAULT_DAILY_REWARD),
    dailyCheckInRewards: dailyCheckInRewards(value.dailyCheckInRewards),
    referralReward: positiveDecimal(value.referralReward, DEFAULT_REFERRAL_REWARD),
    inviteBaseUrl: textSetting(value.inviteBaseUrl, '/invite', 1000).replace(/\/$/, ''),
  }
}

export function dailyCheckInRewardForStreak(settings: RewardSettings, streak: number): Prisma.Decimal {
  const rewards = settings.dailyCheckInRewards
  return rewards?.[(Math.max(1, streak) - 1) % rewards.length] ?? settings.dailyCheckInReward
}

function dailyCheckInRewards(value: unknown): Prisma.Decimal[] | null {
  if (!Array.isArray(value) || value.length === 0) return null
  try {
    const rewards = value.map((item) => new Prisma.Decimal(item as string | number))
    return rewards.every((reward) => reward.greaterThan(0)) ? rewards : null
  } catch {
    return null
  }
}

export async function ensureInviteCode(appId: string, userId: string, displayName: string): Promise<string> {
  const existing = await prisma.user.findFirst({ where: { appId, id: userId }, select: { inviteCode: true } })
  if (existing?.inviteCode) return existing.inviteCode

  const prefix =
    displayName
      .normalize('NFKD')
      .replace(/[^a-zA-Z0-9]/g, '')
      .toUpperCase()
      .slice(0, 8) || 'USER'
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const inviteCode = `${prefix}${randomBytes(3).toString('hex').toUpperCase()}`
    try {
      const result = await prisma.user.updateMany({
        where: { appId, id: userId, inviteCode: null },
        data: { inviteCode },
      })
      if (result.count) return inviteCode
      const current = await prisma.user.findFirstOrThrow({
        where: { appId, id: userId },
        select: { inviteCode: true },
      })
      if (current.inviteCode) return current.inviteCode
    } catch (error) {
      if ((error as { code?: string }).code !== 'P2002') throw error
    }
  }
  throw new Error('邀请码生成失败')
}

export function normalizeInviteCode(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') badRequest('邀请码格式不正确')
  const inviteCode = value.trim().toUpperCase()
  if (!inviteCode || inviteCode.length > 32 || !/^[A-Z0-9]+$/.test(inviteCode)) badRequest('邀请码格式不正确')
  return inviteCode
}

export async function rewardRegistrationReferral(
  tx: Prisma.TransactionClient,
  input: { appId: string; inviteeId: string; inviteCode: string; reward: Prisma.Decimal; currency: string },
) {
  const inviter = await tx.user.findFirst({
    where: { appId: input.appId, inviteCode: input.inviteCode, status: 'active', deletedAt: null },
    select: { id: true },
  })
  if (!inviter) badRequest('邀请码无效')
  if (inviter.id === input.inviteeId) badRequest('不能使用自己的邀请码')

  const referral = await tx.userReferral.create({
    data: {
      appId: input.appId,
      inviterId: inviter.id,
      inviteeId: input.inviteeId,
      inviteCode: input.inviteCode,
      reward: input.reward,
      currency: input.currency,
      rewardedAt: new Date(),
    },
  })
  const wallet = await tx.wallet.upsert({
    where: { appId_userId_currency: { appId: input.appId, userId: inviter.id, currency: input.currency } },
    create: { appId: input.appId, userId: inviter.id, currency: input.currency, balance: input.reward },
    update: { balance: { increment: input.reward } },
  })
  await tx.walletTransaction.create({
    data: {
      appId: input.appId,
      userId: inviter.id,
      type: 'referral_reward',
      amount: input.reward,
      balanceAfter: wallet.balance,
      currency: input.currency,
      referenceType: 'user_referral',
      referenceId: referral.id,
      note: '邀请好友注册奖励',
      metadata: { inviteeId: input.inviteeId, inviteCode: input.inviteCode },
    },
  })
  return referral
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function textSetting(value: unknown, fallback: string, maxLength: number): string {
  return typeof value === 'string' && value.trim() && value.trim().length <= maxLength
    ? value.trim()
    : fallback
}

function positiveDecimal(value: unknown, fallback: Prisma.Decimal): Prisma.Decimal {
  try {
    const decimal = new Prisma.Decimal(
      typeof value === 'string' || typeof value === 'number' ? value : fallback,
    )
    return decimal.greaterThan(0) ? decimal : fallback
  } catch {
    return fallback
  }
}
