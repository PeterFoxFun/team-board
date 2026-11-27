import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SETTINGS, DEMO_PRESET, changedAdminPaths, deepMerge, isConfigured, mergeSettings, sanitizeSettings, validateBaseUrl,
} from '../settings'

describe('settings', () => {
  test('an empty stored config yields the complete defaults', () => {
    assert.deepEqual(mergeSettings({}), DEFAULT_SETTINGS)
    assert.deepEqual(mergeSettings(null), DEFAULT_SETTINGS)
  })

  test('old configs get new options from the defaults (deep merge)', () => {
    const merged = mergeSettings({ connection: { kind: 'mock' }, meeting: { time: '09:00' } })
    assert.equal(merged.connection.kind, 'mock')
    assert.equal(merged.connection.apiPath, '/api/v3')
    assert.equal(merged.meeting.time, '09:00')
    assert.deepEqual(merged.meeting.weekdays, [2, 4])
  })

  test('arrays are replaced, not merged', () => {
    assert.deepEqual(mergeSettings({ meeting: { weekdays: [1] } }).meeting.weekdays, [1])
  })

  test('unknown keys and wrong types are dropped', () => {
    const s = sanitizeSettings({ evil: 1, connection: { kind: 'ftp', timeoutMs: '5', writeEnabled: 'yes', baseUrl: 'https://sdp' }, meeting: { weekdays: [2, 'x', 4] } })
    assert.deepEqual(s, { connection: { baseUrl: 'https://sdp' }, meeting: { weekdays: [2, 4] } })
  })

  test('array items of empty-array defaults keep their shape', () => {
    const s = sanitizeSettings({ meeting: { report: { excludedFieldValues: [{ field: 'udf_1', value: 'x', extra: 1 }, 'bad'] } } })
    assert.deepEqual(s.meeting?.report?.excludedFieldValues, [{ field: 'udf_1', value: 'x' }])
  })

  test('templates: valid overrides pass, invalid keys are dropped', () => {
    const s = sanitizeSettings({ templates: { inquiry_answer: { body: 'Hi' }, 'BAD KEY': { body: 'x' }, takeover: { subject: 3 } } })
    assert.deepEqual(s.templates, { inquiry_answer: { body: 'Hi' } })
  })

  test('changing the connection is an admin-only change, other sections are not', () => {
    const base = mergeSettings({})
    assert.deepEqual(changedAdminPaths(base, mergeSettings({ connection: { baseUrl: 'https://evil.example' } })), ['connection'])
    assert.deepEqual(changedAdminPaths(base, mergeSettings({ mail: { signature: 'X' }, queue: { groupNames: ['G'] } })), [])
    assert.deepEqual(changedAdminPaths(base, mergeSettings({ azure: { baseUrl: 'https://x' } })), ['azure.baseUrl'])
  })

  test('configured: demo is enough, SDP needs base URL and token', () => {
    const demo = deepMerge(DEFAULT_SETTINGS, DEMO_PRESET)
    assert.equal(isConfigured(true, demo, false), true)
    assert.equal(isConfigured(false, demo, false), false)
    const sdp = mergeSettings({ connection: { baseUrl: 'https://sdp.firma.local' } })
    assert.equal(isConfigured(true, sdp, false), false)
    assert.equal(isConfigured(true, sdp, true), true)
    assert.equal(isConfigured(true, { ...sdp, enabled: false }, true), false)
  })

  test('the demo preset sets the values of the fixtures', () => {
    const demo = deepMerge(DEFAULT_SETTINGS, DEMO_PRESET)
    assert.equal(demo.connection.kind, 'mock')
    assert.deepEqual(demo.queue.groupNames, ['Entwicklung Team Phoenix'])
    assert.equal(demo.inquiryDetection.conversationScan.enabled, true)
    assert.equal(demo.azure.mock, true)
    assert.equal(demo.connection.writeEnabled, false)
  })

  test('base URL validation', () => {
    assert.equal(validateBaseUrl(''), true)
    assert.equal(validateBaseUrl('https://servicedesk.firma.local'), true)
    assert.equal(validateBaseUrl('ftp://x'), false)
    assert.equal(validateBaseUrl('https://user:pw@x'), false)
    assert.equal(validateBaseUrl('https://x/?token=1'), false)
    assert.equal(validateBaseUrl('kein url'), false)
  })
})
