import { createHash } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { settings } from '../src/config.js'
import { initStorage, storeObject } from '../src/oss.js'
import { bind } from '../src/business/lib/prisma.js'

const cfg = settings()
const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
bind(db)
const execute = process.argv.includes('--apply')
if (execute && cfg.production && !process.argv.includes('--production'))
  throw Error('正式库迁移须显式指定 --production')
try {
  const where = { objectKey: null, data: { not: null } }
  const total = await db.mediaBlob.count({ where })
  console.log(cfg.dbName, '待迁移文件', total)
  if (execute) {
    initStorage()
    let done = 0
    while (done < total) {
      const next = await db.mediaBlob.findFirst({
        where,
        select: { appId: true, hash: true },
        orderBy: [{ appId: 'asc' }, { hash: 'asc' }],
      })
      if (!next) break
      const { appId, hash } = next
      await db.$transaction(
        async (tx) => {
          const [blob] = await tx.$queryRaw<
            { data: Uint8Array }[]
          >`SELECT data FROM MediaBlob WHERE appId=${appId} AND hash=${hash} AND objectKey IS NULL FOR UPDATE`
          if (!blob) return
          const file = Buffer.from(blob.data)
          const media = await tx.media.findFirstOrThrow({
            where: { appId, hash },
            select: { category: true, mime: true, size: true },
          })
          if (media.size !== file.length || createHash('sha256').update(file).digest('hex') !== hash)
            throw Error('历史文件校验失败')
          await storeObject(tx, appId, hash, file, media.mime, media.category, true)
        },
        { timeout: 90000 },
      )
      console.log('已处理', ++done, '/', total)
    }
    console.log('剩余', await db.mediaBlob.count({ where }))
  }
} finally {
  await db.$disconnect()
}
