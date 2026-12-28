import type { Prisma } from '@prisma/client'

export class FormError extends Error {
  constructor(
    public status: number,
    message: string,
    public reason?: string,
  ) {
    super(message)
  }
}

type Definition = {
  label: string
  group: string
  requires: string[]
  rule: string
  choices: Record<string, string>
}

export const catalog: Record<string, Definition> = {}
function define(
  key: string,
  label: string,
  group: string,
  rule: string,
  choices: Record<string, string>,
  requires: string[] = [],
) {
  catalog[key] = { label, group, rule, choices, requires }
}

const toggle = { off: '关闭', on: '开启' }
define('profile', '用户资料', '账号', '资料可见范围', { self: '仅本人', friends: '好友', all: '所有人' })
define('media', '媒体资源', '账号', '上传类型', { image: '仅图片', all: '图片、音频与视频' })
define('appleLogin', 'Apple 登录', '账号', '首次登录', { register: '自动注册', existing: '仅已有账号' }, [
  'profile',
])
define('phoneLogin', '手机登录', '账号', '验证方式', { password: '密码', sms: '验证码' }, ['profile'])
define('social', '用户关系', '社交', '关系模式', {
  request: '好友验证模式',
  follow: '关注模式',
  hybrid: '混合模式',
}, ['profile'])
define('direct', '私信', '社交', '消息接收范围', { friends: '仅互关好友' }, ['profile'])
define('groups', '普通群聊', '社交', '入群方式', { invite: '仅邀请', open: '开放加入' }, ['profile'])
define('rooms', '语聊房', '社交', '房间创建权限', { admin: '仅后台', user: '允许用户创建' }, ['profile'])
define('calls', '视频通话', '社交', '呼叫范围', { friends: '仅互关好友' }, ['profile', 'social'])
define('bottles', '漂流瓶', '社交', '限制首轮回复', toggle, ['direct'])
define('feeds', '动态', '内容', '用户发布', toggle)
define('activities', '活动', '内容', '用户创建', toggle)
define('content', '内容与视频', '内容', '用户评论', toggle)
define('places', '地点与清单', '内容', '分享范围', { private: '仅自己', friends: '好友', all: '公开' })
define('games', '游戏与排行', '互动', '排行榜来源', { score: '游戏积分', wins: '胜场' })
define('records', '记录与预算', '工具', '预算管理', toggle)
define('wallet', '金币钱包', '商业', '每日签到', toggle)
define('shop', '商城', '商业', '允许购买', toggle, ['wallet'])
define('groupFee', '建群收费', '商业', '收费方式', { once: '每次收费', quota: '含免费额度' }, [
  'groups',
  'wallet',
])
define('listFee', '清单收费', '商业', '收费方式', { once: '每次收费', quota: '含免费额度' }, [
  'places',
  'wallet',
])
define('realtime', '实时消息', '消息', '未读同步', toggle, ['profile'])
define('push', '推送通知', '消息', '消息预览', toggle, ['profile'])
define('moderation', '举报与反馈', '安全', '匿名反馈', toggle)
define('policy', '协议管理', '安全', '更新后重新确认', toggle)

export const features = Object.fromEntries(Object.entries(catalog).map(([key, d]) => [key, d.label]))
export const keys = Object.keys(catalog)
export const groups = Object.groupBy(keys, (key) => catalog[key].group)
export const roles: Record<string, string> = { owner: '应用管理员', operator: '运营人员', viewer: '只读成员' }

export function selected(value: unknown) {
  const list = [value ?? []].flat()
  if (
    list.some((k) => typeof k !== 'string' || !Object.hasOwn(catalog, k)) ||
    new Set(list).size !== list.length
  )
    throw new FormError(422, '功能标识无效或重复')
  return list as string[]
}

export function checkDependencies(enabled: string[], previous: string[] = []) {
  for (const key of enabled) {
    // 允许存量应用保留旧组合，禁止新增缺失依赖或移除正在使用的依赖。
    const missing = catalog[key].requires.filter((dep) =>
      !enabled.includes(dep) && (!previous.includes(key) || previous.includes(dep)),
    )
    if (missing.length)
      throw new FormError(
        422,
        features[key] + ' 需要同时开启 ' + missing.map((dep) => features[dep]).join('、'),
      )
  }
}

export function ruleFor(key: string, config: Prisma.JsonValue | undefined) {
  if (
    key === 'social' &&
    config &&
    typeof config === 'object' &&
    !Array.isArray(config) &&
    config.value === 'open'
  )
    return 'hybrid'
  const choices = catalog[key].choices
  if (
    config &&
    typeof config === 'object' &&
    !Array.isArray(config) &&
    typeof config.value === 'string' &&
    Object.hasOwn(choices, config.value)
  )
    return config.value
  return Object.keys(choices)[0]
}

export function navigation(json: Prisma.JsonValue) {
  return keys
    .map((key, index) => {
      const item = Array.isArray(json)
        ? json.find((row) => row && typeof row === 'object' && !Array.isArray(row) && row.key === key)
        : null
      const row = item as Prisma.JsonObject | null
      return {
        key,
        label:
          key === 'social' && row?.label === '好友关系' ? features[key] : String(row?.label || features[key]),
        group: String(row?.group || catalog[key].group),
        order: Number(row?.order ?? (index + 1) * 10),
        hidden: row?.hidden === true,
      }
    })
    .sort((a, b) => a.order - b.order)
}
