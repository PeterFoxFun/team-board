// Team settings: defaults, deep merge, input sanitising, demo preset (pure — DB access lives in repo.ts).
//
// Why deep merge: stored configs are only the values a team changed at some point. New options added
// in later versions get their default automatically, because the stored JSON is merged over DEFAULTS.
import type { SupportTeamSettings } from './types'
import { isSafeIdPattern, MAX_ID_PATTERNS } from './ids'

export const DEFAULT_SETTINGS: SupportTeamSettings = {
  enabled: true,
  language: 'de',
  dutyResponsibilityTypeName: 'Support-Dienst',
  connection: {
    kind: 'servicedeskplus',
    baseUrl: '',
    apiPath: '/api/v3',
    // TODO(verify): newer SDP UIs use other paths – configurable, see 08_KLAERUNGEN.md A7
    requestUrlPattern: '{baseUrl}/WorkOrder.do?woMode=viewWO&woID={id}',
    timeoutMs: 20_000,
    maxRequestsPerSecond: 2,
    writeEnabled: false,
    dryRun: true,
    mockDataset: 'extended',
  },
  queue: { groupNames: [], teamAccount: { name: '', email: '' }, closedStatuses: ['Closed', 'Resolved', 'Geschlossen', 'Gelöst'] },
  statusMap: { waitingForDev: 'Warten auf Entwicklung', waitingForFeature: 'Warten auf Feature', open: 'Open' },
  fields: { fixedInVersion: '', softwareVersion: '', acutePriorities: ['Hoch', 'Kritisch', 'High', 'Urgent'] },
  // TODO(verify): whether SDP accepts a technician outside the ticket's current group (then firstLevel.groupName can stay empty)
  returnTargets: { releaseNotes: { groupName: '', technicianEmail: '', mailAddress: '' }, firstLevel: { groupName: '' } },
  inquiryDetection: {
    conversationScan: { enabled: false, devAddresses: [], maxRequestsPerRun: 150, fetchDetails: false },
    marker: { enabled: false, field: '', value: '' },
    mailbox: { enabled: false, kind: 'graph', mailbox: '', folder: 'Inbox', tenantId: '', clientId: '' },
  },
  mail: {
    fromAddress: '',
    fromName: '',
    replyTo: '',
    sdpMailbox: '',
    supportTeamAddress: '',
    // TODO(verify): token format of SDP notification subjects (08_KLAERUNGEN.md A8)
    subjectPattern: 'AW: [Request ID :##{id}##] : {subject}',
    idPatterns: ['##\\s*(\\d{3,})\\s*##', 'Request ID\\s*:?\\s*#*\\s*(\\d{3,})', '(?:SDP|Ticket|Request)[\\s#:-]*(\\d{4,})'],
    internalDomains: [],
    signature: '',
    ccTechnicianOnOutlookReply: false,
  },
  azure: {
    useRankingConfig: true,
    mock: false,
    baseUrl: 'https://dev.azure.com/{organization}',
    organization: '',
    project: '',
    // TODO(verify): reference name and type of the support-ID field (08_KLAERUNGEN.md D1)
    supportIdField: 'Custom.SupportTicketId',
    supportIdFieldType: 'string',
    titleFallback: true,
    workItemType: 'Bug',
    descriptionField: 'Microsoft.VSTS.TCM.ReproSteps',
    titlePattern: '[SDP {id}] {subject}',
    areaPath: '',
    iterationPath: '',
    tags: 'Support',
    stateMap: { in_development: ['New', 'Approved', 'Committed', 'Active'], waiting_release: ['Resolved', 'Done', 'Closed'] },
  },
  meeting: {
    weekdays: [2, 4],
    time: '10:00',
    graceHours: 2,
  },
  notifications: {
    enabled: true,
    bundleMinutes: 15,
    acuteImmediate: true,
    acuteOnlyOnWorkingDays: true,
    morningSummary: { enabled: true, time: '08:00' },
    workingDays: [1, 2, 3, 4, 5],
    quietHours: { from: '19:00', to: '07:00' },
    deputyRule: 'acute_or_active',
    notifySupportMembers: true,
    fallbackEmails: [],
  },
  sync: { intervalMinutes: 5, reconcileEveryRuns: 12, initialLookbackDays: 14, inquiryLookbackDays: 3, azureIntervalMinutes: 10 },
  retention: { doneCaseDays: 365 },
  templates: {},
}

/**
 * Values matching the demo fixtures (fictional "Team Phoenix" at firma.example).
 * Applied when an admin chooses "Demo data", so every field is visibly filled and editable.
 */
export const DEMO_PRESET: DeepPartial<SupportTeamSettings> = {
  connection: { kind: 'mock', baseUrl: '', writeEnabled: false, dryRun: true, mockDataset: 'extended' },
  queue: {
    groupNames: ['Entwicklung Team Phoenix'],
    teamAccount: { name: 'Team Phoenix', email: 'team-phoenix@firma.example' },
  },
  fields: { fixedInVersion: 'udf_sline_1234', softwareVersion: 'udf_sline_1201' },
  returnTargets: { releaseNotes: { groupName: 'Release Notes', technicianEmail: '', mailAddress: 'release-notes@firma.example' }, firstLevel: { groupName: '1st Level Support' } },
  inquiryDetection: { conversationScan: { enabled: true, devAddresses: ['entwicklung-phoenix@firma.example'] } },
  mail: {
    fromAddress: 'team-phoenix@firma.example',
    fromName: 'Team Phoenix Support',
    replyTo: 'entwicklung-phoenix@firma.example',
    sdpMailbox: 'support@firma.example',
    internalDomains: ['firma.example'],
    signature: 'Team Phoenix Support',
  },
  // Fictional organisation; the .invalid host makes "create bug" links lead nowhere in demo mode
  azure: { mock: true, useRankingConfig: false, baseUrl: 'https://devops.example.invalid/{organization}', organization: 'firma', project: 'Phoenix' },
}

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends Array<infer U> ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K] }

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Deep merge: objects recursively, arrays and primitives replaced, `undefined` ignored */
export function deepMerge<T>(base: T, override: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(override)) return (override === undefined ? base : override) as T
  const out: Record<string, unknown> = { ...base }
  for (const [k, v] of Object.entries(override)) {
    if (v === undefined) continue
    out[k] = isPlainObject(out[k]) && isPlainObject(v) ? deepMerge(out[k], v) : v
  }
  return out as T
}

/** Stored (possibly partial or outdated) config → complete settings */
export function mergeSettings(stored: unknown): SupportTeamSettings {
  return deepMerge(DEFAULT_SETTINGS, sanitizeSettings(stored))
}

const ENUMS: Record<string, readonly string[]> = {
  language: ['de', 'en'],
  'connection.kind': ['servicedeskplus', 'mock'],
  'connection.mockDataset': ['spec', 'extended'],
  'inquiryDetection.mailbox.kind': ['graph', 'ews', 'imap'],
  'azure.supportIdFieldType': ['string', 'integer'],
  'notifications.deputyRule': ['acute_or_active', 'always', 'never'],
}
const MAX_STRING = 4000
const MAX_ARRAY = 200

/**
 * Value ranges, clamped (not dropped). They bound the load on the support system with the team token
 * and keep a sync run reasonably short (SEC-04; the lease itself is renewed by a heartbeat, SEC-22).
 */
const RANGES: Record<string, readonly [number, number]> = {
  'sync.intervalMinutes': [1, 1440],
  'sync.azureIntervalMinutes': [1, Number.MAX_SAFE_INTEGER],
  'sync.initialLookbackDays': [0, 90],
  'sync.inquiryLookbackDays': [0, 30],
  'sync.reconcileEveryRuns': [1, Number.MAX_SAFE_INTEGER],
  'inquiryDetection.conversationScan.maxRequestsPerRun': [0, 500],
  'connection.timeoutMs': [1000, 60_000],
  'connection.maxRequestsPerSecond': [0.1, 10],
  // SEC-15: at least 30 days (time to look things up), at most 10 years
  'retention.doneCaseDays': [30, 3650],
}

/** Only safe, compilable patterns (SEC-07); a list whose patterns are all rejected keeps the previous value */
function sanitizeIdPatterns(list: string[]): string[] | undefined {
  const ok = list.filter(isSafeIdPattern).slice(0, MAX_ID_PATTERNS)
  return ok.length > 0 || list.length === 0 ? ok : undefined
}

function sanitizeValue(def: unknown, input: unknown, path: string): unknown {
  if (input === undefined || input === null) return undefined
  if (Array.isArray(def)) {
    if (!Array.isArray(input)) return undefined
    const itemDef = def.length > 0 ? def[0] : ''
    const items = input
      .slice(0, MAX_ARRAY)
      .map((item) => (isPlainObject(itemDef) ? sanitizeObject(itemDef, item, `${path}[]`, true) : sanitizeValue(itemDef, item, `${path}[]`)))
      .filter((item) => item !== undefined && item !== '')
    return path === 'mail.idPatterns' ? sanitizeIdPatterns(items as string[]) : items
  }
  if (isPlainObject(def)) return sanitizeObject(def, input, path, false)
  if (typeof def === 'string') {
    if (typeof input !== 'string') return undefined
    const value = input.slice(0, MAX_STRING)
    const allowed = ENUMS[path]
    return allowed && !allowed.includes(value) ? undefined : value
  }
  if (typeof def === 'number') {
    if (typeof input !== 'number' || !Number.isFinite(input)) return undefined
    const range = RANGES[path]
    return range ? Math.min(range[1], Math.max(range[0], input)) : input
  }
  if (typeof def === 'boolean') return typeof input === 'boolean' ? input : undefined
  return undefined
}

function sanitizeObject(def: Record<string, unknown>, input: unknown, path: string, complete: boolean): Record<string, unknown> | undefined {
  if (!isPlainObject(input)) return undefined
  const out: Record<string, unknown> = {}
  for (const key of Object.keys(def)) {
    const v = sanitizeValue(def[key], input[key], path ? `${path}.${key}` : key)
    if (v !== undefined) out[key] = v
    else if (complete) out[key] = def[key] // array items must be complete objects
  }
  return out
}

/**
 * Keeps only known keys with the expected type (unknown keys and wrong types are dropped).
 * `templates` is managed by its own endpoints and passed through only when it has the right shape.
 */
export function sanitizeSettings(input: unknown): DeepPartial<SupportTeamSettings> {
  const { templates: _templates, ...defWithoutTemplates } = DEFAULT_SETTINGS
  const out = (sanitizeObject(defWithoutTemplates, input, '', false) ?? {}) as DeepPartial<SupportTeamSettings>
  if (isPlainObject(input) && isPlainObject(input.templates)) {
    const templates: Record<string, { subject?: string; body: string }> = {}
    for (const [key, tpl] of Object.entries(input.templates)) {
      if (!/^[a-z_]{2,40}$/.test(key) || !isPlainObject(tpl) || typeof tpl.body !== 'string') continue
      templates[key] = {
        body: tpl.body.slice(0, MAX_STRING),
        ...(typeof tpl.subject === 'string' ? { subject: tpl.subject.slice(0, 500) } : {}),
      }
    }
    out.templates = templates
  }
  return out
}

/**
 * Deny-by-default (SEC-04): every settings path is admin-only except the ones listed here
 * (a listed path covers its sub-paths). Decision 28.11.2026: only admins configure the cockpit
 * (sender, domains, queue, sync, connection, Azure defaults …, and the templates via their endpoints);
 * team members with `support: write` work on the cases. Kept as a list so single paths can be
 * opened later without touching the diff logic.
 */
export const TEAM_EDITABLE_PATHS: readonly string[] = []

const isTeamEditable = (path: string) => TEAM_EDITABLE_PATHS.some((p) => path === p || path.startsWith(`${p}.`))

/** All leaf paths of an object; arrays and primitives are leaves (compared as a whole) */
function leafPaths(obj: unknown, prefix = '', out = new Set<string>()): Set<string> {
  if (!isPlainObject(obj)) {
    if (prefix) out.add(prefix)
    return out
  }
  for (const [k, v] of Object.entries(obj)) leafPaths(v, prefix ? `${prefix}.${k}` : k, out)
  return out
}

const getPath = (obj: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((o, k) => (isPlainObject(o) ? o[k] : undefined), obj)

/**
 * Every changed leaf path outside TEAM_EDITABLE_PATHS. `templates` is skipped: it is managed by its own
 * (admin-only) endpoints and never taken from a settings draft.
 */
export function changedAdminPaths(current: SupportTeamSettings, next: SupportTeamSettings): string[] {
  const paths = leafPaths(next, '', leafPaths(current))
  return [...paths]
    .filter((p) => p !== 'templates' && !p.startsWith('templates.') && !isTeamEditable(p))
    .filter((p) => JSON.stringify(getPath(current, p)) !== JSON.stringify(getPath(next, p)))
    .sort()
}

/**
 * The cockpit counts as set up when a demo is configured, or SDP has a base URL and a token.
 * (Team mapping can still be incomplete — the settings page points that out.)
 */
export function isConfigured(stored: boolean, cfg: SupportTeamSettings, hasSdpToken: boolean): boolean {
  if (!stored || !cfg.enabled) return false
  if (cfg.connection.kind === 'mock') return true
  return !!cfg.connection.baseUrl && hasSdpToken
}

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Check of a base URL that a secret is sent to (SEC-08): https only, no credentials, no query/fragment.
 * http:// is only accepted for localhost/127.0.0.1/[::1] outside production (tests, local fake SDP),
 * because the token would otherwise travel readable through the network. Empty = not configured.
 */
export function validateBaseUrl(value: string): boolean {
  if (!value) return true
  try {
    const u = new URL(value)
    if (u.username || u.password || u.search || u.hash) return false
    if (u.protocol === 'https:') return true
    return u.protocol === 'http:' && LOOPBACK_HOSTS.has(u.hostname) && process.env.NODE_ENV !== 'production'
  } catch {
    return false
  }
}

/**
 * Demo-only endpoints (/dev/simulate, /dev/reset-demo) and the "custom event" menu (SEC-11): only with
 * the mock adapter, outside production AND with SUPPORT_DEV_ENDPOINTS=true set explicitly. Read at
 * runtime, so tests can switch it.
 */
export function devEndpointsEnabled(cfg: Pick<SupportTeamSettings, 'connection'>): boolean {
  return cfg.connection.kind === 'mock' && process.env.NODE_ENV !== 'production' && process.env.SUPPORT_DEV_ENDPOINTS === 'true'
}

/**
 * Demo mode never sends mail (SEC-23): with the mock adapter every cockpit mail (replies, handover,
 * notifications, morning summary, test mail) is only logged (status 'logged'), even with SMTP_HOST set.
 */
export function mailLogOnly(cfg: Pick<SupportTeamSettings, 'connection'>): boolean {
  return cfg.connection.kind === 'mock'
}

/** Secrets that are sent to an address from the settings (the mailbox secret is not used yet) */
export type TargetedSecret = 'sdpToken' | 'azurePat'

/** Where a stored secret is sent; '' = nowhere (demo data or no address yet) */
export function secretTarget(cfg: SupportTeamSettings, kind: TargetedSecret): string {
  if (kind === 'sdpToken') {
    const url = cfg.connection.baseUrl.replace(/\/+$/, '')
    return cfg.connection.kind === 'mock' || !url ? '' : `${cfg.connection.kind}|${url}`
  }
  const url = cfg.azure.baseUrl.replace(/\/+$/, '')
  return cfg.azure.mock || !url ? '' : url
}

/**
 * Secrets that must be entered again because their address changed (SEC-08): a stored secret is
 * bound to the address it was used with, so an admin cannot redirect it to another host just by
 * changing the base URL (or the system). A first address (from '' to a value) keeps the secret,
 * so the token can be stored before the URL is saved during the first setup.
 */
export function secretsToReset(current: SupportTeamSettings, next: SupportTeamSettings): TargetedSecret[] {
  return (['sdpToken', 'azurePat'] as const).filter((kind) => {
    const before = secretTarget(current, kind)
    return before !== '' && before !== secretTarget(next, kind)
  })
}
