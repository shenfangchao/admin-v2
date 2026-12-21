import { randomBytes } from 'node:crypto'
export { digest as sha256 } from '../../auth.js'
export const randomToken = (size = 32) => randomBytes(size).toString('base64url')
