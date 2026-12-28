import { initStorage, cleanObjects } from './oss.js'
import { eraseApp } from './admin-delete.js'
import { AppError } from './business/lib/errors.js'
import multipart from '@fastify/multipart'
import { clientRoutes } from './client.js'
import { consoleRoutes } from './console.js'
import Fastify from 'fastify'
import view from '@fastify/view'
import formbody from '@fastify/formbody'
import cookie from '@fastify/cookie'
import { readFile } from 'node:fs/promises'
import rateLimit from '@fastify/rate-limit'
import ejs from 'ejs'
import { Prisma, PrismaClient } from '@prisma/client'
import { randomUUID } from 'node:crypto'
import { assets, checkAssets, migration, settings, views } from './config.js'
import { digest, matches, token } from './auth.js'
import { createApp, FormError, selectApp, sessionFor } from './platform.js'

type Form = { Body: Record<string, unknown> }

export async function buildApp(cfg = settings(), db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })) {
  checkAssets()
  initStorage()
  const app = Fastify({
    genReqId: () => randomUUID(),
    requestIdHeader: false,
    bodyLimit: 16384,
    // 生产环境由本机 Nginx 覆写来源地址，避免所有用户共用同一个限流额度。
    trustProxy: cfg.production ? '127.0.0.1' : false,
  })
  let cleaning: Promise<void> | undefined
  const cleanup = () => {
    if (!cleaning)
      cleaning = cleanObjects(db)
        .catch(() => {
          console.warn('媒体清理队列暂不可用')
        })
        .finally(() => {
          cleaning = undefined
        })
    return cleaning
  }
  const timer = setInterval(cleanup, 60000)
  timer.unref()
  app.addHook('onResponse', async (req) => {
    if (
      req.method === 'DELETE' ||
      (req.method === 'POST' && (req.body as { action?: string })?.action === 'delete')
    )
      await cleanup()
  })
  app.addHook('onClose', async () => {
    clearInterval(timer)
    await cleaning
    await db.$disconnect()
  })
  await app.register(cookie)
  await app.register(multipart, {
    attachFieldsToBody: 'keyValues',
    limits: { fileSize: 8 * 1024 * 1024, files: 6, fields: 48, fieldSize: 65536 },
  })
  await app.register(formbody)
  await app.register(view, { engine: { ejs }, root: views })
  // 本地 H5 预览和 WKWebView 文件入口只访问客户端 API，不携带后台 Cookie。
  const origins = new Set(process.env.DEV_CLIENT_ORIGINS?.split(',').map(value => value.trim()).filter(Boolean))
  if (!cfg.production && origins.size) {
    app.addHook('onRequest', async (req, reply) => {
      const origin = req.headers.origin
      if (!req.url.startsWith('/api/v2/') || !origin || !origins.has(origin)) return
      reply.header('Vary', 'Origin').header('Access-Control-Allow-Origin', origin)
      if (req.method === 'OPTIONS') {
        return reply
          .header('Access-Control-Allow-Methods', 'GET, POST, PATCH, PUT, DELETE')
          .header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-App-Id, X-App-Key, Range')
          .header('Access-Control-Max-Age', '600')
          .code(204).send()
      }
    })
    app.options('/api/v2/*', async (_, reply) => reply.code(403).send())
  }
  await app.register(rateLimit, { max: 300, timeWindow: '1 minute' })
  const options = { path: '/admin', httpOnly: true, sameSite: 'strict', secure: cfg.production } as const

  const allowedOrigins = new Set([cfg.origin])
  if (!cfg.production && cfg.host === '0.0.0.0') allowedOrigins.add('http://127.0.0.1:' + cfg.port)
  if (!cfg.production && cfg.host === '127.0.0.1') {
    allowedOrigins.add('http://localhost:' + cfg.port)
  }
  app.addHook('onRequest', async (req, reply) => {
    reply
      .header('Cache-Control', 'no-store')
      .header('X-Content-Type-Options', 'nosniff')
      .header(
        'Content-Security-Policy',
        "default-src 'self'; img-src 'self' blob:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      )
    const upload =
      req.method === 'POST' &&
      (req.routeOptions.url === '/api/v2/media/upload' ||
        (req.routeOptions.url === '/admin/manage/:key' &&
          [
            'media',
            'profile',
            'feeds',
            'activities',
            'content',
            'rooms',
            'groups',
            'shop',
            'places',
          ].includes((req.params as { key: string }).key)))
    const multipart = req.headers['content-type']?.startsWith('multipart/form-data')
    if (
      multipart &&
      Number(req.headers['content-length']) >
        (req.routeOptions.url === '/admin/manage/:key' ? 32 : 9) * 1024 * 1024
    )
      return reply.code(413).send('文件总大小超出限制')
    if (multipart && !upload) return reply.code(415).send('该接口不支持文件')
    if (
      req.method === 'POST' &&
      req.url.startsWith('/admin/') &&
      (!allowedOrigins.has(req.headers.origin ?? '') ||
        (!multipart && !req.headers['content-type']?.startsWith('application/x-www-form-urlencoded')))
    ) {
      return reply.code(403).send('请求来源或表单格式错误')
    }
  })
  app.setErrorHandler((error, req, reply) => {
    if (error instanceof AppError && req.url.startsWith('/admin/'))
      error = new FormError(error.statusCode, error.message)
    if (error instanceof AppError)
      return reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message, details: error.details },
        meta: { requestId: req.id },
      })
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      const target = error.meta?.target
      const username = target === 'User_appId_username_key' ||
        (Array.isArray(target) && target.join(',') === 'appId,username')
      if (error.code === 'P2002' && username) error = new FormError(409, '数据重复或仍被引用', 'USERNAME_TAKEN')
      else if (error.code === 'P2002' || error.code === 'P2003') error = new FormError(409, '数据重复或仍被引用')
      else if (error.code === 'P2025') error = new FormError(404, '资源不存在')
    }
    if (error instanceof FormError) {
      if (req.url.startsWith('/api/')) {
        const codes: Record<number, string> = {
          401: 'UNAUTHORIZED',
          403: 'FORBIDDEN',
          404: 'NOT_FOUND',
          409: 'CONFLICT',
          413: 'TOO_LARGE',
          415: 'UNSUPPORTED_MEDIA',
          422: 'VALIDATION_ERROR',
          503: 'NOT_CONFIGURED',
        }
        return reply
          .code(error.status)
          .send({
            error: { code: codes[error.status], message: error.message, reason: error.reason },
            meta: { requestId: req.id },
          })
      }
      return reply.code(error.status).view('error.ejs', { message: error.message })
    }
    const status = (error as { statusCode?: number }).statusCode ?? 500
    if (status >= 500) console.error('请求失败', req.id, req.routeOptions.url)
    const code = status === 429 ? 'RATE_LIMITED' : status >= 500 ? 'SERVICE_ERROR' : 'BAD_REQUEST'
    reply
      .code(status)
      .send({ error: { code, message: '请求未完成，请稍后重试' }, meta: { requestId: req.id } })
  })
  app.get('/assets/main.css', async (_, reply) =>
    reply.type('text/css').send(await readFile(assets + 'main.css')),
  )
  app.get('/assets/console.js', async (_, reply) =>
    reply.type('application/javascript').send(await readFile(assets + 'console.js')),
  )
  app.get('/', async (_, reply) => reply.redirect('/admin/', 303))
  app.get('/health/live', async () => ({ status: 'ok' }))
  app.get('/health/ready', async (_, reply) => {
    try {
      checkAssets()
      const rows = await db.$queryRaw<
        { name: string }[]
      >`SELECT DATABASE() AS name FROM _prisma_migrations WHERE migration_name=${migration} AND finished_at IS NOT NULL AND rolled_back_at IS NULL`
      if (rows[0]?.name === cfg.dbName) return { status: 'ready' }
    } catch {
      // 探针不返回数据库连接信息。
    }
    return reply.code(503).send({ status: 'unavailable' })
  })
  await app.register(async (api) => clientRoutes(api, db, !cfg.production && cfg.host === '127.0.0.1'), {
    prefix: '/api/v2',
  })

  app.get('/admin', async (_, reply) => reply.redirect('/admin/apps', 303))
  app.get('/admin/', async (_, reply) => reply.redirect('/admin/apps', 303))
  app.get('/admin/login', async (req, reply) => {
    const csrf = req.cookies.loginNonce || token()
    reply.setCookie('loginNonce', csrf, { ...options, maxAge: 600 })
    return reply.viewAsync('login.ejs', { csrf, error: '', email: '' })
  })
  app.post<Form>(
    '/admin/login',
    { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const { csrf, email, password } = req.body ?? {}
      if (!csrf || csrf !== req.cookies.loginNonce) throw new FormError(403, '请刷新登录页')
      const address = typeof email === 'string' ? email.trim().toLowerCase() : ''
      const admin = await db.admin.findUnique({ where: { email: address } })
      const valid = await matches(typeof password === 'string' ? password : '', admin?.passwordHash)
      if (!valid || !admin?.active) {
        return reply.code(401).viewAsync('login.ejs', { csrf, email: address, error: '邮箱或密码不正确' })
      }
      const sid = token()
      const adminId = admin.id
      await db.$transaction([
        db.adminSession.updateMany({
          where: { hash: digest(req.cookies.sid ?? '') },
          data: { revokedAt: new Date() },
        }),
        db.adminSession.create({
          data: { hash: digest(sid), adminId, expiresAt: new Date(Date.now() + 28800000) },
        }),
        db.auditLog.create({ data: { adminId, action: 'login', requestId: req.id } }),
      ])
      return reply
        .clearCookie('loginNonce', options)
        .setCookie('sid', sid, { ...options, maxAge: 28800 })
        .redirect('/admin/apps', 303)
    },
  )

  await app.register(async (admin) => {
    admin.decorateRequest('session')
    admin.addHook('preHandler', async (req, reply) => {
      const sid = req.cookies.sid
      const session = sid && (await sessionFor(db, sid))
      if (!session) return reply.redirect('/admin/login', 303)
      req.session = session
      if (req.method !== 'POST') return
      const body = req.body as Record<string, unknown>
      if (body?.csrf !== digest('csrf:' + sid)) throw new FormError(403, '请刷新页面')
      if (req.routeOptions.url !== '/admin/logout' && body.version !== String(session.version)) {
        throw new FormError(409, '会话已更新，请刷新页面')
      }
    })

    admin.post('/admin/logout', async (req, reply) => {
      const { hash, adminId } = req.session
      await db.$transaction([
        db.adminSession.update({ where: { hash }, data: { revokedAt: new Date() } }),
        db.auditLog.create({ data: { adminId, action: 'logout', requestId: req.id } }),
      ])
      return reply.clearCookie('sid', options).redirect('/admin/login', 303)
    })
    consoleRoutes(admin, db)
    admin.post<Form>('/admin/apps/delete', async (req, reply) => {
      const { session, body } = req
      const appId = session.appId
      if (
        !appId ||
        session.admin.role !== 'PLATFORM' ||
        body.appId !== appId ||
        body.confirm !== 'yes' ||
        typeof body.password !== 'string'
      )
        throw new FormError(403, '请先切换至目标应用并确认删除')
      const actor = await db.admin.findUniqueOrThrow({ where: { id: session.adminId } })
      if (!(await matches(body.password, actor.passwordHash))) throw new FormError(403, '管理员密码错误')
      await db.$transaction(
        async (tx) => {
          const live = await tx.adminSession.findFirst({
            where: {
              hash: session.hash,
              version: session.version,
              appId,
              revokedAt: null,
              expiresAt: { gt: new Date() },
              admin: { active: true, role: 'PLATFORM', passwordHash: actor.passwordHash },
            },
          })
          if (!live) throw new FormError(409, '请刷新后重试')
          await eraseApp(tx, appId, String(body.publicId), String(body.revision))
          await tx.auditLog.create({
            data: { appId, adminId: session.adminId, requestId: req.id, action: 'app.delete' },
          })
        },
        { timeout: 60000 },
      )
      return reply.redirect('/admin/apps', 303)
    })
    admin.post<Form>('/admin/apps', async (req, reply) => {
      try {
        const result = await createApp(db, req.session, req.body, req.id)
        // 明文只在创建响应中出现，不能通过后续 GET 再取回。
        return reply.code(201).viewAsync('created.ejs', result)
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
          throw new FormError(409, '应用 ID 已存在，请返回修改')
        }
        throw error
      }
    })
    admin.post<{ Params: { id: string } }>('/admin/apps/:id/select', async (req, reply) => {
      await selectApp(db, req.session, req.params.id, req.id)
      return reply.redirect('/admin/apps', 303)
    })
  })
  return app
}

declare module 'fastify' {
  interface FastifyRequest {
    session: import('./platform.js').Session
  }
}
