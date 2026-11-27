// Team settings: defaults, deep merge, input sanitising, demo preset (pure — DB access lives in repo.ts).
//
// Why deep merge: stored configs are only the values a team changed at some point. New options added
// in later versions get their default automatically, because the stored JSON is merged over DEFAULTS.
import type { SupportTeamSettings } from './types'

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
  returnTargets: { releaseNotes: { groupName: '', technicianEmail: '', mailAddress: '' } },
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
    releaseNotesIdPattern: '(?:SDP|Support|Ticket)[\\s#:-]*(\\d{4,})|#(\\d{4,})',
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
    report: { enabled: true, statuses: ['Open', 'In Bearbeitung'], excludedGroups: [], excludedFieldValues: [] },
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
 * Values matching the demo fixtures (fictional "Team Phoenix" at firma.ch).
 * Applied when an admin chooses "Demo data", so every field is visibly filled and editable.
 */
export const DEMO_PRESET: DeepPartial<SupportTeamSettings> = {
  connection: { kind: 'mock', baseUrl: '', writeEnabled: false, dryRun: true, mockDataset: 'extended' },
  queue: {
    groupNames: ['Entwicklung Team Phoenix'],
    teamAccount: { name: 'Team Phoenix', email: 'team-phoenix@firma.ch' },
  },
  fields: { fixedInVersion: 'udf_sline_1234', softwareVersion: 'udf_sline_1201' },
  returnTargets: { releaseNotes: { groupName: 'Release Notes', technicianEmail: '', mailAddress: 'release-notes@firma.ch' } },
  inquiryDetection: { conversationScan: { enabled: true, devAddresses: ['entwicklung-phoenix@firma.ch'] } },
  mail: {
    fromAddress: 'team-phoenix@firma.ch',
    fromName: 'Team Phoenix Support',
    replyTo: 'entwicklung-phoenix@firma.ch',
    sdpMailbox: 'support@firma.ch',
    internalDomains: ['firma.ch'],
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

// Item templates for arrays whose default is empty (the sanitizer needs to know the element shape)
const EMPTY_ARRAY_ITEMS: Record<string, unknown> = {
  'meeting.report.excludedFieldValues': { field: '', value: '' },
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

function sanitizeValue(def: unknown, input: unknown, path: string): unknown {
  if (input === undefined || input === null) return undefined
  if (Array.isArray(def)) {
    if (!Array.isArray(input)) return undefined
    const itemDef = def.length > 0 ? def[0] : (EMPTY_ARRAY_ITEMS[path] ?? '')
    return input
      .slice(0, MAX_ARRAY)
      .map((item) => (isPlainObject(itemDef) ? sanitizeObject(itemDef, item, `${path}[]`, true) : sanitizeValue(itemDef, item, `${path}[]`)))
      .filter((item) => item !== undefined && item !== '')
  }
  if (isPlainObject(def)) return sanitizeObject(def, input, path, false)
  if (typeof def === 'string') {
    if (typeof input !== 'string') return undefined
    const value = input.slice(0, MAX_STRING)
    const allowed = ENUMS[path]
    return allowed && !allowed.includes(value) ? undefined : value
  }
  if (typeof def === 'number') return typeof input === 'number' && Number.isFinite(input) ? input : undefined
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
 * Settings paths only admins may change. The connection decides where the SDP token is sent;
 * if anyone with write access could change the base URL, the token could be redirected to a foreign host.
 */
export const ADMIN_ONLY_PATHS = ['connection', 'azure.useRankingConfig', 'azure.baseUrl', 'azure.mock', 'azure.organization', 'azure.project', 'inquiryDetection.mailbox']

const getPath = (obj: unknown, path: string): unknown =>
  path.split('.').reduce<unknown>((o, k) => (isPlainObject(o) ? o[k] : undefined), obj)

/** Admin-only paths whose value differs between the current and the new settings */
export function changedAdminPaths(current: SupportTeamSettings, next: SupportTeamSettings): string[] {
  return ADMIN_ONLY_PATHS.filter((p) => JSON.stringify(getPath(current, p)) !== JSON.stringify(getPath(next, p)))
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

/** Basic check of a base URL: http(s), no credentials, no query/fragment */
export function validateBaseUrl(value: string): boolean {
  if (!value) return true
  try {
    const u = new URL(value)
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password && !u.search && !u.hash
  } catch {
    return false
  }
}
