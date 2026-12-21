import OSS from 'ali-oss'
import { randomUUID, createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { Prisma, type PrismaClient } from '@prisma/client'
import { FormError } from './catalog.js'
import { prisma } from './business/lib/prisma.js'

const formats: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'audio/mp4': 'm4a',
  'audio/wav': 'wav',
}

function environment() {
  const mode = process.env.NODE_ENV ?? 'development'
  if (mode === 'development') return 'dev'
  if (mode === 'production') return 'prod'
  if (mode === 'test') return 'test'
  throw new Error('未知存储环境')
}

let client: OSS | undefined
export function initStorage() {
  const env = environment()
  if (env === 'test') return
  const prefix = env === 'dev' ? 'DEV_OSS_' : 'OSS_'
  const endpoint = process.env[prefix + 'ENDPOINT']
  const bucket = process.env[prefix + 'BUCKET']
  const accessKeyId = process.env[prefix + 'ACCESS_KEY_ID']
  const accessKeySecret = process.env[prefix + 'ACCESS_KEY_SECRET']
  if (
    !endpoint ||
    !/^https:\/\/oss-[a-z0-9-]+\.aliyuncs\.com\/?$/.test(endpoint) ||
    !bucket ||
    !accessKeyId ||
    !accessKeySecret
  )
    throw new Error('请检查 ' + prefix + ' 存储配置')
  client = new OSS({ endpoint, bucket, accessKeyId, accessKeySecret, secure: true, timeout: 20000 })
}

export function validateKey(appId: string, key: string) {
  const parts = key.split('/')
  if (
    parts.length !== 6 ||
    parts[0] !== 'admin-v2' ||
    parts[1] !== environment() ||
    !/^[a-zA-Z0-9_-]{3,48}$/.test(parts[2]) ||
    parts[3] !== appId ||
    !/^[a-zA-Z0-9_-]{1,36}$/.test(appId) ||
    !['avatars', 'images', 'videos', 'audios'].includes(parts[4]) ||
    !/^[a-f0-9-]{36}\.(jpg|png|webp|mp4|m4a|wav)$/.test(parts[5])
  )
    throw new FormError(403, '媒体路径不属于当前应用或环境')
}

export async function readObject(appId: string, key: string, start: number, end: number, size: number) {
  validateKey(appId, key)
  try {
    let data: Buffer
    if (environment() === 'test') data = (await readFile('.local/' + key)).subarray(start, end + 1)
    else {
      const range = start !== 0 || end !== size - 1
      const result = await client!.get(
        key,
        undefined,
        range ? { headers: { Range: `bytes=${start}-${end}` } } : {},
      )
      data = result.content
    }
    if (!Buffer.isBuffer(data) || data.length !== end - start + 1) throw new Error('文件长度不匹配')
    return data
  } catch {
    throw new FormError(503, '媒体读取失败，请稍后重试')
  }
}

export async function storeObject(
  tx: Prisma.TransactionClient,
  appId: string,
  hash: string,
  file: Buffer,
  mime: string,
  category: string,
  verify = false,
) {
  const ext = formats[mime]
  if (!ext) throw new FormError(415, '不支持该媒体类型')
  // 相同应用和内容串行去重，重复上传仅增加业务引用。
  await tx.$executeRaw`INSERT INTO MediaBlob (appId,hash) VALUES (${appId},${hash}) ON DUPLICATE KEY UPDATE hash=hash`
  const [row] = await tx.$queryRaw<
    { objectKey: string | null }[]
  >`SELECT objectKey FROM MediaBlob WHERE appId=${appId} AND hash=${hash} FOR UPDATE`
  if (row.objectKey) {
    validateKey(appId, row.objectKey)
    return row.objectKey
  }
  const app = await tx.app.findUniqueOrThrow({ where: { id: appId }, select: { publicId: true } })
  let folder = 'images'
  if (mime.startsWith('video/')) folder = 'videos'
  else if (mime.startsWith('audio/')) folder = 'audios'
  else if (category === 'avatar') folder = 'avatars'
  const objectKey = `admin-v2/${environment()}/${app.publicId}/${appId}/${folder}/${randomUUID()}.${ext}`
  validateKey(appId, objectKey)
  // 在业务事务外登记兜底清理。只有事务提交才撤销任务，回滚或进程崩溃后可回收孤立对象。
  await prisma.mediaCleanup.create({ data: { objectKey, appId, dueAt: new Date(Date.now() + 3600000) } })
  try {
    if (environment() === 'test') {
      const path = '.local/' + objectKey
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, file, { flag: 'wx' })
    } else {
      await client!.put(objectKey, file, {
        mime,
        headers: {
          'x-oss-object-acl': 'private',
          'x-oss-forbid-overwrite': 'true',
          'Content-MD5': createHash('md5').update(file).digest('base64'),
        },
      })
    }
    if (verify) {
      const saved = await readObject(appId, objectKey, 0, file.length - 1, file.length)
      if (createHash('sha256').update(saved).digest('hex') !== hash) throw new Error('文件校验失败')
    }
  } catch {
    throw new FormError(503, '媒体上传或校验失败，请稍后重试')
  }
  await tx.mediaBlob.update({
    where: { appId_hash: { appId, hash } },
    data: { objectKey, data: null },
    select: { hash: true },
  })
  if (!(await tx.mediaCleanup.deleteMany({ where: { objectKey } })).count)
    throw new FormError(409, '上传任务已过期，请重试')
  return objectKey
}

export async function releaseObjects(tx: Prisma.TransactionClient, appId: string, hashes?: string[]) {
  if (hashes && !hashes.length) return
  const filter = hashes ? Prisma.sql`AND hash IN (${Prisma.join(hashes)})` : Prisma.empty
  const blobs = await tx.$queryRaw<
    { hash: string; objectKey: string | null }[]
  >`SELECT hash,objectKey FROM MediaBlob WHERE appId=${appId} ${filter} FOR UPDATE`
  for (const blob of blobs) {
    const removed = await tx.mediaBlob.deleteMany({ where: { appId, hash: blob.hash, files: { none: {} } } })
    if (removed.count && blob.objectKey) {
      validateKey(appId, blob.objectKey)
      await tx.mediaCleanup.create({ data: { appId, objectKey: blob.objectKey, dueAt: new Date() } })
    }
  }
}

export async function cleanObjects(db: PrismaClient) {
  const jobs = await db.mediaCleanup.findMany({
    where: { dueAt: { lte: new Date() } },
    orderBy: { dueAt: 'asc' },
    take: 30,
  })
  for (const { objectKey, appId, dueAt } of jobs) {
    const claimed = await db.mediaCleanup.updateMany({
      where: { objectKey, dueAt },
      data: { dueAt: new Date(Date.now() + 300000) },
    })
    if (!claimed.count) continue
    try {
      validateKey(appId, objectKey)
      if (await db.mediaBlob.count({ where: { objectKey } })) continue
      if (environment() === 'test') await rm('.local/' + objectKey, { force: true })
      else await client!.delete(objectKey)
      await db.mediaCleanup.deleteMany({ where: { objectKey } })
    } catch {
      console.warn('媒体清理未完成，稍后重试')
    }
  }
}
