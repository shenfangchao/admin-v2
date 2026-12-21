import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'

const derive = promisify(scrypt)
export function token() {
  return randomBytes(32).toString('base64url')
}
export function digest(text: string) {
  return createHash('sha256').update(text).digest('hex')
}
export async function hashPassword(password: string, salt = token()) {
  const hash = (await derive(password, salt, 64)) as Buffer
  return salt + ':' + hash.toString('hex')
}
export async function matches(password: string, stored?: string) {
  const value = await hashPassword(password, stored?.split(':')[0])
  return (
    !!stored && stored.length === value.length && timingSafeEqual(Buffer.from(value), Buffer.from(stored))
  )
}
