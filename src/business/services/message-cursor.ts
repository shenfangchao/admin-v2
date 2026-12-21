import { badRequest } from '../lib/errors.js'

export function messageCursor(message: { id: string; sentAt: Date }) {
  return Buffer.from(JSON.stringify([message.sentAt.toISOString(), message.id])).toString('base64url')
}
export function readMessageCursor(value: string | undefined) {
  if (!value) return undefined
  let date: Date, id: string | undefined
  if (/^\d{4}-\d{2}-\d{2}T/.test(value)) date = new Date(value)
  else {
    try {
      const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString())
      if (
        !Array.isArray(parsed) ||
        parsed.length !== 2 ||
        typeof parsed[0] !== 'string' ||
        typeof parsed[1] !== 'string' ||
        !/^[\da-f-]{36}$/i.test(parsed[1])
      )
        badRequest('消息游标无效')
      date = new Date(parsed[0])
      id = parsed[1]
    } catch {
      badRequest('消息游标无效')
    }
  }
  if (Number.isNaN(date.getTime())) badRequest('消息游标无效')
  return { date, id }
}
