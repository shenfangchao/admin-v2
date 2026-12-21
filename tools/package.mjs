import { cpSync, existsSync, mkdtempSync, mkdirSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

mkdirSync('.local', { recursive: true, mode: 0o700 })
const target = mkdtempSync(resolve('.local/package-'))
try {
  for (const file of [
    'package.json',
    'package-lock.json',
    'dist',
    'prisma/schema.prisma',
    'prisma/migrations',
  ]) {
    cpSync(file, target + '/' + file, { recursive: true })
  }
  execFileSync(
    'npm',
    [
      'ci',
      '--omit=dev',
      '--omit=peer',
      '--omit=optional',
      '--ignore-scripts',
      '--prefer-offline',
      '--no-audit',
      '--no-fund',
    ],
    { cwd: target, stdio: 'inherit' },
  )
  cpSync('node_modules/.prisma/client', target + '/node_modules/.prisma/client', { recursive: true })
  for (const file of ['src', '.env', 'node_modules/tsx', 'node_modules/typescript', 'node_modules/prisma']) {
    if (existsSync(target + '/' + file)) throw new Error('运行包不应包含 ' + file)
  }
  execFileSync('tar', ['-czf', resolve('.local/admin-v2.tar.gz'), '-C', target, '.'])
} finally {
  rmSync(target, { recursive: true, force: true })
}
