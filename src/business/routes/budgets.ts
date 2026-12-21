import type { FastifyInstance } from 'fastify'
import { Prisma } from '@prisma/client'
import { badRequest, notFound } from '../lib/errors.js'
import { jsonObject, pageMeta, pagination } from '../lib/http.js'
import { prisma } from '../lib/prisma.js'
import { serialize } from '../lib/serialize.js'

export default async function budgetRoutes(app: FastifyInstance) {
  app.addHook('preHandler', app.requireUser)

  app.get('/budgets', async (request) => ({
    data: serialize(
      await prisma.budget.findMany({
        where: { appId: request.appContext.id, userId: request.currentUser!.id, deletedAt: null },
        orderBy: { createdAt: 'asc' },
      }),
    ),
    meta: {},
  }))

  app.put<{
    Body: {
      name?: string
      amount?: number
      currency?: string
      startAt?: string | null
      endAt?: string | null
      attributes?: unknown
    }
  }>('/budgets', async (request) => {
    const body = request.body ?? {}
    if (body.amount === undefined || body.amount < 0) badRequest('预算金额不能小于 0')
    const name = body.name?.trim() || 'Default'
    const budget = await prisma.budget.upsert({
      where: { appId_userId_name: { appId: request.appContext.id, userId: request.currentUser!.id, name } },
      create: {
        appId: request.appContext.id,
        userId: request.currentUser!.id,
        name,
        amount: body.amount,
        currency: body.currency ?? 'USD',
        startAt: body.startAt ? new Date(body.startAt) : null,
        endAt: body.endAt ? new Date(body.endAt) : null,
        attributes: jsonObject(body.attributes) as Prisma.InputJsonValue,
      },
      update: {
        amount: body.amount,
        currency: body.currency ?? 'USD',
        ...(body.startAt !== undefined ? { startAt: body.startAt ? new Date(body.startAt) : null } : {}),
        ...(body.endAt !== undefined ? { endAt: body.endAt ? new Date(body.endAt) : null } : {}),
        ...(body.attributes !== undefined
          ? { attributes: jsonObject(body.attributes) as Prisma.InputJsonValue }
          : {}),
        deletedAt: null,
      },
    })
    return { data: serialize(budget), meta: {} }
  })

  app.get<{ Querystring: Record<string, string | undefined> }>('/expenses', async (request) => {
    const { page, pageSize, skip } = pagination(request.query)
    const where = {
      appId: request.appContext.id,
      userId: request.currentUser!.id,
      deletedAt: null,
      ...(request.query.category ? { category: request.query.category } : {}),
    }
    const [items, total] = await prisma.$transaction([
      prisma.expense.findMany({ where, orderBy: { occurredAt: 'desc' }, skip, take: pageSize }),
      prisma.expense.count({ where }),
    ])
    return { data: serialize(items), meta: pageMeta(page, pageSize, total) }
  })

  app.post<{
    Body: {
      budgetId?: string
      category?: string
      amount?: number
      currency?: string
      convertedAmount?: number
      convertedCurrency?: string
      exchangeRate?: number
      locationName?: string
      note?: string
      receiptMediaId?: string
      occurredAt?: string
      attributes?: unknown
    }
  }>('/expenses', async (request, reply) => {
    const body = request.body ?? {}
    if (!body.category?.trim() || body.amount === undefined || body.amount < 0)
      badRequest('支出分类和非负金额不能为空')
    if (body.budgetId) {
      const budget = await prisma.budget.findFirst({
        where: {
          appId: request.appContext.id,
          userId: request.currentUser!.id,
          id: body.budgetId,
          deletedAt: null,
        },
      })
      if (!budget) badRequest('预算不存在或不属于当前 App 用户')
    }
    if (
      body.receiptMediaId &&
      !(await prisma.media.findFirst({
        where: { id: body.receiptMediaId, appId: request.appContext.id, ownerId: request.currentUser!.id },
      }))
    )
      badRequest('凭证不属于当前账号')
    const expense = await prisma.expense.create({
      data: {
        appId: request.appContext.id,
        userId: request.currentUser!.id,
        budgetId: body.budgetId,
        category: body.category,
        amount: body.amount,
        currency: body.currency ?? 'USD',
        convertedAmount: body.convertedAmount,
        convertedCurrency: body.convertedCurrency,
        exchangeRate: body.exchangeRate,
        locationName: body.locationName,
        note: body.note,
        receiptMediaId: body.receiptMediaId,
        occurredAt: body.occurredAt ? new Date(body.occurredAt) : new Date(),
        attributes: jsonObject(body.attributes) as Prisma.InputJsonValue,
      },
    })
    return reply.code(201).send({ data: serialize(expense), meta: {} })
  })

  app.delete<{ Params: { id: string } }>('/expenses/:id', async (request) => {
    const result = await prisma.expense.updateMany({
      where: {
        id: request.params.id,
        appId: request.appContext.id,
        userId: request.currentUser!.id,
        deletedAt: null,
      },
      data: { deletedAt: new Date() },
    })
    if (!result.count) notFound('支出记录不存在')
    return { data: { success: true }, meta: {} }
  })

  app.get('/expenses/summary', async (request) => {
    const rows = await prisma.expense.groupBy({
      by: ['category', 'currency'],
      where: { appId: request.appContext.id, userId: request.currentUser!.id, deletedAt: null },
      _sum: { amount: true },
      _count: true,
    })
    return { data: serialize(rows), meta: {} }
  })
}
