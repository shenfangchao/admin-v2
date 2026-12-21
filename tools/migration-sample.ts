import assert from 'node:assert/strict'
import { Prisma, PrismaClient } from '@prisma/client'
import { settings } from '../src/config.js'
import { normalize } from '../src/accounts.js'
import { digest, token } from '../src/auth.js'

const cfg = settings()
assert.equal(cfg.dbName, 'admin_v2_test')
const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
const legacy = 'sample-v1'
const publicId = 'drill-' + token().slice(0, 12)
const sample = {
  users: [
    { id: 'a', appId: legacy, name: '甲', phone: '00 86 13800000000', apple: 'example-subject' },
    { id: 'b', appId: legacy, name: '乙', phone: '+8613800000001', apple: null },
  ],
  messages: [
    { id: 'm1', from: 'a', to: 'b', text: '第一条', sentAt: '2026-12-11T03:00:00Z' },
    { id: 'm2', from: 'b', to: 'a', text: '第二条', sentAt: '2026-12-11T03:00:01Z' },
  ],
  ledger: [
    { id: 'p1', user: 'a', amount: '100.00' },
    { id: 'p2', user: 'a', amount: '-30.00' },
  ],
}
async function replay(tx: Prisma.TransactionClient, appId: string) {
  const ids = new Map<string, string>()
  for (const user of sample.users) {
    assert.equal(user.appId, legacy)
    const ref = { appId, kind: 'user', oldId: user.id }
    const checksum = digest(JSON.stringify(user))
    const saved = await tx.migrationRecord.findUnique({ where: { appId_kind_oldId: ref } })
    if (saved) {
      assert.equal(saved.checksum, checksum)
      ids.set(user.id, saved.newId)
      continue
    }
    const identities = [{ provider: 'phone', subject: normalize('phone', user.phone) }]
    if (user.apple) identities.push({ provider: 'apple', subject: user.apple })
    const created = await tx.user.create({ data: { appId, externalId: user.id, displayName: user.name } })
    await tx.identity.createMany({ data: identities.map((row) => ({ ...row, appId, userId: created.id })) })
    await tx.migrationRecord.create({ data: { ...ref, newId: created.id, checksum } })
    ids.set(user.id, created.id)
  }
  const resolve = (id: string) => {
    const next = ids.get(id)
    if (!next) throw Error('引用了未导入的用户')
    return next
  }
  for (const entry of sample.ledger) {
    const ref = { appId, kind: 'ledger', oldId: entry.id }
    const saved = await tx.migrationRecord.findUnique({ where: { appId_kind_oldId: ref } })
    const checksum = digest(JSON.stringify(entry))
    if (saved) {
      assert.equal(saved.checksum, checksum)
      continue
    }
    const userId = resolve(entry.user),
      amount = new Prisma.Decimal(entry.amount)
    const keys = { appId, userId, currency: 'COIN' }
    const wallet = await tx.wallet.upsert({
      where: { appId_userId_currency: keys },
      create: { ...keys, balance: amount },
      update: { balance: { increment: amount } },
    })
    assert.ok(wallet.balance.gte(0))
    const line = await tx.walletTransaction.create({
      data: { ...keys, amount, balanceAfter: wallet.balance, type: 'migration', metadata: {} },
    })
    await tx.migrationRecord.create({ data: { ...ref, newId: line.id, checksum } })
  }
  const chat = await tx.conversation.upsert({
    where: { appId_externalId: { appId, externalId: 'demo' } },
    create: { appId, externalId: 'demo', attributes: {} },
    update: {},
  })
  for (const userId of ids.values())
    await tx.conversationMember.createMany({
      data: [{ appId, conversationId: chat.id, userId }],
      skipDuplicates: true,
    })
  for (const row of sample.messages) {
    assert.notEqual(resolve(row.from), resolve(row.to))
    const ref = { appId, kind: 'message', oldId: row.id }
    const checksum = digest(JSON.stringify(row))
    const saved = await tx.migrationRecord.findUnique({ where: { appId_kind_oldId: ref } })
    if (saved) {
      assert.equal(saved.checksum, checksum)
      continue
    }
    const message = await tx.directMessage.create({
      data: {
        appId,
        conversationId: chat.id,
        senderId: resolve(row.from),
        body: row.text,
        sentAt: new Date(row.sentAt),
        attributes: {},
      },
    })
    await tx.migrationRecord.create({ data: { ...ref, newId: message.id, checksum } })
  }
}
const rollback = new Error('完成演练后回滚')
try {
  await assert.rejects(
    db.$transaction(async (tx) => {
      const { id: appId } = await tx.app.create({ data: { publicId, name: '隔离迁移演练', locale: 'zh-CN' } })
      await replay(tx, appId)
      await replay(tx, appId)
      assert.equal(await tx.user.count({ where: { appId } }), 2)
      assert.equal(await tx.identity.count({ where: { appId } }), 3)
      assert.equal(await tx.walletTransaction.count({ where: { appId } }), 2)
      assert.equal((await tx.wallet.findFirstOrThrow({ where: { appId } })).balance.toString(), '70')
      const messages = await tx.directMessage.findMany({ where: { appId }, orderBy: { sentAt: 'asc' } })
      assert.deepEqual(
        messages.map((row) => row.body),
        sample.messages.map((row) => row.text),
      )
      assert.equal(await tx.migrationRecord.count({ where: { appId } }), 6)
      throw rollback
    }),
    (error) => error === rollback,
  )
  assert.equal(await db.app.count({ where: { publicId } }), 0)
  console.log('合成身份、消息与账本两次导入一致，演练写入已回滚')
} finally {
  await db.$disconnect()
}
