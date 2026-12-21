import { PrismaClient } from '@prisma/client'
import { createInterface } from 'node:readline/promises'
import { writeFileSync, mkdirSync } from 'node:fs'
import { settings } from '../src/config.js'
import { hashPassword, token } from '../src/auth.js'

const cfg = settings()
const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
const prompt = createInterface({ input: process.stdin, output: process.stdout })
try {
  const answer = prompt.question('首位管理员邮箱 ')
  const email = (await answer).trim().toLowerCase()
  if (await db.admin.count()) throw new Error('管理员已存在，不允许重复初始化')
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 190) throw new Error('邮箱格式错误')
  const password = token()
  mkdirSync('.local', { recursive: true, mode: 0o700 })
  const path = '.local/' + cfg.dbName + '.txt'
  writeFileSync(path, '邮箱 ' + email + '\n密码 ' + password + '\n', { flag: 'wx', mode: 0o600 })
  await db.admin.create({ data: { email, passwordHash: await hashPassword(password), role: 'PLATFORM' } })
  console.log('初始凭据已保存至 ' + path + '，请转存到密码管理器后删除此文件')
} finally {
  prompt.close()
  await db.$disconnect()
}
