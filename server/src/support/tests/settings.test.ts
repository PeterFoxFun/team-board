import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_SETTINGS, DEMO_PRESET, TEAM_EDITABLE_PATHS, changedAdminPaths, deepMerge, isConfigured, mergeSettings, sanitizeSettings, validateBaseUrl,
} from '../settings'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const leafPathsOf = (o: unknown, prefix = ''): string[] =>
  isObj(o) ? Object.entries(o).flatMap(([k, v]) => leafPathsOf(v, prefix ? `${prefix}.${k}` : k)) : [prefix]
const getPathOf = (o: unknown, p: string): unknown => p.split('.').reduce<unknown>((x, k) => (isObj(x) ? x[k] : undefined), o)
function setPath(o: Obj, p: string, value: unknown): Obj {
  const keys = p.split('.')
  let cur = o
  for (const k of keys.slice(0, -1)) cur = (cur[k] ??= {}) as Obj
  cur[keys[keys.length - 1]] = value
  return o
}
const OTHER_ENUM: Record<string, string> = {
  language: 'en', 'connection.kind': 'servicedeskplus', 'connection.mockDataset': 'spec', 'inquiryDetection.mailbox.kind': 'imap',
  'azure.supportIdFieldType': 'integer', 'notifications.deputyRule': 'never',
}
/** A valid value different from the current one (respecting enums and clamped ranges) */
function changedValue(path: string, v: unknown): unknown {
  if (OTHER_ENUM[path]) return OTHER_ENUM[path]
  if (path === 'mail.idPatterns') return ['(?:TKT)-(\\d{4,})']
  if (typeof v === 'boolean') return !v
  if (typeof v === 'number') return path === 'connection.maxRequestsPerSecond' ? 3 : v === 0 ? 1 : v + 1 > 30 ? v - 1 : v + 1
  if (typeof v === 'string') return `${v}x`
  if (Array.isArray(v)) return typeof v[0] === 'number' ? [6] : [...v, 'zz']
  throw new Error(`no value for ${path}`)
}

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

  test('the removed meeting report settings are dropped', () => {
    const s = sanitizeSettings({ meeting: { time: '09:00', report: { enabled: true } } })
    assert.deepEqual(s, { meeting: { time: '09:00' } })
  })

  test('templates: valid overrides pass, invalid keys are dropped', () => {
    const s = sanitizeSettings({ templates: { inquiry_answer: { body: 'Hi' }, 'BAD KEY': { body: 'x' }, takeover: { subject: 3 } } })
    assert.deepEqual(s.templates, { inquiry_answer: { body: 'Hi' } })
  })

  test('deny-by-default: every changed leaf path is reported (SEC-04)', () => {
    assert.deepEqual(TEAM_EDITABLE_PATHS, [])
    const base = mergeSettings(deepMerge(DEFAULT_SETTINGS, DEMO_PRESET))
    const paths = leafPathsOf(base).filter((p) => !p.startsWith('templates'))
    assert.ok(paths.length > 60, `expected all leaf paths, got ${paths.length}`)
    for (const p of paths) {
      // same way as PUT /settings: draft → sanitize → merge over the current settings
      const draft = setPath({}, p, changedValue(p, getPathOf(base, p)))
      const next = mergeSettings(deepMerge(base, sanitizeSettings(draft)))
      assert.deepEqual(changedAdminPaths(base, next), [p], `path ${p}`)
    }
  })

  test('unchanged settings and templates are no admin change', () => {
    const base = mergeSettings(DEMO_PRESET)
    assert.deepEqual(changedAdminPaths(base, mergeSettings(deepMerge(base, sanitizeSettings(base)))), [])
    assert.deepEqual(changedAdminPaths(base, { ...base, templates: { takeover: { body: 'x' } } }), [])
    const two = mergeSettings({ mail: { fromAddress: 'ceo@x.example' }, queue: { groupNames: ['HR'] } })
    assert.deepEqual(changedAdminPaths(mergeSettings({}), two), ['mail.fromAddress', 'queue.groupNames'])
  })

  test('number ranges are clamped, not dropped', () => {
    const s = mergeSettings({
      sync: { intervalMinutes: 0, azureIntervalMinutes: -5, initialLookbackDays: 400, inquiryLookbackDays: 99, reconcileEveryRuns: 0 },
      inquiryDetection: { conversationScan: { maxRequestsPerRun: 1_000_000 } },
      connection: { timeoutMs: 5, maxRequestsPerSecond: 1000 },
    })
    assert.deepEqual(s.sync, { intervalMinutes: 1, azureIntervalMinutes: 1, initialLookbackDays: 90, inquiryLookbackDays: 30, reconcileEveryRuns: 1 })
    assert.equal(s.inquiryDetection.conversationScan.maxRequestsPerRun, 500)
    assert.equal(s.connection.timeoutMs, 1000)
    assert.equal(s.connection.maxRequestsPerSecond, 10)
    assert.equal(mergeSettings({ sync: { intervalMinutes: 99_999 } }).sync.intervalMinutes, 1440)
    assert.equal(mergeSettings({ connection: { timeoutMs: 999_999, maxRequestsPerSecond: 0 } }).connection.timeoutMs, 60_000)
    assert.equal(mergeSettings({ connection: { maxRequestsPerSecond: 0 } }).connection.maxRequestsPerSecond, 0.1)
    assert.deepEqual(mergeSettings({ sync: { intervalMinutes: 30 } }).sync.intervalMinutes, 30)
  })

  test('idPatterns: nested quantifiers, invalid and overlong patterns are dropped (SEC-07)', () => {
    const defaults = DEFAULT_SETTINGS.mail.idPatterns
    assert.deepEqual(mergeSettings({ mail: { idPatterns: ['^(a+)+$'] } }).mail.idPatterns, defaults)
    const ok = '(?:TKT)-(\\d{4,})'
    const s = sanitizeSettings({ mail: { idPatterns: ['^(a+)+$', '((a+))*', '(a|aa)+', '(\\d+){2,}', '([', 'x'.repeat(201), ok] } })
    assert.deepEqual(s.mail?.idPatterns, [ok])
    const many = Array.from({ length: 15 }, (_, i) => `ID${i}-(\\d+)`)
    assert.equal(sanitizeSettings({ mail: { idPatterns: many } }).mail?.idPatterns?.length, 10)
    assert.deepEqual(sanitizeSettings({ mail: { idPatterns: [] } }).mail?.idPatterns, [])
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
