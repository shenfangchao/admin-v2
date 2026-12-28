// 按能力登记路由模板。新增条目不会自动加入任何应用的授权列表。
type Permission = {
  key: string
  label: string
  modules: string[]
  routes: string[]
  requires?: string[]
  media?: string[]
}

function toggle(path: string) {
  return ['PUT ' + path, 'DELETE ' + path]
}

export const guestCatalog: Permission[] = [
  { key: 'users.list', label: '浏览用户列表', modules: ['social'], routes: ['GET /users', 'GET /social'], media: ['profile'] },
  { key: 'users.detail', label: '查看用户主页', modules: ['social'], routes: ['GET /users/:id', 'GET /social/:id'], media: ['profile'] },
  { key: 'voices.play', label: '播放公开录音和个人介绍', modules: ['social', 'media'], routes: [], media: ['profile', 'social'] },
  { key: 'users.favorite', label: '收藏和取消收藏用户', modules: ['social'], routes: [...toggle('/users/:id/favorite'), ...toggle('/social/:id/favorite')] },
  { key: 'users.like', label: '点赞和取消点赞用户', modules: ['social'], routes: [...toggle('/users/:id/like'), ...toggle('/social/:id/like')] },
  { key: 'users.friends', label: '查看好友列表', modules: ['social'], routes: ['GET /users/me/friends', 'GET /social/me/friends'], media: ['profile'] },
  { key: 'rooms.list', label: '浏览开放房间', modules: ['rooms'], routes: ['GET /rooms'], media: ['rooms'] },
  { key: 'rooms.join', label: '以听众身份进入免费语聊房', modules: ['rooms'], requires: ['rooms.list'],
    routes: ['GET /rooms/:id', ...toggle('/rooms/:id/membership'), 'POST /rooms/:id/heartbeat', 'POST /rooms/:id/rtc-token', 'GET /rooms/:id/messages'], media: ['profile'] },
  { key: 'messages.send', label: '好友私信（文字和表情）', modules: ['direct', 'social'], requires: ['users.friends', 'users.detail'],
    routes: ['GET /conversations', 'POST /conversations', 'GET /conversations/:id/messages', 'POST /conversations/:id/messages', 'POST /conversations/:id/read'] },
  { key: 'posts.list', label: '浏览动态列表', modules: ['feeds'], routes: ['GET /discover'], media: ['feeds'] },
  { key: 'posts.detail', label: '查看动态详情', modules: ['feeds'], routes: ['GET /discover/:id'], media: ['feeds'] },
  { key: 'posts.favorite', label: '收藏和取消收藏动态', modules: ['feeds'], routes: toggle('/discover/:id/favorite') },
  { key: 'posts.like', label: '点赞和取消点赞动态', modules: ['feeds'], routes: toggle('/discover/:id/like') },
  { key: 'contents.list', label: '浏览内容列表', modules: ['content'], routes: ['GET /contents'], media: ['content'] },
  { key: 'contents.detail', label: '查看内容详情', modules: ['content'], routes: ['GET /contents/:id'], media: ['content'] },
  { key: 'contents.favorite', label: '收藏和取消收藏内容', modules: ['content'], routes: toggle('/contents/:id/bookmark') },
  { key: 'places.list', label: '浏览地图和地点列表', modules: ['places'], routes: ['GET /places', 'GET /places/cities', 'GET /places/starter'], media: ['places'] },
  { key: 'places.detail', label: '查看地点详情', modules: ['places'], routes: ['GET /places/:id'], media: ['places'] },
  { key: 'places.recommendations', label: '查询地点推荐', modules: ['places'], routes: ['POST /places/recommendations'], media: ['places'] },
  { key: 'activities.list', label: '浏览活动', modules: ['activities'], routes: ['GET /activities'], media: ['activities'] },
  { key: 'activities.detail', label: '查看活动详情', modules: ['activities'], routes: ['GET /activities/:id'], media: ['activities'] },
  { key: 'groups.list', label: '浏览群组', modules: ['groups'], routes: ['GET /groups'] },
  { key: 'groups.detail', label: '查看群组详情', modules: ['groups'], routes: ['GET /groups/:id'] },
]

// 仅兼容已有的旧版浏览开关。显式空数组表示关闭全部可选能力。
const legacyPreview = ['users.list', 'users.detail', 'voices.play', 'rooms.list']

export function configuredGuestPermissions(profile: Record<string, unknown>) {
  const saved = profile.guestPermissions
  if (saved === undefined && profile.guestPreview === true) return [...legacyPreview]
  if (!Array.isArray(saved)) return []
  return guestCatalog.filter(item => saved.includes(item.key)).map(item => item.key)
}

export function effectiveGuestPermissions(saved: string[], features: string[]) {
  const enabled = new Set(saved)
  // 关闭依赖时同步收回下游权限，不改写已保存的配置。
  let changed = true
  while (changed) {
    changed = false
    for (const item of guestCatalog) {
      if (!enabled.has(item.key)) continue
      if (item.modules.some(key => !features.includes(key)) || item.requires?.some(key => !enabled.has(key))) {
        enabled.delete(item.key)
        changed = true
      }
    }
  }
  return guestCatalog.filter(item => enabled.has(item.key)).map(item => item.key)
}

export function guestRouteAllowed(keys: string[], route: string) {
  return guestCatalog.some(item => keys.includes(item.key) &&
    (item.routes.includes(route) || (route === 'GET /media/:id/content' && item.media?.length)))
}
