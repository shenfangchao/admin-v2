import { mkdtempSync, cpSync, symlinkSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

// 只在 V2 内的临时副本加载受信任的本地 V1 源码，跳过启动任务。
const api = resolve('../admin/socialContactAPI')
const dir = mkdtempSync(resolve('.routes-'))
try {
  cpSync(api + '/src', dir + '/src', { recursive: true })
  symlinkSync(api + '/node_modules', dir + '/node_modules', 'dir')
  writeFileSync(dir + '/package.json', '{"type":"module"}')
  const file = dir + '/src/app.ts'
  const source = readFileSync(file, 'utf8')
  writeFileSync(file, source.replace('  await app.register(cors', `
  app.addHook('onRoute', route => {
    if (["HEAD", "OPTIONS"].includes(route.method)) return;
    const location = new Error().stack?.split("\\n").slice(2).join("\\n").match(/src\\/(?:routes\\/)?[a-z-]+\\.ts:\\d+/)?.[0];
    const hooks = [route.preHandler].flat().filter(Boolean).map(fn => fn.name);
    console.log(JSON.stringify([route.method, route.url, location, hooks]))
  });
  await app.register(cors`.replaceAll("\n", "")))
  writeFileSync(dir + '/scan.ts', `
    import { buildApp } from './src/app.js'
    Error.stackTraceLimit = 50
    globalThis.prisma = { $disconnect: async () => {} }
    await buildApp()
    process.exitCode = 0
  `)
  const output = execFileSync(process.execPath, ['--import', 'tsx', 'scan.ts'], {
    cwd: dir, env: { NODE_ENV: 'test', TSX_DISABLE_CACHE: '1', PATH: process.env.PATH }
  })
  process.stdout.write(output)
} finally {
  rmSync(dir, { recursive: true, force: true })
}
