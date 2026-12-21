import type { FastifyInstance } from 'fastify'
import { Prisma } from '@prisma/client'
import { badRequest, forbidden, notFound } from '../lib/errors.js'
import { jsonObject, pageMeta, pagination } from '../lib/http.js'
import { prisma } from '../lib/prisma.js'
import { validateAttributes } from '../services/schema-validator.js'

interface RecordBody {
  recordType?: string
  title?: string | null
  summary?: string | null
  visibility?: string
  occurredAt?: string | null
  schemaVersion?: number
  payload?: unknown
}

export default async function recordRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)

  app.get<{ Querystring: Record<string, string | undefined> }>('/', async (request) => {
    const { page, pageSize, skip } = pagination(request.query)
    const where = {
      appId: request.appContext.id,
      userId: request.currentUser!.id,
      deletedAt: null,
      ...(request.query.recordType ? { recordType: request.query.recordType } : {}),
    }
    const [items, total] = await prisma.$transaction([
      prisma.userRecord.findMany({ where, orderBy: { updatedAt: 'desc' }, skip, take: pageSize }),
      prisma.userRecord.count({ where }),
    ])
    return { data: items, meta: pageMeta(page, pageSize, total) }
  })

  app.post<{ Body: RecordBody }>('/', async (request, reply) => {
    const body = request.body ?? {}
    if (body.recordType?.startsWith('mine-party-')) forbidden('游戏流水由服务端维护')
    if (!body.recordType?.trim()) badRequest('recordType 不能为空')
    const payload = jsonObject(body.payload)
    const version = body.schemaVersion ?? 1
    await validateAttributes(request.appContext.id, 'record', body.recordType, version, payload)
    const record = await prisma.userRecord.create({
      data: {
        appId: request.appContext.id,
        userId: request.currentUser!.id,
        recordType: body.recordType,
        title: body.title,
        summary: body.summary,
        visibility: body.visibility ?? 'private',
        occurredAt: body.occurredAt ? new Date(body.occurredAt) : null,
        schemaVersion: version,
        payload: payload as Prisma.InputJsonValue,
      },
    })
    return reply.code(201).send({ data: record, meta: {} })
  })

  app.get<{ Params: { id: string } }>('/:id', async (request) => ({
    data: await ownRecord(request.appContext.id, request.currentUser!.id, request.params.id),
    meta: {},
  }))

  app.patch<{ Params: { id: string }; Body: RecordBody }>('/:id', async (request) => {
    const current = await ownRecord(request.appContext.id, request.currentUser!.id, request.params.id)
    if (current.recordType.startsWith('mine-party-') || request.body?.recordType?.startsWith('mine-party-'))
      forbidden('游戏流水不能修改')
    const body = request.body ?? {}
    const type = body.recordType ?? current.recordType
    const version = body.schemaVersion ?? current.schemaVersion
    const payload =
      body.payload === undefined ? (current.payload as Record<string, unknown>) : jsonObject(body.payload)
    await validateAttributes(request.appContext.id, 'record', type, version, payload)
    const record = await prisma.userRecord.update({
      where: { id: current.id },
      data: {
        ...(body.recordType !== undefined ? { recordType: type } : {}),
        ...(body.title !== undefined ? { title: body.title } : {}),
        ...(body.summary !== undefined ? { summary: body.summary } : {}),
        ...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
        ...(body.occurredAt !== undefined
          ? { occurredAt: body.occurredAt ? new Date(body.occurredAt) : null }
          : {}),
        schemaVersion: version,
        payload: payload as Prisma.InputJsonValue,
      },
    })
    return { data: record, meta: {} }
  })

  app.delete<{ Params: { id: string } }>('/:id', async (request) => {
    const current = await ownRecord(request.appContext.id, request.currentUser!.id, request.params.id)
    if (current.recordType.startsWith('mine-party-')) forbidden('游戏流水不能删除')
    const deletedAt = new Date()
    await prisma.userRecord.update({ where: { id: current.id }, data: { deletedAt } })
    return { data: { deletedAt }, meta: {} }
  })
}

async function ownRecord(appId: string, userId: string, id: string) {
  const record = await prisma.userRecord.findFirst({ where: { appId, userId, id, deletedAt: null } })
  if (!record) notFound('记录不存在')
  return record
}
