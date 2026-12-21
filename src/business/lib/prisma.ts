import type { PrismaClient } from '@prisma/client'
export let prisma: PrismaClient
export function bind(db: PrismaClient) {
  prisma = db
}
