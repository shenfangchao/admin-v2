import type { FastifyInstance } from 'fastify'
import { Prisma } from '@prisma/client'
import { prisma } from '../lib/prisma.js'
import { badRequest, notFound } from '../lib/errors.js'
import { jsonObject, pageMeta, pagination, stringArray } from '../lib/http.js'
import { serialize } from '../lib/serialize.js'

type Query = Record<string, string | undefined>
const kind = 'geo_place'
const orderBy: Prisma.DiscoverItemOrderByWithRelationInput[] = [{ sortOrder: 'asc' }, { id: 'asc' }]
export const placeGallery = {
  discoverMediaByDiscoverItemId: {
    where: { mediaIdRelation: { deletedAt: null } },
    include: { mediaIdRelation: true },
    orderBy: { sortOrder: 'asc' },
  },
} satisfies Prisma.DiscoverItemInclude

type PlaceRow = Prisma.DiscoverItemGetPayload<{ include: typeof placeGallery }>

function distanceMiles(lat: number, lng: number, query: Query) {
  if (!query.lat || !query.lng) return null
  const fromLat = Number(query.lat)
  const fromLng = Number(query.lng)
  const rad = Math.PI / 180
  const a =
    Math.sin(((lat - fromLat) * rad) / 2) ** 2 +
    Math.cos(fromLat * rad) * Math.cos(lat * rad) * Math.sin(((lng - fromLng) * rad) / 2) ** 2
  return Number((7917.52 * Math.asin(Math.sqrt(Math.min(1, a)))).toFixed(2))
}

export function presentPlace(row: PlaceRow, admin = false, query: Query = {}) {
  const attrs = jsonObject(row.attributes)
  const media = row.discoverMediaByDiscoverItemId
    .map((link) => link.mediaIdRelation)
    .filter((file) => file.appId === row.appId)
  const images = media.map((file) => file.publicUrl)
  const asset = images[0] ?? ''
  return {
    placeId: row.id,
    name: row.title,
    city: row.section,
    category: row.subtitle,
    address: row.locationAddress,
    area: row.locationName,
    lat: Number(row.latitude),
    lng: Number(row.longitude),
    distanceMiles: distanceMiles(Number(row.latitude), Number(row.longitude), query),
    tag: attrs.tag,
    website: attrs.website,
    hours: row.scheduleLabel,
    description: row.description,
    rating: Number(row.rating),
    images,
    asset,
    communityAsset: asset,
    createdAt: row.createdAt,
    ...(admin
      ? { media, status: row.status, sortOrder: row.sortOrder, starter: attrs.starter, interestIds: row.tags }
      : {}),
  }
}

// MySQL 的 JSON 字符串匹配区分大小写。
function searchTag(value: string) {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
}

export function placeFilter(appId: string, query: Query, admin = false) {
  const where: Prisma.DiscoverItemWhereInput = { appId, kind, deletedAt: null }
  if (!admin) where.status = 'published'
  else if (query.status) where.status = query.status
  if (query.city?.trim()) where.section = query.city.trim()
  if (query.category?.trim()) where.subtitle = query.category.trim()
  if (query.lat !== undefined || query.lng !== undefined) {
    if (
      !query.lat?.trim() ||
      !query.lng?.trim() ||
      !(Math.abs(Number(query.lat)) <= 90 && Math.abs(Number(query.lng)) <= 180)
    ) {
      badRequest('请提供完整有效的中心点坐标')
    }
  }
  if (query.bounds !== undefined) {
    const parts = query.bounds.split(',')
    if (parts.length !== 4 || parts.some((part) => !part.trim() || !Number.isFinite(Number(part))))
      badRequest('地图范围格式错误')
    const [west, south, east, north] = parts.map(Number) as [number, number, number, number]
    if (west < -180 || east > 180 || south < -90 || north > 90 || south > north || west > east)
      badRequest('地图范围无效')
    where.latitude = { gte: south, lte: north }
    where.longitude = { gte: west, lte: east }
  }
  const term = query.q?.trim()
  if (term) {
    if (term.length > 100) badRequest('搜索词不能超过 100 个字符')
    where.OR = [
      { title: { contains: term } },
      { locationName: { contains: term } },
      { locationAddress: { contains: term } },
      { subtitle: { contains: term } },
      { attributes: { path: '$.searchTag', string_contains: searchTag(term) } },
    ]
  }
  return where
}

async function list(where: Prisma.DiscoverItemWhereInput, query: Query, admin = false) {
  const { page, pageSize, skip } = pagination(query)
  if (
    !Number.isSafeInteger(skip) ||
    !Number.isInteger(page) ||
    !Number.isInteger(pageSize) ||
    skip > 1000000
  ) {
    badRequest('分页参数无效')
  }
  const [rows, total] = await prisma.$transaction([
    prisma.discoverItem.findMany({ where, orderBy, include: placeGallery, skip, take: pageSize }),
    prisma.discoverItem.count({ where }),
  ])
  const items = serialize(rows.map((row) => presentPlace(row, admin, query)))
  const meta = pageMeta(page, pageSize, total)
  if (admin) {
    const counts = await prisma.userPlace.groupBy({
      by: ['placeId', 'saved', 'visited'],
      where: { appId: rows[0]?.appId, placeId: { in: rows.map((row) => row.id) } },
      _count: { _all: true, rating: true },
    })
    const data = items.map((item) => {
      let savedCount = 0
      let visitedCount = 0
      let ratingCount = 0
      for (const count of counts) {
        if (count.placeId !== item.placeId) continue
        if (count.saved) savedCount += count._count._all
        if (count.visited) visitedCount += count._count._all
        ratingCount += count._count.rating
      }
      return { ...item, savedCount, visitedCount, ratingCount }
    })
    return { data, meta }
  }
  return {
    code: 0,
    message: 'ok',
    data: { list: items, ...meta, hasMore: skip + items.length < total },
    meta,
  }
}

function interests(value: unknown) {
  const ids = [...new Set(stringArray(value))]
  if (ids.length > 24 || ids.some((id) => !/^[a-z0-9_-]{1,40}$/.test(id))) badRequest('兴趣标签格式无效')
  return ids
}

export default async function places(app: FastifyInstance) {
  app.get<{ Querystring: Query }>('/', async (request) => {
    const query = { pageSize: '4', ...request.query }
    return list(placeFilter(request.appContext.id, query), query)
  })

  app.get<{ Querystring: Query }>('/shareable', { preHandler: app.requireUser }, async (request) => {
    return list(placeFilter(request.appContext.id, request.query), { pageSize: '50', ...request.query })
  })

  app.get('/cities', async (request) => {
    const rows = await prisma.discoverItem.groupBy({
      by: ['section'],
      where: placeFilter(request.appContext.id, {}),
      orderBy: { section: 'asc' },
      _count: true,
    })
    return {
      code: 0,
      message: 'ok',
      data: rows.map((row) => ({ city: row.section, count: row._count })),
      meta: {},
    }
  })

  app.get<{ Querystring: Query }>('/starter', async (request) => {
    const where = placeFilter(request.appContext.id, request.query)
    where.attributes = { path: '$.starter', equals: true }
    return list(where, { pageSize: '50', ...request.query })
  })

  app.post<{ Body: { interestIds?: unknown; city?: string } }>('/recommendations', async (request) => {
    const appId = request.appContext.id
    const ids = interests(request.body?.interestIds)
    const city = request.body?.city
    if (city !== undefined && typeof city !== 'string') badRequest('城市格式无效')
    // 在分页前按命中兴趣数排序，避免漏掉靠后的匹配地点。
    const matches = ids.map((id) => Prisma.sql`JSON_CONTAINS(tags, JSON_QUOTE(${id}))`)
    const score = matches.length ? Prisma.join(matches, ' + ') : Prisma.sql`(0 + 0)`
    const cityFilter = city?.trim() ? Prisma.sql`AND section = ${city.trim()}` : Prisma.empty
    const ranked = await prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM discover_items WHERE app_id = ${appId} AND kind = ${kind}
      AND deleted_at IS NULL AND status = 'published' ${cityFilter}
      ORDER BY (${score}) DESC, sort_order ASC, id ASC LIMIT 50`
    const rows = await prisma.discoverItem.findMany({
      where: { ...placeFilter(appId, { city }), id: { in: ranked.map((item) => item.id) } },
      include: placeGallery,
    })
    const rank = new Map(ranked.map((item, index) => [item.id, index]))
    rows.sort((a, b) => rank.get(a.id)! - rank.get(b.id)!)
    const meta = pageMeta(1, 50, rows.length)
    return {
      code: 0,
      message: 'ok',
      data: { list: rows.map((row) => presentPlace(row)), ...meta, hasMore: false },
      meta,
    }
  })

  app.get<{ Params: { id: string }; Querystring: Query }>(
    '/:id',
    { preHandler: app.optionalUser },
    async (request) => {
      const center = { lat: request.query.lat, lng: request.query.lng }
      const row = await prisma.discoverItem.findFirst({
        where: { ...placeFilter(request.appContext.id, center), id: request.params.id },
        include: placeGallery,
      })
      if (!row) notFound('地点不存在或已下架')
      const viewerState = request.currentUser
        ? await prisma.userPlace.findUnique({
            where: {
              appId_userId_placeId: { appId: row.appId, userId: request.currentUser.id, placeId: row.id },
            },
            select: { saved: true, visited: true, rating: true, isPublic: true },
          })
        : null
      return { code: 0, message: 'ok', data: { ...presentPlace(row, false, center), viewerState }, meta: {} }
    },
  )
}

export function placeInput(body: Record<string, unknown>) {
  function text(field: string, max: number, required = false) {
    const value = body[field] ?? ''
    if (typeof value !== 'string' || value.length > max || (required && !value.trim()))
      badRequest(field + ' 格式无效')
    return value.trim()
  }
  function number(field: string, min: number, max: number) {
    const value = body[field]
    if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max)
      badRequest(field + ' 超出范围')
    return value
  }
  const tag = text('tag', 64) || text('category', 100, true).slice(0, 64)
  const website = text('website', 1000)
  const url = URL.parse(website)
  if (website && (!url || !['https:', 'http:'].includes(url.protocol) || url.username || url.password))
    badRequest('请填写有效的官网地址')
  const sortOrder = number('sortOrder', 0, 2147483647)
  if (!Number.isInteger(sortOrder)) badRequest('排序必须为整数')
  const status = body.status
  if (status !== 'published' && status !== 'draft') badRequest('地点状态无效')
  if (typeof body.starter !== 'boolean') badRequest('请选择是否用于注册选点')
  return {
    title: text('name', 255, true),
    section: text('city', 64, true),
    subtitle: text('category', 100, true),
    locationName: text('area', 255),
    locationAddress: text('address', 500, true),
    latitude: number('lat', -90, 90),
    longitude: number('lng', -180, 180),
    scheduleLabel: text('hours', 255),
    description: text('description', 5000),
    rating: number('rating', 0, 5),
    sortOrder,
    status,
    tags: interests(body.interestIds),
    attributes: { website: url?.href ?? '', starter: body.starter, tag, searchTag: searchTag(tag) },
  }
}
