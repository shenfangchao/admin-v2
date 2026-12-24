import { readOptions } from './module-options.js'
import { saveSettingFields } from './settings-fields.js'
import { type Tx, type Body, textField } from './accounts.js'
import { contains, Grid, newest } from './grid.js'
import { attachments } from './admin-media.js'
import { FormError } from './catalog.js'
import { lockActiveUsers } from './business/services/social-common.js'
import { placeFilter } from './business/routes/places.js'
import { visibleNotes } from './business/routes/place-notes.js'
import { parseRule, checkPlaces } from './business/routes/place-actions.js'

export const placePages = {
  lists: '地点清单',
  notes: '地点笔记',
  profiles: '地点用户',
  reset: '重置设置',
}
const person = { select: { id: true, displayName: true, avatarId: true } }
const place = { select: { id: true, title: true, status: true, section: true } }

export async function placePanel(db: Tx, appId: string, grid: Grid) {
  const term = contains(grid.q)
  const page = grid.resource
  const available = placeFilter(appId, {})
  const places = await db.discoverItem.findMany({
    where: available,
    orderBy: [{ title: 'asc' }, { id: 'asc' }],
    select: place.select,
  })
  if (page === 'profiles') {
    grid.placeholder = '昵称或用户 ID'
    const where = {
      appId,
      status: 'active',
      deletedAt: null,
      OR: grid.q ? [{ id: term }, { displayName: term }] : undefined,
      attributes: grid.facet ? { path: '$.city', string_contains: grid.facet } : undefined,
    }
    const users = await db.user.findMany({
      where,
      orderBy: newest,
      ...grid.range(await db.user.count({ where })),
      select: { ...person.select, attributes: true },
    })
    const ids = users.map((u) => u.id)
    const relations = await db.userPlace.findMany({
      where: {
        appId,
        userId: { in: ids },
        isPublic: true,
        place: available,
        OR: [{ saved: true }, { visited: true }],
      },
      select: { userId: true, place },
    })
    const notes = await db.placeNote.findMany({
      where: { appId, content: { ...visibleNotes(appId, [], '', 'all'), visibility: 'place', authorId: { in: ids } } },
      select: { place, content: { select: { authorId: true } } },
    })
    const rows = users.map((user) => {
      const saved = relations.filter((r) => r.userId === user.id)
      const posts = notes.filter((n) => n.content.authorId === user.id)
      const distinct = new Map([...saved, ...posts].map((r) => [r.place.id, r.place.title]))
      return {
        ...user,
        city: (user.attributes as { city?: string })?.city,
        places: [...distinct.values()],
        relations: saved.length,
        notes: posts.length,
      }
    })
    return { rows, places }
  }
  if (page === 'reset') {
    const config = await db.appSetting.findUnique({ where: { appId_key: { appId, key: 'place_reset' } } })
    return { places, rule: parseRule(config?.value ?? { enabled: false, visited: [], lists: [] }) }
  }
  const status = grid.filter({ published: '已发布', hidden: '已隐藏' })
  const state = status === 'hidden' ? { in: ['hidden', 'draft'] } : status
  if (page === 'lists') {
    grid.placeholder = '清单、创建者或地点'
    const where = {
      appId,
      status: state,
      visibility: grid.facet || undefined,
      OR: grid.q
        ? [
            { id: term },
            { title: term },
            { owner: { displayName: term } },
            { items: { some: { place: { title: term } } } },
          ]
        : undefined,
    }
    const rows = await db.placeList.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      ...grid.range(await db.placeList.count({ where })),
      include: {
        owner: person,
        items: { orderBy: { position: 'asc' }, select: { place } },
        members: { include: { user: person } },
        notes: {
          where: { content: { deletedAt: null } },
          select: { content: { select: { body: true, id: true } } },
        },
      },
    })
    return { rows, places }
  }
  grid.placeholder = '地点、作者、笔记或编号'
  const where = {
    appId,
    kind: 'geo_note',
    deletedAt: null,
    status: state,
    placeNote: { appId, visitStatus: grid.facet || undefined },
    OR: grid.q
      ? [
          { id: term },
          { body: term },
          { authorIdRelation: { displayName: term } },
          { placeNote: { place: { title: term } } },
        ]
      : undefined,
  }
  const rows = await db.content.findMany({
    where,
    ...grid.range(await db.content.count({ where })),
    orderBy: newest,
    include: {
      authorIdRelation: person,
      placeNote: { include: { place, list: { select: { title: true } } } },
      contentMediaByContentId: {
        orderBy: { sortOrder: 'asc' },
        select: { mediaId: true, mediaIdRelation: { select: { mime: true } } },
      },
    },
  })
  const lists = await db.placeList.findMany({
    where: { appId, status: 'published' },
    select: { id: true, title: true, owner: person },
    orderBy: { title: 'asc' },
  })
  return { rows, places, lists }
}

function ids(value: unknown) {
  if (!value) return []
  return [...new Set((Array.isArray(value) ? value : [value]).map((v) => textField(v, 36)))]
}

export async function createPlaceData(tx: Tx, appId: string, action: string, body: Body, mediaRule: string) {
  if (action === 'saveReset') {
    const lists = []
    for (let i = 0; i < 10; i++) {
      const title = textField(body['title' + i], 100, true)
      const placeIds = ids(body['items' + i])
      if (title || placeIds.length) lists.push({ title, placeIds })
    }
    const value = parseRule({ enabled: body.enabled === 'on', visited: ids(body.visited), lists })
    await checkPlaces(tx, appId, value)
    const key = 'place_reset'
    await saveSettingFields(tx, appId, key, value)
    return { action, id: key }
  }
  const userId = textField(body.userId, 36)
  await lockActiveUsers(tx, appId, [userId])
  const placeIds = ids(body.placeIds)
  if (
    (await tx.discoverItem.count({ where: { ...placeFilter(appId, {}), id: { in: placeIds } } })) !==
    placeIds.length
  )
    throw new FormError(422, '包含无效或已下架地点')
  const isNote = action === 'createNote'
  const files = await attachments(tx, appId, body, userId, mediaRule, isNote, isNote)
  if (action === 'createList') {
    const list = await tx.placeList.create({
      data: {
        appId,
        ownerId: userId,
        title: textField(body.title, 100),
        description: textField(body.description, 500, true),
        visibility: body.visibility === 'public' ? 'public' : 'private',
        coverId: files[0]?.id,
        items: { create: placeIds.map((placeId, position) => ({ placeId, position })) },
      },
    })
    return { action, id: list.id }
  }
  if (placeIds.length !== 1) throw new FormError(422, '请选择一个地点')
  const placeId = placeIds[0]
  const visitStatus = body.visitStatus === 'Visited' ? 'Visited' : 'Want to try'
  const rating = textField(body.rating, 16, true) || null
  if (rating && (visitStatus !== 'Visited' || !(await readOptions(tx, appId)).ratings.includes(rating)))
    throw new FormError(422, '请在已到访后选择有效评价')
  const keys = { appId, userId, placeId }
  if (action === 'saveVisit') {
    const data = { saved: true, visited: visitStatus === 'Visited', isPublic: body.isPublic === 'on', rating }
    await tx.userPlace.upsert({
      where: { appId_userId_placeId: keys },
      create: { ...keys, ...data },
      update: data,
    })
    return { action, id: userId, placeId }
  }
  const listId = textField(body.listId, 36, true) || null
  if (listId) {
    await tx.placeList.findFirstOrThrow({
      where: {
        appId,
        id: listId,
        status: 'published',
        OR: [{ ownerId: userId }, { members: { some: { userId, accepted: true } } }],
      },
    })
    const last = await tx.placeListItem.aggregate({ where: { listId }, _max: { position: true } })
    await tx.placeListItem.upsert({
      where: { listId_placeId: { listId, placeId } },
      create: { listId, placeId, position: (last._max.position ?? -1) + 1 },
      update: {},
    })
  }
  const note = await tx.content.create({
    data: {
      appId,
      kind: 'geo_note',
      authorId: userId,
      body: textField(body.text, 2000),
      visibility: 'place',
      publishedAt: new Date(),
      tags: [],
      attributes: {},
      placeNote: { create: { appId, placeId, listId, visitStatus, rating } },
      contentMediaByContentId: { create: files.map((f, sortOrder) => ({ appId, mediaId: f.id, sortOrder })) },
    },
  })
  if (visitStatus === 'Visited')
    await tx.userPlace.upsert({
      where: { appId_userId_placeId: keys },
      create: { ...keys, visited: true },
      update: { visited: true },
    })
  return { action, id: note.id }
}

// 运营及只读成员沿用原来的公开清单和笔记摘要权限。
export async function readPlaceRows(db: Tx, appId: string, grid: Grid) {
  const term = contains(grid.q)
  const status = grid.filter({ published: '已发布', hidden: '已隐藏', draft: '草稿' })
  if (grid.resource === 'lists') {
    grid.placeholder = '公开清单、作者或编号'
    const where = {
      appId,
      visibility: 'public',
      status,
      OR: grid.q ? [{ id: term }, { title: term }, { owner: { displayName: term } }] : undefined,
    }
    const rows = await db.placeList.findMany({
      where,
      orderBy: newest,
      ...grid.range(await db.placeList.count({ where })),
      select: { title: true, status: true, owner: person },
    })
    return rows.map((r) => ({ name: r.owner.displayName, text: r.title, status: r.status }))
  }
  grid.placeholder = '笔记内容、作者或编号'
  const where = {
    appId,
    kind: 'geo_note',
    deletedAt: null,
    status,
    OR: grid.q ? [{ id: term }, { body: term }, { authorIdRelation: { displayName: term } }] : undefined,
  }
  const rows = await db.content.findMany({
    where,
    orderBy: newest,
    ...grid.range(await db.content.count({ where })),
    select: { body: true, status: true, authorIdRelation: person },
  })
  return rows.map((r) => ({ name: r.authorIdRelation.displayName, text: r.body, status: r.status }))
}
