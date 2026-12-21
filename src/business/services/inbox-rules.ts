import type { Tx } from '../../accounts.js'

export const inboxTypes: Record<string, string> = {
  system: '系统通知',
  connection_request: '收到好友申请',
  connection_accepted: '好友申请通过',
  connection_declined: '好友申请被拒绝',
  follow: '新增关注',
  user_like: '个人资料获赞',
  room_invite: '房间邀请',
  daily_check_in: '每日签到提醒',
  note_like: '笔记获赞',
  note_comment: '笔记评论',
  list_accepted: '清单邀请通过',
  list_declined: '清单邀请被拒绝',
}

export function inboxType(type: string, body: string) {
  if (type === 'connection_request_result' && (body === 'accepted' || body === 'declined')) {
    return 'connection_' + body
  }
  return type
}

export type InboxRule = {
  enabled: boolean
  title: string
  body: string
}

export async function inboxRules(db: Tx, appId: string) {
  const row = await db.appSetting.findUnique({ where: { appId_key: { appId, key: 'inbox_rules' } } })
  const rules: Record<string, InboxRule> = {}
  if (row?.value && typeof row.value === 'object' && !Array.isArray(row.value)) {
    for (const [key, value] of Object.entries(row.value)) {
      if (!Object.hasOwn(inboxTypes, key) || !value || typeof value !== 'object' || Array.isArray(value)) continue
      if (typeof value.title !== 'string' || typeof value.body !== 'string') continue
      rules[key] = { enabled: value.enabled !== false, title: value.title, body: value.body }
    }
  }
  return { rules, version: row?.updatedAt.toISOString() ?? 'new' }
}

export function renderInboxText(template: string, values: Record<string, string>) {
  return template.replace(/{{(actorName|title|body)}}/g, (_, key) => values[key])
}
