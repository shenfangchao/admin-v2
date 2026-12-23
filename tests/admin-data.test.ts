import { test } from 'node:test'
import assert from 'node:assert/strict'
import { PrismaClient } from '@prisma/client'
import { settings } from '../src/config.js'
import { buildApp } from '../src/app.js'
import { token, digest, hashPassword } from '../src/auth.js'

const cfg = settings()
assert.equal(cfg.dbName, 'admin_v2_test')
const image = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
)

test('后台用户详情、关系、评论、余额和永久删除', async (t) => {
  const db = new PrismaClient({ datasourceUrl: cfg.databaseUrl })
  const app = await buildApp(cfg, db)
  t.after(() => app.close())
  const password = token(),
    sid = token()
  async function tenant() {
    const key = token(),
      publicId = token().slice(0, 16)
    const app = await db.app.create({
      data: {
        name: '测试',
        publicId,
        locale: 'zh-CN',
        keys: { create: { keyHash: digest(key), prefix: key.slice(0, 6) } },
        features: {
          create: [
            'profile',
            'phoneLogin',
            'policy',
            'media',
            'moderation',
            'content',
            'rooms',
            'activities',
            'wallet',
            'games',
            'shop',
            'direct',
            'social',
            'bottles',
            'groups',
            'feeds',
            'places',
            'records',
            'realtime',
          ].map((key) => ({
            key,
            enabled: true,
            config: {},
          })),
        },
      },
    })
    return { id: app.id, headers: { 'x-app-key': key, 'x-app-id': publicId } }
  }
  const a = await tenant(),
    b = await tenant()
  const admin = await db.admin.create({
    data: { email: token() + '@example.test', role: 'PLATFORM', passwordHash: await hashPassword(password) },
  })
  await db.adminSession.create({
    data: { adminId: admin.id, appId: a.id, hash: digest(sid), expiresAt: new Date(Date.now() + 600000) },
  })
  const form = { csrf: digest('csrf:' + sid), appId: a.id, revision: '1', version: '1' }
  const adminHeaders = { cookie: 'sid=' + sid, origin: cfg.origin }
  async function post(key: string, body: Record<string, string>, status = 303) {
    const res = await app.inject({
      method: 'POST',
      url: '/admin/manage/' + key,
      headers: { ...adminHeaders, 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ ...form, ...body }).toString(),
    })
    assert.equal(
      res.statusCode,
      status,
      key + ' ' + body.action + ' ' + res.statusCode + ' ' + res.body.slice(-230),
    )
  }
  async function api(
    path: string,
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    payload?: object,
    access = '',
    status = 200,
    tenant = a,
  ) {
    const res = await app.inject({
      method,
      url: '/api/v2/' + path,
      payload,
      headers: { ...tenant.headers, ...(access ? { authorization: 'Bearer ' + access } : {}) },
    })
    assert.equal(res.statusCode, status, path + ' ' + res.statusCode)
    return res.json().data
  }
  const appId = a.id
  const email = 'admin-user@example.com'
  const u = await api('auth/register', 'POST', { email, displayName: 'Alice', password }, '', 201)
  const id = u.user.id
  const bob = await db.user.create({ data: { appId, displayName: 'Bob' } })
  const foreign = await db.user.create({ data: { appId: b.id, displayName: 'Elsewhere' } })
  const confirm = { password, confirm: 'yes' }
  const remove = { ...confirm, action: 'delete' }
  const version = async () => ({
    id,
    updatedAt: (await db.user.findUniqueOrThrow({ where: { id } })).updatedAt.toISOString(),
  })
  const info = async (key: string) => {
    const page = await app.inject({ url: '/admin/manage/' + key, headers: adminHeaders })
    assert.equal(page.statusCode, 200, key)
    return page.body
  }
  await post('profile', {
    action: 'create',
    provider: 'email',
    subject: 'initial@example.com',
    password,
    displayName: '余额测试',
    balance: '88.5',
    gender: 'female',
    birthDate: '1999-02-13',
  })
  assert.equal((await db.wallet.findFirstOrThrow({ where: { appId } })).balance.toString(), '88.5')
  const options = await app.inject({
    url: '/admin/user-options?appId=' + appId + '&q=Bob',
    headers: adminHeaders,
  })
  assert.deepEqual(options.json(), [{ id: bob.id, displayName: 'Bob' }])
  const denied = await app.inject({ url: '/admin/user-options?appId=' + b.id, headers: adminHeaders })
  assert.equal(denied.statusCode, 403)
  const relation = { action: 'addRelated', parentId: id, userId: bob.id, resource: 'followers' }
  await post('profile', { ...relation, userId: foreign.id }, 404)
  await post('profile', relation)
  const follow = await db.userFollow.findFirstOrThrow({
    where: { appId, followerId: bob.id, followingId: id },
  })
  assert.match(await info('profile?resource=followers&parentId=' + id + '&q=Bob'), /Bob/)
  await post('profile', { ...remove, id: follow.id, resource: 'following', parentId: id }, 409)
  await post('profile', { ...remove, id: follow.id, resource: 'followers', parentId: id })
  assert.equal(await db.userFollow.count({ where: { appId } }), 0)
  await post('profile', { ...relation, resource: 'following' })
  await post('profile', { ...relation, resource: 'blocked' })
  assert.equal(await db.userFollow.count({ where: { appId } }), 0)
  const block = await db.userBlock.findFirstOrThrow({ where: { appId } })
  await post('profile', { ...remove, id: block.id, resource: 'blocked', parentId: id })
  const file = new FormData()
  for (const [k, v] of Object.entries({ ...form, ...(await version()), action: 'avatar' })) file.append(k, v)
  file.append('file', new Blob([new Uint8Array(image)]), 'avatar.png')
  const request = new Request('http://localhost', { method: 'POST', body: file })
  const uploaded = await app.inject({
    method: 'POST',
    url: '/admin/manage/profile',
    headers: { ...adminHeaders, 'content-type': request.headers.get('content-type')! },
    payload: Buffer.from(await request.arrayBuffer()),
  })
  assert.equal(uploaded.statusCode, 303)
  assert.ok((await db.user.findUniqueOrThrow({ where: { id } })).avatarId)
  const next = token()
  await post('profile', {
    ...(await version()),
    ...confirm,
    action: 'resetPassword',
    provider: 'email',
    newPassword: next,
    repeatPassword: next,
  })
  await api('users/me', 'GET', undefined, u.accessToken, 401)
  await api('auth/login', 'POST', { email, password }, '', 401)
  await api('auth/login', 'POST', { email, password: next })
  await post('profile', {
    ...(await version()),
    ...confirm,
    action: 'identity',
    provider: 'email',
    subject: 'new-user@example.com',
  })
  await api('auth/login', 'POST', { email, password: next }, '', 401)
  await api('auth/login', 'POST', { email: 'new-user@example.com', password: next })
  await db.leaderboard.create({ data: { appId, key: 'runner', name: '测试榜', source: 'score' } })
  await post('profile', { ...(await version()), ...confirm, action: 'score', gameKey: 'runner', score: '12' })
  assert.deepEqual((await db.user.findUniqueOrThrow({ where: { id } })).gameScores, { runner: 12 })
  const adjustment = {
    ...(await version()),
    ...confirm,
    action: 'balance',
    balance: '123.45',
    previousBalance: '0',
    note: '测试',
  }
  await post('profile', { ...adjustment, password: 'wrong' }, 403)
  await post('profile', adjustment)
  await post('profile', adjustment, 409)
  assert.equal(
    (await db.walletTransaction.findFirstOrThrow({ where: { appId, userId: id } })).amount.toString(),
    '123.45',
  )
  const add = { action: 'addRecord', title: 'Demo', text: '内容', userId: id }
  await post('direct', { ...add, otherId: bob.id }, 403)
  const pair = { action: 'relation', userId: id, otherId: bob.id }
  await post('social', { ...pair, resource: 'requests' })
  const invitation = await db.connectionRequest.findFirstOrThrow({
    where: { appId, senderId: id, recipientId: bob.id, status: 'pending' },
  })
  await post('social', { action: 'accept', resource: 'requests', id: invitation.id })
  await post('social', { action: 'accept', resource: 'requests', id: invitation.id }, 409)
  await post('social', { ...pair, resource: 'friends' }, 409)
  for (const tab of ['following', 'followers', 'friends', 'requests', 'blocked']) {
    const html = await info('social?resource=' + tab + '&parentId=' + id + '&q=Bob')
    if (tab !== 'blocked') assert.match(html, /共 1 条/)
  }
  assert.match(await info('social?resource=friends'), /共 1 条/)
  for (const key of [
    'content',
    'feeds',
    'activities',
    'rooms',
    'groups',
    'direct',
    'bottles',
    'realtime',
    'moderation',
  ]) {
    await post(key, { ...add, ...(['direct', 'social'].includes(key) ? { otherId: bob.id } : {}) })
  }
  const content = await db.content.findFirstOrThrow({ where: { appId } })
  const comment = { action: 'addComment', targetId: content.id, userId: bob.id, text: '评论' }
  await post('content', comment)
  assert.doesNotMatch(
    await info('places?table=comments&subQ=' + encodeURIComponent('评论')),
    /评论及全部回复/,
  )
  const root = await db.comment.findFirstOrThrow({ where: { appId } })
  await post('content', { ...comment, parentId: root.id })
  await post('content', { action: 'hideComment', id: root.id })
  assert.match(await info('content?table=comments&subStatus=hidden'), /评论及全部回复/)
  await post('content', { ...remove, resource: 'comments', id: root.id })
  assert.equal(await db.comment.count({ where: { appId } }), 0)
  assert.equal((await db.content.findUniqueOrThrow({ where: { id: content.id } })).commentCount, 0)
  const pictures = new FormData()
  for (const [key, value] of Object.entries({ ...form, ...add, title: '双图测试' }))
    pictures.append(key, value)
  for (const name of ['1.png', '2.png']) pictures.append('pictures', new Blob([new Uint8Array(image)]), name)
  const submit = new Request('http://localhost', { method: 'POST', body: pictures })
  const result = await app.inject({
    method: 'POST',
    url: '/admin/manage/feeds',
    headers: { ...adminHeaders, 'content-type': submit.headers.get('content-type')! },
    payload: Buffer.from(await submit.arrayBuffer()),
  })
  assert.equal(result.statusCode, 303)
  const photos = await db.discoverMedia.findMany({
    where: { appId, discoverItemIdRelation: { title: '双图测试' } },
    orderBy: { sortOrder: 'asc' },
  })
  assert.deepEqual(
    photos.map((row) => row.sortOrder),
    [0, 1],
  )
  const place = await db.discoverItem.create({
    data: { appId, kind: 'geo_place', title: '街角书屋', attributes: {}, tags: [] },
  })
  const selection = { userId: id, placeIds: place.id, visitStatus: 'Visited', rating: 'Liked' }
  await post('places', { action: 'createList', ...selection, title: '周末阅读' })
  const list = await db.placeList.findFirstOrThrow({ where: { appId, ownerId: id } })
  await post('places', { action: 'createNote', ...selection, listId: list.id, text: '窗边的座位' })
  await post('places', { action: 'saveVisit', ...selection, isPublic: 'on' })
  await post('places', { action: 'saveReset', visited: place.id, title0: '读书', items0: place.id })
  assert.match(await info('places?resource=profiles'), /街角书屋/)
  assert.match(await info('places?resource=lists'), /周末阅读/)
  assert.match(await info('places?resource=notes'), /窗边的座位/)
  assert.match(await info('places?resource=reset'), /读书/)
  await post('places', { action: 'createList', ...selection, placeIds: foreign.id, title: '无效地点' }, 422)
  const edit = (row: { id: string; updatedAt: Date }, resource = '') => ({
    action: 'editRecord',
    id: row.id,
    resource,
    editVersion: row.updatedAt.toISOString(),
  })
  const noteRow = await db.content.findFirstOrThrow({ where: { appId, kind: 'geo_note' } })
  const noteForm = {
    ...edit(noteRow, 'notes'),
    noteVersion: digest(JSON.stringify(['Visited', 'Liked'])),
    text: '窗边第二排',
    visitStatus: 'Visited',
    rating: 'Liked',
  }
  await post('places', { ...noteForm, visitStatus: 'Want to try' }, 422)
  await post('content', { ...noteForm, resource: '' }, 409)
  await post('places', { ...noteForm, noteVersion: 'old' }, 409)
  await post('places', noteForm)
  await post('places', noteForm, 409)
  assert.match(await info('places?resource=notes'), /窗边第二排/)
  const listForm = {
    ...edit(list, 'lists'),
    title: '午后阅读',
    visibility: 'private',
    description: '两人书单',
  }
  await post(
    'places',
    { ...listForm, changePlaces: 'on', itemVersion: digest(place.id), placeIds: foreign.id },
    422,
  )
  await post('places', listForm)
  assert.equal(await db.placeListItem.count({ where: { listId: list.id } }), 1)
  const placeForm = {
    ...edit(place),
    name: '街角书屋',
    city: '杭州',
    category: '书店',
    address: '文一路',
    lat: '30',
    lng: '120',
    sortOrder: '2',
    tags: 'books',
  }
  const otherPlace = await db.discoverItem.create({
    data: { appId: b.id, kind: 'geo_place', title: '其他应用', attributes: {}, tags: [] },
  })
  await post('places', { ...placeForm, ...edit(otherPlace) }, 409)
  const staff = await db.admin.create({
    data: { email: token() + '@example.test', role: 'MEMBER', passwordHash: admin.passwordHash },
  })
  const staffSid = token()
  await db.membership.create({ data: { appId, adminId: staff.id, role: 'operator', modules: ['places'] } })
  await db.adminSession.create({
    data: { appId, adminId: staff.id, hash: digest(staffSid), expiresAt: new Date(Date.now() + 60000) },
  })
  const staffHeaders = { ...adminHeaders, cookie: 'sid=' + staffSid }
  const staffPage = await app.inject({ url: '/admin/manage/places', headers: staffHeaders })
  assert.equal(staffPage.statusCode, 200)
  assert.doesNotMatch(staffPage.body, /value="editRecord"/)
  const deniedEdit = await app.inject({
    method: 'POST',
    url: '/admin/manage/places',
    headers: { ...staffHeaders, 'content-type': 'application/x-www-form-urlencoded' },
    payload: new URLSearchParams({ ...form, ...placeForm, csrf: digest('csrf:' + staffSid) }).toString(),
  })
  assert.equal(deniedEdit.statusCode, 403)
  await post('places', placeForm)
  assert.match(await info('places'), /文一路/)
  assert.equal(await db.auditLog.count({ where: { appId, action: 'places.editRecord' } }), 3)
  assert.doesNotMatch(await info('wallet'), /value="editRecord"/)
  for (const module of ['content', 'feeds', 'activities', 'groups', 'rooms']) {
    assert.match(await info(module), /value="editRecord"/)
  }
  const room = await db.room.findFirstOrThrow({ where: { appId } })
  const cover = await db.media.create({
    data: {
      appId,
      hash: (await db.media.findFirstOrThrow({ where: { appId } })).hash,
      shared: true,
      mime: 'image/png',
      size: image.length,
    },
  })
  const coverUrl = '/api/v2/media/' + cover.id + '/content'
  await db.media.update({ where: { id: cover.id }, data: { publicUrl: coverUrl } })
  await db.room.update({ where: { id: room.id }, data: { coverUrl } })
  const editMedia = {
    ...form,
    action: 'editRecord',
    id: cover.id,
    editVersion: digest(JSON.stringify([cover.hash, null])),
    adminLabel: '房间封面',
  }
  await post('media', editMedia)
  await post('media', editMedia, 409)
  assert.match(await info('media?q=' + encodeURIComponent('房间封面')), /编辑媒体/)
  const replace = new FormData()
  for (const [k, v] of Object.entries({
    ...editMedia,
    confirmReplace: 'on',
    editVersion: digest(JSON.stringify([cover.hash, '房间封面'])),
  }))
    replace.append(k, v)
  replace.append('file', new Blob([new Uint8Array(Buffer.concat([image, Buffer.of(0)]))]), 'new.png')
  const replacement = new Request('http://localhost', { method: 'POST', body: replace })
  const replaced = await app.inject({
    method: 'POST',
    url: '/admin/manage/media',
    headers: { ...adminHeaders, 'content-type': replacement.headers.get('content-type')! },
    payload: Buffer.from(await replacement.arrayBuffer()),
  })
  assert.equal(replaced.statusCode, 303)
  const currentCover = await db.media.findUniqueOrThrow({ where: { id: cover.id } })
  assert.notEqual(currentCover.hash, cover.hash)
  assert.equal(currentCover.publicUrl, coverUrl)
  await post('media', { ...remove, id: cover.id }, 409)
  const event = await db.discoverItem.findFirstOrThrow({ where: { appId, kind: 'activity' } })
  const direct = await db.conversation.findFirstOrThrow({ where: { appId } })
  for (const [key, resource, parentId] of [
    ['rooms', 'members', room.id],
    ['rooms', 'messages', room.id],
    ['rooms', 'reservations', room.id],
    ['activities', 'participants', event.id],
    ['direct', 'messages', direct.id],
  ]) {
    await post(key, { ...relation, resource, parentId, text: 'hello' })
    assert.match(await info(key + '?resource=' + resource + '&parentId=' + parentId), /永久删除/)
  }
  const outsider = await db.user.create({ data: { appId, displayName: 'Outsider' } })
  const group = await db.chatGroup.findFirstOrThrow({ where: { appId } })
  const message = {
    action: 'addRelated',
    resource: 'messages',
    text: '群内测试',
    parentId: group.id,
    userId: id,
  }
  async function senderOptions(scope: string, parentId: string, resource = 'messages') {
    const response = await app.inject({
      url: '/admin/user-options?' + new URLSearchParams({ appId, scope, parentId, resource }),
      headers: adminHeaders,
    })
    assert.equal(response.statusCode, 200)
    return response
      .json()
      .map((user: { id: string }) => user.id)
      .sort()
  }
  assert.match(await info('direct?q=Bob'), /Alice ↔ Bob|Bob ↔ Alice/)
  assert.match(await info('groups'), /Alice/)
  assert.match(await info('rooms?resource=reservations&parentId=' + room.id), /Bob/)
  assert.deepEqual(await senderOptions('direct', direct.id), [id, bob.id].sort())
  assert.deepEqual(await senderOptions('rooms', room.id), [id, bob.id].sort())
  assert.deepEqual(await senderOptions('groups', group.id), [id])
  const roomMember = { ...relation, resource: 'members', parentId: room.id }
  const reservation = { ...roomMember, resource: 'reservations' }
  for (const entry of [roomMember, reservation]) {
    const choices = await senderOptions('rooms', room.id, entry.resource)
    assert.ok(choices.includes(outsider.id))
    assert.ok(!choices.includes(id) && !choices.includes(bob.id))
    await post('rooms', entry, 409)
  }
  await db.roomReservation.updateMany({
    where: { appId, roomId: room.id, userId: bob.id },
    data: { status: 'cancelled', cancelledAt: new Date() },
  })
  assert.ok((await senderOptions('rooms', room.id, 'reservations')).includes(bob.id))
  assert.ok(!(await senderOptions('rooms', room.id, 'members')).includes(bob.id))
  await post('rooms', reservation)
  await post('direct', { ...message, parentId: direct.id, userId: outsider.id }, 404)
  await post('rooms', { ...message, parentId: room.id })
  await db.roomMember.updateMany({
    where: { appId, roomId: room.id, userId: bob.id },
    data: { leftAt: new Date(), activeUserKey: null },
  })
  assert.deepEqual(await senderOptions('rooms', room.id), [id])
  await post('rooms', { ...message, parentId: room.id, userId: bob.id }, 422)
  assert.ok((await senderOptions('rooms', room.id, 'members')).includes(bob.id))
  assert.ok(!(await senderOptions('rooms', room.id, 'reservations')).includes(bob.id))
  await post('rooms', roomMember)
  await post('rooms', roomMember, 409)
  await post('groups', { ...message, userId: outsider.id }, 404)
  await post('groups', message)
  const sent = await db.chatGroupMessage.findFirstOrThrow({ where: { groupId: group.id } })
  assert.match(await info('groups?resource=messages&parentId=' + group.id), /群内测试/)
  const eraseMessage = { ...remove, resource: 'messages', parentId: group.id, id: sent.id }
  await post('groups', { ...eraseMessage, parentId: room.id }, 409)
  await post('groups', eraseMessage)
  assert.equal(await db.chatGroupMessage.count({ where: { id: sent.id } }), 0)
  await post('groups', message)
  assert.equal(
    (await db.chatGroupMessage.findFirstOrThrow({ where: { groupId: group.id } })).seq,
    sent.seq + 1,
  )
  const invite = { action: 'addRelated', parentId: group.id, resource: 'members', userId: bob.id }
  const blockedUser = await db.user.findFirstOrThrow({ where: { appId, displayName: '余额测试' } })
  await db.userBlock.create({ data: { appId, blockerId: blockedUser.id, blockedId: id } })
  await post('groups', { ...invite, userId: blockedUser.id }, 403)
  const candidates = () => senderOptions('groups', group.id, 'members')
  assert.deepEqual(await candidates(), [bob.id, outsider.id].sort())
  await post('groups', { ...invite, userId: foreign.id }, 404)
  await post('groups', invite)
  await post('groups', invite, 409)
  assert.deepEqual(await candidates(), [outsider.id])
  assert.match(await info('groups?resource=members&parentId=' + group.id + '&q=Bob'), /Bob/)
  const membership = await db.chatGroupMember.findFirstOrThrow({
    where: { groupId: group.id, userId: bob.id },
  })
  assert.equal(membership.joinedSeq, sent.seq + 1)
  const kick = { ...remove, parentId: group.id, resource: 'members', id: String(membership.id) }
  await post('groups', { ...kick, parentId: room.id }, 409)
  await post('groups', kick)
  assert.deepEqual(await candidates(), [bob.id, outsider.id].sort())
  await post('groups', { ...message, userId: bob.id }, 404)
  const owner = await db.chatGroupMember.findFirstOrThrow({ where: { groupId: group.id } })
  await post('groups', { ...kick, id: String(owner.id) }, 409)
  await post('groups', invite)
  await post('groups', kick, 409)
  for (const key of [
    'wallet?resource=products',
    'wallet?resource=purchases',
    'shop?resource=inventory',
    'shop?resource=orders',
    'places?resource=notes',
    'profile?resource=logins',
  ])
    await info(key)
  await post('activities', { ...remove, id: event.id, updatedAt: event.updatedAt.toISOString() })
  assert.equal(await db.discoverParticipant.count({ where: { appId } }), 0)
  const product = await db.catalogProduct.create({
    data: {
      appId,
      type: 'avatar_frame',
      name: '边框',
      code: 'frame',
      imageUrl: 'https://example.test/test.png',
      price: 1,
      attributes: {},
    },
  })
  await post('shop', { action: 'addRelated', resource: 'inventory', productId: product.id, userId: bob.id })
  assert.equal(await db.inventoryItem.count({ where: { appId } }), 1)
  await post('shop', { ...remove, id: product.id, updatedAt: product.updatedAt.toISOString() })
  assert.equal(await db.inventoryItem.count({ where: { appId } }), 0)
  const transactionId = token()
  await db.purchaseTransaction.create({
    data: { appId, userId: id, transactionId, productId: 'iap', amountGranted: 1, metadata: {} },
  })
  const edges = await db.userFollow.findMany({
    where: { appId, followerId: { in: [id, bob.id] }, followingId: { in: [id, bob.id] } },
  })
  assert.equal(edges.length, 2)
  await post('social', { ...remove, resource: 'friends', id: edges[0].id, reverseId: edges[1].id })
  await post('direct', { ...message, parentId: direct.id, userId: id }, 403)
  await post('social', { ...pair, resource: 'followers' })
  await post('social', { ...pair, resource: 'friends' })
  await post('social', { ...pair, resource: 'blocked' })
  assert.match(await info('social?resource=friends&parentId=' + id), /共 0 条/)
  await post('profile', { ...remove, ...(await version()), confirm: 'no' }, 403)
  await post('profile', { ...remove, ...(await version()) })
  assert.equal(await db.user.findUnique({ where: { id } }), null)
  assert.equal(await db.walletTransaction.count({ where: { appId, userId: id } }), 0)
  assert.equal(await db.content.count({ where: { appId, authorId: id } }), 0)
  assert.equal(await db.media.count({ where: { appId, ownerId: id } }), 0)
  assert.ok(await db.user.findUnique({ where: { id: bob.id } }))
  assert.ok(await db.user.findUnique({ where: { id: foreign.id } }))
  assert.ok(await db.appSetting.findFirst({ where: { appId, key: 'redeemed:' + digest(transactionId) } }))
  const logs = JSON.stringify(await db.auditLog.findMany({ where: { appId } }))
  assert.ok(!logs.includes(password) && !logs.includes(next))
  const erase = async (publicId: string) =>
    app.inject({
      url: '/admin/apps/delete',
      method: 'POST',
      headers: { ...adminHeaders, 'content-type': 'application/x-www-form-urlencoded' },
      payload: new URLSearchParams({ ...form, ...confirm, publicId }).toString(),
    })
  assert.equal((await erase('wrong-id')).statusCode, 409)
  assert.equal((await erase(a.headers['x-app-id'])).statusCode, 303)
  assert.equal(await db.app.findUnique({ where: { id: appId } }), null)
  assert.ok(await db.app.findUnique({ where: { id: b.id } }))
  assert.equal(await db.user.count({ where: { appId } }), 0)
  assert.equal(await db.appSetting.count({ where: { appId } }), 0)
  assert.ok(await db.auditLog.findFirst({ where: { appId, action: 'app.delete' } }))
})
