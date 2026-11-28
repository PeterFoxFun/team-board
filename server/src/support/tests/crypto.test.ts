import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'crypto'
import { decryptSecret, encryptSecret, parseSecretKey, SecretKeyError, type SecretContext } from '../crypto'
import { dbGet, dbRun } from '../../db'
import { maskedSecrets, readSecret, storeSecret } from '../repo'
import { ensureSupportSchema } from '../schema'

const key = crypto.randomBytes(32)
const ctx: SecretContext = { teamId: 'team-a', kind: 'sdpToken' }

/** A value in the old v1 format (no AAD), as written before the security fixes */
function legacyV1(plain: string, k: Buffer): string {
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', k, iv)
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), ct.toString('base64')].join(':')
}

describe('crypto', () => {
  test('roundtrip writes v2', () => {
    const enc = encryptSecret('sdp-token-1234', ctx, key)
    assert.match(enc, /^v2:[^:]+:[^:]+:[^:]+$/)
    assert.equal(decryptSecret(enc, ctx, key), 'sdp-token-1234')
  })

  test('the ciphertext does not contain the plain value and differs per call (random IV)', () => {
    const a = encryptSecret('geheim', ctx, key), b = encryptSecret('geheim', ctx, key)
    assert.notEqual(a, b)
    assert.ok(!a.includes('geheim'))
  })

  test('a wrong key fails', () => {
    const enc = encryptSecret('x', ctx, key)
    assert.throws(() => decryptSecret(enc, ctx, crypto.randomBytes(32)))
  })

  test('tampered data fails (GCM authentication)', () => {
    const [v, iv, tag, ct] = encryptSecret('value', ctx, key).split(':')
    const flipped = Buffer.from(ct, 'base64')
    flipped[0] ^= 1
    assert.throws(() => decryptSecret([v, iv, tag, flipped.toString('base64')].join(':'), ctx, key))
  })

  test('SEC-27: a truncated auth tag is rejected (v1 and v2)', () => {
    for (const enc of [encryptSecret('value', ctx, key), legacyV1('value', key)]) {
      const [v, iv, tag, ct] = enc.split(':')
      const short = Buffer.from(tag, 'base64').subarray(0, 4).toString('base64')
      assert.throws(() => decryptSecret([v, iv, short, ct].join(':'), ctx, key), /tag length/)
    }
  })

  test('SEC-27: an IV that is not 12 bytes is rejected', () => {
    const [v, , tag, ct] = encryptSecret('value', ctx, key).split(':')
    const iv16 = crypto.randomBytes(16).toString('base64')
    assert.throws(() => decryptSecret([v, iv16, tag, ct].join(':'), ctx, key), /IV length/)
  })

  test('SEC-27: v1 values stay readable (context is ignored)', () => {
    const enc = legacyV1('old-token-9876', key)
    assert.equal(decryptSecret(enc, ctx, key), 'old-token-9876')
    assert.equal(decryptSecret(enc, { teamId: 'other', kind: 'azurePat' }, key), 'old-token-9876')
  })

  test('SEC-27: v2 does not decrypt with another team or another kind', () => {
    const enc = encryptSecret('bound-token', ctx, key)
    assert.throws(() => decryptSecret(enc, { teamId: 'team-b', kind: 'sdpToken' }, key))
    assert.throws(() => decryptSecret(enc, { teamId: 'team-a', kind: 'azurePat' }, key))
  })

  test('unknown format fails', () => {
    assert.throws(() => decryptSecret('plain-text', ctx, key))
    assert.throws(() => decryptSecret('v3:a:b:c', ctx, key))
  })

  test('without a key → SecretKeyError', () => {
    assert.throws(() => encryptSecret('x', ctx, null), SecretKeyError)
  })

  test('key parsing accepts exactly 32 bytes base64', () => {
    assert.ok(parseSecretKey(key.toString('base64')))
    assert.equal(parseSecretKey(crypto.randomBytes(16).toString('base64')), null)
    assert.equal(parseSecretKey('not base64 !'), null)
    assert.equal(parseSecretKey(undefined), null)
  })
})

describe('crypto – stored secrets (SEC-27)', () => {
  before(() => ensureSupportSchema())

  const raw = (teamId: string) =>
    dbGet<{ secretsEnc: string }>('SELECT secretsEnc FROM support_settings WHERE teamId = ?', [teamId])?.secretsEnc ?? '{}'
  const putRaw = (teamId: string, secretsEnc: string) =>
    dbRun(
      `INSERT INTO support_settings (teamId, config, secretsEnc, updatedAt) VALUES (?, '{}', ?, ?)
       ON CONFLICT(teamId) DO UPDATE SET secretsEnc = excluded.secretsEnc`,
      [teamId, secretsEnc, new Date().toISOString()],
    )

  test('storeSecret writes v2; a value copied to another team or slot is unreadable', () => {
    storeSecret('crypto-team-a', 'sdpToken', 'FAKE-TEST-TOKEN-0000-CRYPTO', 'test')
    const stored = JSON.parse(raw('crypto-team-a')) as Record<string, string>
    assert.match(stored.sdpToken, /^v2:/)
    assert.equal(readSecret('crypto-team-a', 'sdpToken'), 'FAKE-TEST-TOKEN-0000-CRYPTO')

    putRaw('crypto-team-b', JSON.stringify({ sdpToken: stored.sdpToken, azurePat: stored.sdpToken }))
    assert.equal(readSecret('crypto-team-b', 'sdpToken'), undefined)
    assert.equal(readSecret('crypto-team-b', 'azurePat'), undefined)
    assert.deepEqual(maskedSecrets('crypto-team-b').sdpToken, { set: true, unreadable: true })
  })

  test('an existing v1 secret stays readable and becomes v2 when replaced', () => {
    const k = parseSecretKey(process.env.SUPPORT_SECRET_KEY)!
    putRaw('crypto-team-c', JSON.stringify({ sdpToken: legacyV1('FAKE-TEST-TOKEN-0000-LEGACY', k) }))
    assert.equal(readSecret('crypto-team-c', 'sdpToken'), 'FAKE-TEST-TOKEN-0000-LEGACY')
    assert.equal(maskedSecrets('crypto-team-c').sdpToken.last4, 'GACY')

    storeSecret('crypto-team-c', 'sdpToken', 'FAKE-TEST-TOKEN-0000-NEWER', 'test')
    assert.match(JSON.parse(raw('crypto-team-c')).sdpToken, /^v2:/)
    assert.equal(readSecret('crypto-team-c', 'sdpToken'), 'FAKE-TEST-TOKEN-0000-NEWER')
  })
})
