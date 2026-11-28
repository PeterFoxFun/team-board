// AES-256-GCM encryption for integration secrets (SDP token, Azure PAT, mailbox secret).
// The key comes from SUPPORT_SECRET_KEY (32 bytes, base64) and never leaves the server.
//
// Stored formats (each part base64):
//   v2:<iv>:<authTag>:<ciphertext>  – written since the security fixes. The value is bound to its
//                                     place via AAD "<teamId>:<kind>": copied into another team or
//                                     another secret slot (DB write access), it no longer decrypts.
//   v1:<iv>:<authTag>:<ciphertext>  – older values without AAD. Still readable, never written again;
//                                     they become v2 the next time the secret is replaced.
// Both formats require a 12-byte IV and a 16-byte tag. Node would otherwise accept truncated tags
// (DEP0182), which weakens the authentication to a few bytes.
import crypto from 'crypto'

export class SecretKeyError extends Error {
  constructor() {
    super('SUPPORT_SECRET_KEY is missing or invalid – see OPERATIONS.md')
    this.name = 'SecretKeyError'
  }
}

/** Where a secret belongs; part of the authenticated data of v2 values */
export interface SecretContext {
  teamId: string
  kind: string
}

const IV_BYTES = 12 // 96-bit IV, recommended for GCM
const TAG_BYTES = 16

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

// Unambiguous because kind is one of the fixed SecretKind values (no ':' in them)
function aad(context: SecretContext): Buffer {
  return Buffer.from(`${context.teamId}:${context.kind}`, 'utf8')
}

/** Strict base64 → bytes (Buffer.from would silently skip invalid characters) */
function b64(part: string): Buffer {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(part)) throw new Error('Invalid secret encoding')
  return Buffer.from(part, 'base64')
}

export function encryptSecret(plain: string, context: SecretContext, key: Buffer | null = getSecretKey()): string {
  if (!key) throw new SecretKeyError()
  const iv = crypto.randomBytes(IV_BYTES)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES })
  cipher.setAAD(aad(context))
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return ['v2', iv.toString('base64'), tag.toString('base64'), ciphertext.toString('base64')].join(':')
}

/**
 * Throws on a wrong key, a tampered value, a wrong context (v2), wrong IV/tag lengths or an
 * unknown format (GCM authenticates the data). v1 values ignore the context.
 */
export function decryptSecret(stored: string, context: SecretContext, key: Buffer | null = getSecretKey()): string {
  if (!key) throw new SecretKeyError()
  const parts = stored.split(':')
  if (parts.length !== 4 || (parts[0] !== 'v1' && parts[0] !== 'v2')) throw new Error('Unknown secret format')
  const [version, ivB64, tagB64, ctB64] = parts
  const iv = b64(ivB64), tag = b64(tagB64)
  if (iv.length !== IV_BYTES) throw new Error('Invalid secret IV length')
  if (tag.length !== TAG_BYTES) throw new Error('Invalid secret tag length')
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv, { authTagLength: TAG_BYTES })
  if (version === 'v2') decipher.setAAD(aad(context))
  decipher.setAuthTag(tag)
  return Buffer.concat([decipher.update(b64(ctB64)), decipher.final()]).toString('utf8')
}
