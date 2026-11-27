import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'crypto'
import { decryptSecret, encryptSecret, parseSecretKey, SecretKeyError } from '../crypto'

const key = crypto.randomBytes(32)

describe('crypto', () => {
  test('roundtrip', () => {
    const enc = encryptSecret('sdp-token-1234', key)
    assert.match(enc, /^v1:[^:]+:[^:]+:[^:]+$/)
    assert.equal(decryptSecret(enc, key), 'sdp-token-1234')
  })

  test('the ciphertext does not contain the plain value and differs per call (random IV)', () => {
    const a = encryptSecret('geheim', key), b = encryptSecret('geheim', key)
    assert.notEqual(a, b)
    assert.ok(!a.includes('geheim'))
  })

  test('a wrong key fails', () => {
    const enc = encryptSecret('x', key)
    assert.throws(() => decryptSecret(enc, crypto.randomBytes(32)))
  })

  test('tampered data fails (GCM authentication)', () => {
    const [v, iv, tag, ct] = encryptSecret('value', key).split(':')
    const flipped = Buffer.from(ct, 'base64')
    flipped[0] ^= 1
    assert.throws(() => decryptSecret([v, iv, tag, flipped.toString('base64')].join(':'), key))
  })

  test('unknown format fails', () => {
    assert.throws(() => decryptSecret('plain-text', key))
  })

  test('without a key → SecretKeyError', () => {
    assert.throws(() => encryptSecret('x', null), SecretKeyError)
  })

  test('key parsing accepts exactly 32 bytes base64', () => {
    assert.ok(parseSecretKey(key.toString('base64')))
    assert.equal(parseSecretKey(crypto.randomBytes(16).toString('base64')), null)
    assert.equal(parseSecretKey('not base64 !'), null)
    assert.equal(parseSecretKey(undefined), null)
  })
})
