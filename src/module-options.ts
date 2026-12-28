import { guestCatalog, configuredGuestPermissions } from './guest-permissions.js'
import { signupConfig, type Tx, type Body } from './accounts.js'
import { FormError } from './catalog.js'
import { saveSettingFields } from './settings-fields.js'

const keys = new Map([
  ['rooms', 'room_mic'], ['profile', 'profile_options'],
  ['places', 'place_options'], ['games', 'game_rewards'],
])
export const publicOptionKeys = ['room_mic', 'profile_options', 'place_options']
export const ratings = ['Disliked', 'Okay', 'Liked', 'Favorite']
export const rewards = [
  { key: 'detective', name: '大侦探', threshold: 80, max: 100, step: 10 },
  { key: 'ocean', name: '海洋寻宝', threshold: 1000, max: 2147483647, step: 1 },
]
export function moduleOptions(rows: { key: string; value: unknown }[]) {
  const read = (key: string) => (rows.find(row => row.key === key)?.value ?? {}) as Record<string, unknown>
  const profile = read('profile_options')
  const room = read('room_mic')
  const places = read('place_options')
  return {
    voiceIntro: profile.voiceIntro !== false,
    voiceTag: profile.voiceTag === true,
    recordings: profile.recordings !== false,
    guestPermissions: configuredGuestPermissions(profile),
    guestPreview: profile.guestPreview === true,
    guestFavorites: profile.guestFavorites === true,
    guestRecommendations: profile.guestRecommendations === true,
    guestTicket: profile.guestTicket === true,
    limit: typeof room.limit === 'number' && Number.isSafeInteger(room.limit) && room.limit > 0 ? room.limit : 0,
    muted: room.muted !== false,
    textLimit: Number(room.textLimit) || 120,
    reactions: Array.isArray(room.reactions) ? room.reactions.filter(r => typeof r === 'string') : ['👏', '👋', '💗', '✨'],
    ratings: Array.isArray(places.ratings) ? ratings.filter(r => (places.ratings as unknown[]).includes(r)) : ratings,
  }
}

export async function readOptions(tx: Tx, appId: string) {
  return moduleOptions(await tx.appSetting.findMany({ where: { appId, key: { in: publicOptionKeys } } }))
}

export async function optionForm(tx: Tx, appId: string, module: string) {
  const key = keys.get(module)
  if (!key) return null
  const row = await tx.appSetting.findUnique({ where: { appId_key: { appId, key } } })
  const products = module === 'games' ? await tx.catalogProduct.findMany({
    where: { appId, type: 'avatar_frame', active: true, deletedAt: null },
    select: { id: true, name: true, code: true }, orderBy: { name: 'asc' },
  }) : []
  const active = module === 'profile'
    ? await tx.appFeature.findMany({ where: { appId, enabled: true }, select: { key: true } }) : []
  const permissions = guestCatalog.map(item => ({
    ...item, available: item.modules.every(key => active.some(feature => feature.key === key)),
    dependencies: item.requires?.map(key => guestCatalog.find(entry => entry.key === key)!.label).join('、'),
  }))
  return { permissions, version: row?.updatedAt.toISOString() ?? 'new', options: moduleOptions(row ? [row] : []),
    products, rewards, ratings, values: row?.value ?? {} }
}

export async function saveOptions(tx: Tx, appId: string, module: string, body: Body) {
  const key = keys.get(module)
  if (!key || !body.optionVersion) throw new FormError(422, '请刷新规则页面')
  function integer(name: string, min: number, max: number) {
    const value = Number(body[name])
    if (typeof body[name] !== 'string' || !/^\d+$/.test(body[name]) || value < min || value > max)
      throw new FormError(422, '请检查规则数值范围')
    return value
  }
  let fields: Record<string, boolean | number | string | string[]> = {}
  if (module === 'rooms') {
    const reactions = [...new Set(String(body.reactions ?? '').split(/\s+/).filter(Boolean))]
    if (reactions.length > 32 || reactions.some(r => r.length > 32 || [...new Intl.Segmenter().segment(r)].length !== 1))
      throw new FormError(422, '最多支持 32 个单字符表情')
    const limit = integer('limit', 0, 2147483647)
    if (!limit) {
      const runtime = await tx.appSetting.findUnique({ where: { appId_key: { appId, key: 'room_runtime' } } })
      if ((runtime?.value as { rtcEnabled?: boolean } | null)?.rtcEnabled)
        throw new FormError(422, '请先关闭实时语音再取消固定麦位')
    }
    fields = { limit, textLimit: integer('textLimit', 1, 500),
      reactions, muted: body.muted === 'on' }
  } else if (module === 'profile') {
    if (body.voiceIntro !== 'on' && (await signupConfig(tx, appId)).steps.includes('voiceIntroId'))
      throw new FormError(422, '请先取消注册必填语音介绍')
    fields = { voiceIntro: body.voiceIntro === 'on', recordings: body.recordings === 'on',
      voiceTag: body.voiceTag === 'on',
      guestPreview: body.guestPreview === 'on',
      guestFavorites: body.guestFavorites === 'on', guestRecommendations: body.guestRecommendations === 'on',
      guestTicket: body.guestTicket === 'on' }
    if (body.guestPermissionForm === '1') {
      const items = body.guestPermissions ?? []
      const input = Array.isArray(items) ? items : [items]
      const selected = configuredGuestPermissions({ guestPermissions: input })
      if (selected.length !== input.length) throw new FormError(422, '未知或重复的游客权限')
      const form = await optionForm(tx, appId, module)
      for (const item of form!.permissions) {
        if (!selected.includes(item.key)) continue
        if (!item.available && !form!.options.guestPermissions.includes(item.key))
          throw new FormError(422, '请先启用对应模块：' + item.label)
        if (item.requires?.some(key => !selected.includes(key)))
          throw new FormError(422, item.label + '需要同时勾选：' + item.dependencies)
      }
      fields.guestPermissions = selected
    }
  } else if (module === 'places') {
    fields.ratings = ratings.filter(r => body[r] === 'on')
  } else {
    for (const reward of rewards) {
      const id = body[reward.key]
      if (typeof id !== 'string' || (!['legacy', 'off'].includes(id) && !await tx.catalogProduct.count({
        where: { appId, id, type: 'avatar_frame', active: true, deletedAt: null },
      }))) throw new FormError(422, '请选择本应用在售头像框')
      const score = integer(reward.key + 'Score', 1, reward.max)
      if (score % reward.step) throw new FormError(422, '奖励分数不符合游戏步长')
      fields[reward.key] = id
      fields[reward.key + 'Score'] = score
      fields[reward.key + 'Days'] = integer(reward.key + 'Days', 1, 24855)
    }
  }
  await saveSettingFields(tx, appId, key, fields, String(body.optionVersion))
  return { key, fields }
}
