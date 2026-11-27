// AES-256-GCM encryption for integration secrets (SDP token, Azure PAT, mailbox secret).
// Format of a stored value: v1:<iv b64>:<authTag b64>:<ciphertext b64>
// The key comes from SUPPORT_SECRET_KEY (32 bytes, base64) and never leaves the server.
import crypto from 'crypto'

export class SecretKeyError extends Error {
  constructor() {
    super('SUPPORT_SECRET_KEY is missing or invalid – see OPERATIONS.md')
    this.name = 'SecretKeyError'
  }
}

/** Decodes a base64 key; anything that is not exactly 32 bytes is rejected */
export function parseSecretKey(value: string | undefined): Buffer | null {
  if (!value) return null
  const trimmed = value.trim()
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) return null
  const buf = Buffer.from(trimmed, 'base64')
  return buf.length === 32 ? buf : null
}

/** Key from the environment, or null when it is missing/invalid */
export function getSecretKey(): Buffer | null {
  return parseSecretKey(process.env.SUPPORT_SECRET_KEY)
}

export function encryptSecret(plain: string, key: Buffer | null = getSecretKey()): string {
  if (!key) throw new SecretKeyError()
  const iv = crypto.randomBytes(12) // 96-bit IV, recommended for GCM
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return ['v1', iv.toString('base64'), tag.toString('base64'), ciphertext.toString('base64')].join(':')
}

/** Throws on a wrong key, a tampered value or an unknown format (GCM authenticates the data) */
export function decryptSecret(stored: string, key: Buffer | null = getSecretKey()): string {
  if (!key) throw new SecretKeyError()
  const parts = stored.split(':')
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('Unknown secret format')
  const [, ivB64, tagB64, ctB64] = parts
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64'))
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64')), decipher.final()]).toString('utf8')
}
