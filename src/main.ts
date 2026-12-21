import { settings } from './config.js'
import { buildApp } from './app.js'

const cfg = settings()
const app = await buildApp(cfg)
await app.listen({ host: cfg.host, port: cfg.port })
console.log('管理后台', cfg.origin + '/admin/')
console.log('客户端 API', cfg.origin + '/api/v2/bootstrap')
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    await app.close()
  })
}
