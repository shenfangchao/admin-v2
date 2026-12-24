import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { randomUUID, createHash } from 'node:crypto'
import { settings } from '../src/config.js'
import { bind } from '../src/business/lib/prisma.js'
import { upload, removeMedia } from '../src/media.js'
import { cleanObjects, readObject, validateKey } from '../src/oss.js'

test('媒体跨应用隔离、去重、回滚回收和最后引用删除', async (t) => {
  const cfg = settings()
  assert.equal(cfg.dbName, 'admin_v2_test')
  const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
  bind(db)
  t.after(() => db.$disconnect())
  const tenant = () => db.app.create({ data: { name: '存储测试', publicId: randomUUID(), locale: 'zh-CN' } })
  const a = await tenant(),
    b = await tenant()
  const bytes = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
  const hash = createHash('sha256').update(bytes).digest('hex')
  const send = (appId: string) => db.$transaction((tx) => upload(tx, appId, null, bytes, 'image'))
  const [first, second] = await Promise.all([send(a.id), send(a.id)])
  const third = await send(b.id)
  const find = (appId: string) => db.mediaBlob.findUniqueOrThrow({ where: { appId_hash: { appId, hash } } })
  const blob = await find(a.id)
  const key = blob.objectKey!
  assert.equal(blob.data, null)
  assert.ok(key.startsWith('admin-v2/test/' + a.publicId + '/' + a.id + '/images/'))
  assert.notEqual(key, (await find(b.id)).objectKey)
  assert.throws(() => validateKey(b.id, key))
  for (const root of ['dev', 'prod', '..'])
    assert.throws(() => validateKey(a.id, key.replace('/test/', '/' + root + '/')))
  assert.throws(() => validateKey(a.id, 'upload/' + a.id + '/images/foo.png'))
  await db.$transaction((tx) => removeMedia(tx, a.id, first.id))
  assert.equal(await db.mediaCleanup.count({ where: { appId: a.id } }), 0)
  await assert.rejects(
    db.$transaction(async (tx) => {
      await removeMedia(tx, a.id, second.id)
      throw Error('模拟删除回滚')
    }),
    /模拟删除回滚/,
  )
  assert.deepEqual(await readObject(a.id, key, 0, bytes.length - 1, bytes.length), bytes)
  await db.$transaction((tx) => removeMedia(tx, a.id, second.id))
  await db.$transaction((tx) => removeMedia(tx, b.id, third.id))
  await assert.rejects(
    db.$transaction(async (tx) => {
      await upload(tx, a.id, null, bytes, 'image')
      throw Error('模拟新增回滚')
    }),
    /模拟新增回滚/,
  )
  assert.equal(await db.mediaBlob.count({ where: { appId: a.id } }), 0)
  const orphan = await db.mediaCleanup.findFirstOrThrow({ where: { appId: a.id, objectKey: { not: key } } })
  await db.mediaCleanup.update({ where: { objectKey: orphan.objectKey }, data: { dueAt: new Date(0) } })
  // 并行测试中的删除请求也会领取清理任务，等待持有租约的进程完成。
  const pending = () => db.mediaCleanup.count({ where: { appId: { in: [a.id, b.id] } } })
  const deadline = Date.now() + 3000
  do {
    await cleanObjects(db)
    if (!(await pending())) break
    await delay(30)
  } while (Date.now() < deadline)
  assert.equal(await pending(), 0)
  for (const name of [key, orphan.objectKey])
    await assert.rejects(readObject(a.id, name, 0, bytes.length - 1, bytes.length))
  await db.app.deleteMany({ where: { id: { in: [a.id, b.id] } } })
})
