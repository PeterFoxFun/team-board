// DB access of the support cockpit (the only place with SQL for support_* tables).
// Style as everywhere in the app: dbGet/dbAll/dbRun with array parameters, JSON columns parsed in
// the toX() mappers, booleans 0/1 ↔ true/false, ISO timestamps.
import crypto from 'crypto'
import { dbAll, dbGet, dbRun } from '../db'
import { decryptSecret, encryptSecret } from './crypto'
import { mergeSettings } from './settings'
import type { CaseDraft, NewEvent } from './rules'
import {
  SECRET_KINDS, type MaskedSecret, type SecretKind, type SupportCase, type SupportCaseLink, type SupportEvent,
  type SupportNote, type SupportTeamSettings, type SyncStateRow,
} from './types'

const uid = () => crypto.randomUUID()

interface SettingsRow { teamId: string; config: string; secretsEnc: string; updatedAt: string; updatedBy: string | null }

type StoredSecrets = Partial<Record<SecretKind, string>>

function parseJson<T>(text: string | null | undefined, fallback: T): T {
  try {
    return text ? (JSON.parse(text) as T) : fallback
  } catch {
    return fallback
  }
}

// ─── Settings & secrets ───────────────────────────────────────────────────────

export interface TeamSettingsRecord {
  /** A row exists (the team has saved settings at least once) */
  stored: boolean
  config: SupportTeamSettings
  updatedAt?: string
  updatedBy?: string
}

export function loadTeamSettings(teamId: string): TeamSettingsRecord {
  const row = dbGet<SettingsRow>('SELECT * FROM support_settings WHERE teamId = ?', [teamId])
  return {
    stored: !!row,
    config: mergeSettings(parseJson<unknown>(row?.config, {})),
    updatedAt: row?.updatedAt,
    updatedBy: row?.updatedBy ?? undefined,
  }
}

export function saveTeamSettings(teamId: string, config: SupportTeamSettings, userName: string): void {
  const now = new Date().toISOString()
  dbRun(
    `INSERT INTO support_settings (teamId, config, secretsEnc, updatedAt, updatedBy) VALUES (?, ?, '{}', ?, ?)
     ON CONFLICT(teamId) DO UPDATE SET config = excluded.config, updatedAt = excluded.updatedAt, updatedBy = excluded.updatedBy`,
    [teamId, JSON.stringify(config), now, userName],
  )
}

function loadSecretsEnc(teamId: string): StoredSecrets {
  const row = dbGet<{ secretsEnc: string }>('SELECT secretsEnc FROM support_settings WHERE teamId = ?', [teamId])
  return parseJson<StoredSecrets>(row?.secretsEnc, {})
}

/** Encrypts and stores a secret; an empty value removes it. Throws SecretKeyError without a valid key. */
export function storeSecret(teamId: string, kind: SecretKind, value: string, userName: string): void {
  const secrets = loadSecretsEnc(teamId)
  if (value) secrets[kind] = encryptSecret(value, { teamId, kind })
  else delete secrets[kind]
  const now = new Date().toISOString()
  // A secret can be stored before the rest of the settings – the row then holds the default config
  dbRun(
    `INSERT INTO support_settings (teamId, config, secretsEnc, updatedAt, updatedBy) VALUES (?, '{}', ?, ?, ?)
     ON CONFLICT(teamId) DO UPDATE SET secretsEnc = excluded.secretsEnc, updatedAt = excluded.updatedAt, updatedBy = excluded.updatedBy`,
    [teamId, JSON.stringify(secrets), now, userName],
  )
}

/** Decrypted secret for server-internal use only (adapter construction). Never send it to a client. */
export function readSecret(teamId: string, kind: SecretKind): string | undefined {
  const stored = loadSecretsEnc(teamId)[kind]
  if (!stored) return undefined
  try {
    return decryptSecret(stored, { teamId, kind })
  } catch {
    return undefined // key changed or missing → treated like "not set", the UI asks to re-enter it
  }
}

/** What the API may show: set + last 4 characters, never the value */
export function maskedSecrets(teamId: string): Record<SecretKind, MaskedSecret> {
  const stored = loadSecretsEnc(teamId)
  const out = {} as Record<SecretKind, MaskedSecret>
  for (const kind of SECRET_KINDS) {
    const enc = stored[kind]
    if (!enc) { out[kind] = { set: false }; continue }
    try {
      const plain = decryptSecret(enc, { teamId, kind })
      out[kind] = { set: true, last4: plain.length >= 8 ? plain.slice(-4) : undefined }
    } catch {
      out[kind] = { set: true, unreadable: true }
    }
  }
  return out
}

/** Teams with stored settings (scheduler and tick) */
export function teamsWithSettings(): string[] {
  return dbAll<{ teamId: string }>('SELECT teamId FROM support_settings').map((r) => r.teamId)
}

// ─── Cases ────────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>

const str = (v: unknown) => (v === null || v === undefined ? undefined : String(v))
const bool = (v: unknown) => v === 1 || v === true

export function toCase(r: Row): SupportCase {
  return {
    id: String(r.id),
    system: String(r.system),
    externalId: String(r.externalId),
    displayId: String(r.displayId),
    subject: String(r.subject ?? ''),
    requesterName: str(r.requesterName),
    accountName: str(r.accountName),
    technicianName: str(r.technicianName),
    technicianEmail: str(r.technicianEmail),
    groupName: str(r.groupName),
    externalStatus: str(r.externalStatus),
    priority: str(r.priority),
    externalCreatedAt: str(r.externalCreatedAt),
    externalUpdatedAt: str(r.externalUpdatedAt),
    firstTechnicianName: str(r.firstTechnicianName),
    firstTechnicianEmail: str(r.firstTechnicianEmail),
    softwareVersion: str(r.softwareVersion),
    fixedInVersion: str(r.fixedInVersion),
    hasAttachments: bool(r.hasAttachments),
    conversationCount: Number(r.conversationCount ?? 0),
    lastConversationAt: str(r.lastConversationAt),
    lastInboundAt: str(r.lastInboundAt),
    lastInboundFrom: str(r.lastInboundFrom),
    type: r.type as SupportCase['type'],
    lane: r.lane as SupportCase['lane'],
    laneChangedAt: String(r.laneChangedAt),
    isAcute: bool(r.isAcute),
    isPrivateHotfix: bool(r.isPrivateHotfix),
    privateHotfixReadyAt: str(r.privateHotfixReadyAt),
    isViewerTopic: bool(r.isViewerTopic),
    needsCustomerDocument: bool(r.needsCustomerDocument),
    nextStep: String(r.nextStep ?? ''),
    supportMemberIds: parseJson<string[]>(r.supportMemberIds as string, []),
    skillIds: parseJson<string[]>(r.skillIds as string, []),
    commitment: r.commitmentVersion
      ? {
          version: String(r.commitmentVersion),
          date: str(r.commitmentDate),
          communicatedAt: str(r.commitmentCommunicatedAt),
          communicatedBy: str(r.commitmentCommunicatedBy),
          dateMoved: bool(r.commitmentDateMoved),
        }
      : undefined,
    returnTarget: (r.returnTarget as SupportCase['returnTarget']) ?? 'first_level',
    checklist: parseJson(r.checklist as string, {}),
    source: r.source as SupportCase['source'],
    inTeamQueue: bool(r.inTeamQueue),
    returnedByBoardAt: str(r.returnedByBoardAt),
    effortHours: r.effortHours === null || r.effortHours === undefined ? undefined : Number(r.effortHours),
    closedAt: str(r.closedAt),
    createdAt: String(r.createdAt),
    updatedAt: String(r.updatedAt),
  }
}

// Column groups for INSERT/UPDATE (the commitment object maps to six columns)
const SIMPLE_COLS = [
  'displayId', 'subject', 'requesterName', 'accountName', 'technicianName', 'technicianEmail', 'groupName',
  'externalStatus', 'priority', 'externalCreatedAt', 'externalUpdatedAt', 'firstTechnicianName', 'firstTechnicianEmail',
  'softwareVersion', 'fixedInVersion', 'conversationCount', 'lastConversationAt', 'lastInboundAt', 'lastInboundFrom',
  'type', 'lane', 'laneChangedAt', 'privateHotfixReadyAt', 'nextStep', 'returnTarget', 'source', 'returnedByBoardAt',
  'effortHours', 'closedAt',
] as const
const BOOL_COLS = ['hasAttachments', 'isAcute', 'isPrivateHotfix', 'isViewerTopic', 'needsCustomerDocument', 'inTeamQueue'] as const
const JSON_COLS = ['supportMemberIds', 'skillIds', 'checklist'] as const

/** Patch → column/value pairs. A key that is present with `undefined` clears the column. */
function toColumns(patch: Partial<SupportCase>): Array<[string, unknown]> {
  const out: Array<[string, unknown]> = []
  const p = patch as Record<string, unknown>
  for (const c of SIMPLE_COLS) if (c in p) out.push([c, p[c] ?? null])
  for (const c of BOOL_COLS) if (c in p) out.push([c, p[c] ? 1 : 0])
  for (const c of JSON_COLS) if (c in p) out.push([c, JSON.stringify(p[c] ?? (c === 'checklist' ? {} : []))])
  if ('commitment' in p) {
    const cm = patch.commitment
    out.push(
      ['commitmentVersion', cm?.version ?? null], ['commitmentDate', cm?.date ?? null],
      ['commitmentCommunicatedAt', cm?.communicatedAt ?? null], ['commitmentCommunicatedBy', cm?.communicatedBy ?? null],
      ['commitmentDateMoved', cm?.dateMoved ? 1 : 0],
    )
  }
  return out
}

export function insertCase(teamId: string, draft: CaseDraft, now: string): SupportCase {
  const id = uid()
  const cols = toColumns(draft as Partial<SupportCase>)
  const names = ['id', 'teamId', 'system', 'externalId', 'createdAt', 'updatedAt', ...cols.map(([c]) => c)]
  const values = [id, teamId, draft.system, draft.externalId, now, now, ...cols.map(([, v]) => v)]
  dbRun(`INSERT INTO support_cases (${names.join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, values)
  return getCase(teamId, id)!
}

export function updateCase(teamId: string, id: string, patch: Partial<SupportCase>, now: string): SupportCase | undefined {
  const cols = toColumns(patch)
  if (cols.length > 0) {
    dbRun(
      `UPDATE support_cases SET ${cols.map(([c]) => `${c} = ?`).join(', ')}, updatedAt = ? WHERE id = ? AND teamId = ?`,
      [...cols.map(([, v]) => v), now, id, teamId],
    )
  }
  return getCase(teamId, id)
}

export function getCase(teamId: string, id: string): SupportCase | undefined {
  const row = dbGet<Row>('SELECT * FROM support_cases WHERE id = ? AND teamId = ?', [id, teamId])
  return row ? toCase(row) : undefined
}

export function findCaseByExternal(teamId: string, system: string, externalId: string): SupportCase | undefined {
  const row = dbGet<Row>('SELECT * FROM support_cases WHERE teamId = ? AND system = ? AND externalId = ?', [teamId, system, externalId])
  return row ? toCase(row) : undefined
}

export function findCaseByDisplayId(teamId: string, system: string, displayId: string): SupportCase | undefined {
  const row = dbGet<Row>('SELECT * FROM support_cases WHERE teamId = ? AND system = ? AND displayId = ?', [teamId, system, displayId])
  return row ? toCase(row) : undefined
}

/** Open cases plus done cases whose lane changed within `doneDays` (null = all) */
export function listCases(teamId: string, system: string, opts: { doneDays?: number | null; now?: Date } = {}): SupportCase[] {
  const doneDays = opts.doneDays === undefined ? 14 : opts.doneDays
  if (doneDays === null) return dbAll<Row>('SELECT * FROM support_cases WHERE teamId = ? AND system = ?', [teamId, system]).map(toCase)
  const since = new Date((opts.now ?? new Date()).getTime() - doneDays * 86_400_000).toISOString()
  return dbAll<Row>(
    "SELECT * FROM support_cases WHERE teamId = ? AND system = ? AND (lane != 'done' OR laneChangedAt >= ?)",
    [teamId, system, since],
  ).map(toCase)
}

export function countCases(teamId: string, system: string): number {
  return dbGet<{ n: number }>('SELECT COUNT(*) AS n FROM support_cases WHERE teamId = ? AND system = ?', [teamId, system])?.n ?? 0
}

export function searchCases(teamId: string, q: string, limit = 10): SupportCase[] {
  const like = `%${q.replace(/[%_]/g, '')}%`
  return dbAll<Row>(
    'SELECT * FROM support_cases WHERE teamId = ? AND (displayId LIKE ? OR subject LIKE ?) ORDER BY updatedAt DESC LIMIT ?',
    [teamId, like, like, limit],
  ).map(toCase)
}

// ─── Events ───────────────────────────────────────────────────────────────────

function toEvent(r: Row): SupportEvent {
  return {
    id: String(r.id),
    caseId: str(r.caseId) ?? null,
    kind: r.kind as SupportEvent['kind'],
    actorType: r.actorType as SupportEvent['actorType'],
    actorName: str(r.actorName),
    userId: str(r.userId),
    data: parseJson(r.data as string, {}),
    createdAt: String(r.createdAt),
  }
}

export function insertEvents(teamId: string, caseId: string | null, events: NewEvent[], now: string): SupportEvent[] {
  return events.map((e) => {
    const id = uid()
    dbRun(
      'INSERT INTO support_case_events (id, teamId, caseId, kind, actorType, actorName, userId, data, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [id, teamId, caseId, e.kind, e.actorType, e.actorName ?? null, e.userId ?? null, JSON.stringify(e.data ?? {}), now],
    )
    return { id, caseId, kind: e.kind, actorType: e.actorType, actorName: e.actorName, userId: e.userId, data: e.data ?? {}, createdAt: now }
  })
}

export function listCaseEvents(teamId: string, caseId: string): SupportEvent[] {
  return dbAll<Row>('SELECT * FROM support_case_events WHERE teamId = ? AND caseId = ? ORDER BY createdAt DESC, rowid DESC', [teamId, caseId]).map(toEvent)
}

export function lastTeamEvent(teamId: string, kind: string): SupportEvent | undefined {
  const r = dbGet<Row>('SELECT * FROM support_case_events WHERE teamId = ? AND kind = ? ORDER BY createdAt DESC LIMIT 1', [teamId, kind])
  return r ? toEvent(r) : undefined
}

/** Marks the events of an import as history: they do not count as "new for you" */
export function markEventsInitial(teamId: string, caseIds: string[]): void {
  for (const id of caseIds) {
    dbRun("UPDATE support_case_events SET data = json_set(data, '$.initial', 1) WHERE teamId = ? AND caseId = ?", [teamId, id])
  }
}

// ─── Read state ("new for you") ───────────────────────────────────────────────
// Unread = events on a case after the user's lastReadAt, without the user's own actions
// and without imported history. Per user, so a second user still sees the case as new.

const UNREAD_WHERE = `e.teamId = ? AND e.caseId IS NOT NULL
  AND (e.userId IS NULL OR e.userId != ?)
  AND json_extract(e.data, '$.initial') IS NULL
  AND (r.lastReadAt IS NULL OR e.createdAt > r.lastReadAt)`

export function unreadByCase(teamId: string, userId: string): Map<string, { count: number; inbound: number }> {
  const rows = dbAll<{ caseId: string; n: number; inbound: number }>(
    `SELECT e.caseId AS caseId, COUNT(*) AS n, SUM(CASE WHEN e.kind = 'inbound_mail' THEN 1 ELSE 0 END) AS inbound
     FROM support_case_events e
     LEFT JOIN support_case_reads r ON r.caseId = e.caseId AND r.userId = ?
     WHERE ${UNREAD_WHERE}
     GROUP BY e.caseId`,
    [userId, teamId, userId],
  )
  return new Map(rows.map((r) => [r.caseId, { count: Number(r.n), inbound: Number(r.inbound ?? 0) }]))
}

export function unreadEvents(teamId: string, userId: string, limit = 200): SupportEvent[] {
  return dbAll<Row>(
    `SELECT e.* FROM support_case_events e
     LEFT JOIN support_case_reads r ON r.caseId = e.caseId AND r.userId = ?
     WHERE ${UNREAD_WHERE}
     ORDER BY e.createdAt DESC, e.rowid DESC LIMIT ?`,
    [userId, teamId, userId, limit],
  ).map(toEvent)
}

export function getLastRead(userId: string, caseId: string): string | undefined {
  return dbGet<{ lastReadAt: string }>('SELECT lastReadAt FROM support_case_reads WHERE userId = ? AND caseId = ?', [userId, caseId])?.lastReadAt
}

export function markRead(userId: string, caseId: string, at: string): void {
  dbRun(
    `INSERT INTO support_case_reads (userId, caseId, lastReadAt) VALUES (?, ?, ?)
     ON CONFLICT(userId, caseId) DO UPDATE SET lastReadAt = excluded.lastReadAt`,
    [userId, caseId, at],
  )
}

export function markAllRead(teamId: string, userId: string, at: string): void {
  for (const { id } of dbAll<{ id: string }>('SELECT id FROM support_cases WHERE teamId = ?', [teamId])) markRead(userId, id, at)
}

// ─── Notes ────────────────────────────────────────────────────────────────────

function toNote(r: Row): SupportNote {
  return {
    id: String(r.id), caseId: String(r.caseId), content: String(r.content), authorName: String(r.authorName ?? ''),
    userId: str(r.userId), createdAt: String(r.createdAt), updatedAt: String(r.updatedAt),
  }
}

export function listNotes(teamId: string, caseId: string): SupportNote[] {
  return dbAll<Row>('SELECT * FROM support_case_notes WHERE teamId = ? AND caseId = ? ORDER BY createdAt DESC', [teamId, caseId]).map(toNote)
}

export function getNote(teamId: string, caseId: string, noteId: string): SupportNote | undefined {
  const r = dbGet<Row>('SELECT * FROM support_case_notes WHERE teamId = ? AND caseId = ? AND id = ?', [teamId, caseId, noteId])
  return r ? toNote(r) : undefined
}

export function insertNote(teamId: string, caseId: string, content: string, authorName: string, userId: string, now: string): SupportNote {
  const id = uid()
  dbRun(
    'INSERT INTO support_case_notes (id, teamId, caseId, content, authorName, userId, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [id, teamId, caseId, content, authorName, userId, now, now],
  )
  return getNote(teamId, caseId, id)!
}

export function updateNote(teamId: string, caseId: string, noteId: string, content: string, now: string): SupportNote | undefined {
  dbRun('UPDATE support_case_notes SET content = ?, updatedAt = ? WHERE teamId = ? AND caseId = ? AND id = ?', [content, now, teamId, caseId, noteId])
  return getNote(teamId, caseId, noteId)
}

export function deleteNote(teamId: string, caseId: string, noteId: string): boolean {
  return dbRun('DELETE FROM support_case_notes WHERE teamId = ? AND caseId = ? AND id = ?', [teamId, caseId, noteId]).changes > 0
}

// ─── Links (Azure work items, known errors, URLs) ────────────────────────────

function toLink(r: Row): SupportCaseLink {
  return {
    id: String(r.id), caseId: String(r.caseId), kind: r.kind as SupportCaseLink['kind'], ref: String(r.ref),
    title: str(r.title), state: str(r.state), workItemType: str(r.workItemType), assignedTo: str(r.assignedTo),
    iterationPath: str(r.iterationPath), url: str(r.url), autoDetected: bool(r.autoDetected),
    lastCheckedAt: str(r.lastCheckedAt), createdAt: String(r.createdAt),
  }
}

export function listLinks(caseId: string): SupportCaseLink[] {
  return dbAll<Row>('SELECT * FROM support_case_links WHERE caseId = ? ORDER BY createdAt ASC', [caseId]).map(toLink)
}

/** All links of a kind for all cases of a team (board cards, sync) */
export function linksForTeam(teamId: string, kind: SupportCaseLink['kind']): SupportCaseLink[] {
  return dbAll<Row>(
    'SELECT l.* FROM support_case_links l JOIN support_cases c ON c.id = l.caseId WHERE c.teamId = ? AND l.kind = ?',
    [teamId, kind],
  ).map(toLink)
}

export type LinkInput = Omit<SupportCaseLink, 'id' | 'caseId' | 'createdAt'>

/** Insert or refresh (UNIQUE caseId, kind, ref). Returns the link and whether it was new. */
export function upsertLink(caseId: string, link: LinkInput, now: string): { link: SupportCaseLink; created: boolean } {
  const existing = dbGet<Row>('SELECT * FROM support_case_links WHERE caseId = ? AND kind = ? AND ref = ?', [caseId, link.kind, link.ref])
  if (existing) {
    dbRun(
      'UPDATE support_case_links SET title = ?, state = ?, workItemType = ?, assignedTo = ?, iterationPath = ?, url = ?, lastCheckedAt = ? WHERE id = ?',
      [link.title ?? null, link.state ?? null, link.workItemType ?? null, link.assignedTo ?? null, link.iterationPath ?? null, link.url ?? null, now, existing.id],
    )
    return { link: toLink(dbGet<Row>('SELECT * FROM support_case_links WHERE id = ?', [existing.id])!), created: false }
  }
  const id = uid()
  dbRun(
    `INSERT INTO support_case_links (id, caseId, kind, ref, title, state, workItemType, assignedTo, iterationPath, url, autoDetected, lastCheckedAt, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, caseId, link.kind, link.ref, link.title ?? null, link.state ?? null, link.workItemType ?? null, link.assignedTo ?? null,
      link.iterationPath ?? null, link.url ?? null, link.autoDetected ? 1 : 0, now, now],
  )
  return { link: toLink(dbGet<Row>('SELECT * FROM support_case_links WHERE id = ?', [id])!), created: true }
}

export function deleteLink(caseId: string, linkId: string): SupportCaseLink | undefined {
  const r = dbGet<Row>('SELECT * FROM support_case_links WHERE caseId = ? AND id = ?', [caseId, linkId])
  if (!r) return undefined
  dbRun('DELETE FROM support_case_links WHERE id = ?', [linkId])
  return toLink(r)
}

// ─── Sync state, lease and signal de-duplication ─────────────────────────────

export function getSyncState(teamId: string, source: string): SyncStateRow | undefined {
  const r = dbGet<Row>('SELECT * FROM support_sync_state WHERE teamId = ? AND source = ?', [teamId, source])
  if (!r) return undefined
  return {
    teamId, source, lastRunAt: str(r.lastRunAt), lastSuccessAt: str(r.lastSuccessAt), cursor: str(r.cursor),
    runCount: Number(r.runCount ?? 0), error: str(r.error), errorSince: str(r.errorSince),
  }
}

export function listSyncStates(teamId: string): SyncStateRow[] {
  return dbAll<{ source: string }>('SELECT source FROM support_sync_state WHERE teamId = ? ORDER BY source', [teamId])
    .map((r) => getSyncState(teamId, r.source)!)
}

export function setSyncState(teamId: string, source: string, patch: Partial<Omit<SyncStateRow, 'teamId' | 'source'>>): void {
  dbRun('INSERT OR IGNORE INTO support_sync_state (teamId, source, runCount) VALUES (?, ?, 0)', [teamId, source])
  const entries = Object.entries(patch)
  if (entries.length === 0) return
  dbRun(
    `UPDATE support_sync_state SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE teamId = ? AND source = ?`,
    [...entries.map(([, v]) => v ?? null), teamId, source],
  )
}

/**
 * Lease against parallel runs (iisnode recycling, several processes): only one owner may run a team
 * sync at a time. The UPDATE only succeeds when no valid lease exists – atomic in SQLite.
 */
export function acquireLease(teamId: string, owner: string, now: Date, ttlMs = 120_000): boolean {
  dbRun("INSERT OR IGNORE INTO support_sync_state (teamId, source, runCount) VALUES (?, 'all', 0)", [teamId])
  const r = dbRun(
    "UPDATE support_sync_state SET leaseUntil = ?, leaseOwner = ? WHERE teamId = ? AND source = 'all' AND (leaseUntil IS NULL OR leaseUntil < ?)",
    [new Date(now.getTime() + ttlMs).toISOString(), owner, teamId, now.toISOString()],
  )
  return r.changes === 1
}

/**
 * Heartbeat of a running sync (SEC-22): pushes the lease forward, but only for its owner.
 * false = the lease is gone or belongs to someone else (the run should stop).
 */
export function renewLease(teamId: string, owner: string, now: Date, ttlMs = 120_000): boolean {
  return dbRun(
    "UPDATE support_sync_state SET leaseUntil = ? WHERE teamId = ? AND source = 'all' AND leaseOwner = ?",
    [new Date(now.getTime() + ttlMs).toISOString(), teamId, owner],
  ).changes === 1
}

export function releaseLease(teamId: string, owner: string): void {
  dbRun("UPDATE support_sync_state SET leaseUntil = NULL, leaseOwner = NULL WHERE teamId = ? AND source = 'all' AND leaseOwner = ?", [teamId, owner])
}

// ─── Rate limit history (SEC-22: in SQLite, so it survives restarts and holds across processes) ───

/**
 * Takes one slot of a sliding window: the INSERT only happens while fewer than `max` events of this key
 * and kind lie inside the window – one statement, so two processes cannot both take the last slot.
 * Old rows of the kind are cleaned up on the way. `at` = epoch milliseconds.
 */
export function takeRateSlot(key: string, kind: string, now: number, limit: { max: number; windowMs: number }): { allowed: boolean; recent: number[] } {
  const since = now - limit.windowMs
  dbRun('DELETE FROM support_rate_events WHERE kind = ? AND at <= ?', [kind, since])
  const inserted = dbRun(
    `INSERT INTO support_rate_events (userId, kind, at)
     SELECT ?, ?, ? WHERE (SELECT COUNT(*) FROM support_rate_events WHERE userId = ? AND kind = ? AND at > ?) < ?`,
    [key, kind, now, key, kind, since, limit.max],
  ).changes === 1
  if (inserted) return { allowed: true, recent: [] }
  const recent = dbAll<{ at: number }>('SELECT at FROM support_rate_events WHERE userId = ? AND kind = ? AND at > ? ORDER BY at', [key, kind, since])
  return { allowed: false, recent: recent.map((r) => Number(r.at)) }
}

/** Tests only: forget the history of a kind */
export function clearRateEvents(kind: string): void {
  dbRun('DELETE FROM support_rate_events WHERE kind = ?', [kind])
}

/** true = first time this signal is seen (and it is now recorded) */
export function recordSignal(teamId: string, source: string, key: string, caseId: string | null, now: string): boolean {
  return dbRun(
    'INSERT OR IGNORE INTO support_signals (teamId, source, signalKey, caseId, createdAt) VALUES (?, ?, ?, ?, ?)',
    [teamId, source, key, caseId, now],
  ).changes === 1
}

// ─── Duty state ───────────────────────────────────────────────────────────────

export interface DutyStateRow { deputyActive: boolean; deputyActiveUntil?: string; handoverAckAt?: string; handoverAckBy?: string; handoverAssignmentId?: string }

export function getDutyState(teamId: string): DutyStateRow {
  const r = dbGet<Row>('SELECT * FROM support_duty_state WHERE teamId = ?', [teamId])
  return {
    deputyActive: bool(r?.deputyActive), deputyActiveUntil: str(r?.deputyActiveUntil),
    handoverAckAt: str(r?.handoverAckAt), handoverAckBy: str(r?.handoverAckBy), handoverAssignmentId: str(r?.handoverAssignmentId),
  }
}

export function setDutyState(teamId: string, patch: Partial<DutyStateRow>): void {
  dbRun('INSERT OR IGNORE INTO support_duty_state (teamId, deputyActive) VALUES (?, 0)', [teamId])
  const entries = Object.entries(patch).map(([k, v]) => [k, typeof v === 'boolean' ? (v ? 1 : 0) : v ?? null] as const)
  if (entries.length === 0) return
  dbRun(`UPDATE support_duty_state SET ${entries.map(([k]) => `${k} = ?`).join(', ')} WHERE teamId = ?`, [...entries.map(([, v]) => v), teamId])
}

// ─── Team data used by the cockpit (members, duty assignments, capacity) ─────

export interface TeamMemberRow { id: string; name: string; email: string; avatarColor: string; roles: string[]; isActive: boolean }

export function listTeamMembers(teamId: string): TeamMemberRow[] {
  return dbAll<Row>('SELECT id, name, email, avatarColor, role, isActive FROM members WHERE teamId = ?', [teamId]).map((r) => ({
    id: String(r.id), name: String(r.name), email: String(r.email ?? ''), avatarColor: String(r.avatarColor ?? '#6366f1'),
    roles: parseJson<string[]>(r.role as string, []), isActive: bool(r.isActive),
  }))
}

export function dutyAssignmentRows(teamId: string, typeName: string) {
  return dbAll<Row>(
    'SELECT id, type, memberId, startDate, endDate, isSynthetic, isArchived, deputyMemberId FROM assignments WHERE teamId = ? AND type = ?',
    [teamId, typeName],
  ).map((r) => ({
    id: String(r.id), type: String(r.type), memberId: String(r.memberId), startDate: String(r.startDate), endDate: String(r.endDate),
    isSynthetic: bool(r.isSynthetic), isArchived: bool(r.isArchived), deputyMemberId: str(r.deputyMemberId) ?? null,
  }))
}

/** Days off of a member in the team's sprint covering `today`, and the sprint's working days */
export function memberAbsence(teamId: string, memberId: string, today: string): { daysOff: number; workingDays: number } | null {
  const sprint = dbGet<{ id: string; startDate: string; endDate: string }>(
    'SELECT id, startDate, endDate FROM sprints WHERE teamId = ? AND startDate <= ? AND endDate >= ? ORDER BY startDate DESC LIMIT 1',
    [teamId, today, today],
  )
  if (!sprint) return null
  const cap = dbGet<{ daysOff: number }>('SELECT daysOff FROM sprint_capacity WHERE sprintId = ? AND memberId = ?', [sprint.id, memberId])
  let workingDays = 0
  const [ys, ms, ds] = sprint.startDate.split('-').map(Number)
  for (let d = new Date(ys, ms - 1, ds); ; d.setDate(d.getDate() + 1)) {
    const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    if (iso > sprint.endDate) break
    if (d.getDay() !== 0 && d.getDay() !== 6) workingDays++
  }
  return { daysOff: Number(cap?.daysOff ?? 0), workingDays }
}

/** Events of the given kinds for all cases of a team, grouped by case (checklist evaluation in lists) */
export function teamEventsByKinds(teamId: string, kinds: string[]): Map<string, SupportEvent[]> {
  if (kinds.length === 0) return new Map()
  const rows = dbAll<Row>(
    `SELECT * FROM support_case_events WHERE teamId = ? AND caseId IS NOT NULL AND kind IN (${kinds.map(() => '?').join(', ')})`,
    [teamId, ...kinds],
  )
  const out = new Map<string, SupportEvent[]>()
  for (const r of rows) {
    const e = toEvent(r)
    const list = out.get(e.caseId!) ?? []
    list.push(e)
    out.set(e.caseId!, list)
  }
  return out
}

/** Case events of a team from `since` (ISO) on, oldest first (meeting report: "since the last meeting") */
export function teamEventsSince(teamId: string, since: string): SupportEvent[] {
  return dbAll<Row>('SELECT * FROM support_case_events WHERE teamId = ? AND caseId IS NOT NULL AND createdAt >= ? ORDER BY createdAt, rowid', [teamId, since]).map(toEvent)
}

/** Known error of the knowledge base (global, not team-scoped) – only what a case link needs */
export function knownErrorTitle(id: string): string | undefined {
  return dbGet<{ title: string }>('SELECT title FROM known_errors WHERE id = ?', [id])?.title
}

/** Deletes all cases of a system for a team (demo reset); events, notes, links and reads cascade */
export function deleteTeamCases(teamId: string, system: string): number {
  const ids = dbAll<{ id: string }>('SELECT id FROM support_cases WHERE teamId = ? AND system = ?', [teamId, system]).map((r) => r.id)
  for (const id of ids) dbRun('DELETE FROM support_cases WHERE id = ?', [id])
  dbRun('DELETE FROM support_signals WHERE teamId = ?', [teamId])
  dbRun('DELETE FROM support_sync_state WHERE teamId = ?', [teamId])
  dbRun('DELETE FROM support_case_events WHERE teamId = ? AND caseId IS NULL', [teamId])
  return ids.length
}

// ─── Retention of done cases (SEC-15, see retention.ts) ──────────────────────

const EXPIRED_DONE = "lane = 'done' AND COALESCE(closedAt, laneChangedAt) < ?"

/**
 * Done cases of a team whose end (closedAt, else laneChangedAt) lies before the cutoff.
 * A case that holds the newest row of support_case_events waits for the next run: deleting the row
 * with the highest rowid lets SQLite hand that rowid out again, and the notification cursor (rowid,
 * notifications.ts) would then skip the next event.
 */
export function expiredDoneCaseIds(teamId: string, cutoffIso: string): string[] {
  return dbAll<{ id: string }>(
    `SELECT id FROM support_cases WHERE teamId = ? AND ${EXPIRED_DONE}
     AND NOT EXISTS (SELECT 1 FROM support_case_events e WHERE e.teamId = support_cases.teamId AND e.caseId = support_cases.id
       AND e.rowid = (SELECT MAX(rowid) FROM support_case_events))
     ORDER BY id`,
    [teamId, cutoffIso],
  ).map((r) => r.id)
}

/**
 * Deletes one expired done case with everything that belongs to it, in one transaction. Every statement
 * names the team and the case (tables without teamId check it via the case row, which goes last).
 * Notification bundles have no caseId: the case's event ids are removed from them, emptied bundles go.
 * false = the case no longer qualifies (reopened or not found) – nothing is deleted.
 */
export function deleteExpiredCase(teamId: string, caseId: string, cutoffIso: string): boolean {
  dbRun('BEGIN')
  try {
    if (!dbGet(`SELECT 1 FROM support_cases WHERE teamId = ? AND id = ? AND ${EXPIRED_DONE}`, [teamId, caseId, cutoffIso])) {
      dbRun('ROLLBACK')
      return false
    }
    const eventIds = new Set(
      dbAll<{ id: string }>('SELECT id FROM support_case_events WHERE teamId = ? AND caseId = ?', [teamId, caseId]).map((r) => r.id),
    )
    if (eventIds.size > 0) {
      const bundles = dbAll<{ id: string; eventIds: string }>("SELECT id, eventIds FROM support_notifications WHERE teamId = ? AND eventIds <> '[]'", [teamId])
      for (const b of bundles) {
        const ids = parseJson<string[]>(b.eventIds, [])
        const rest = ids.filter((id) => !eventIds.has(id))
        if (rest.length === ids.length) continue
        if (rest.length === 0) dbRun('DELETE FROM support_notifications WHERE teamId = ? AND id = ?', [teamId, b.id])
        else dbRun('UPDATE support_notifications SET eventIds = ? WHERE teamId = ? AND id = ?', [JSON.stringify(rest), teamId, b.id])
      }
    }
    const ofCase = 'caseId = ? AND EXISTS (SELECT 1 FROM support_cases WHERE id = ? AND teamId = ?)'
    dbRun('DELETE FROM support_case_events WHERE teamId = ? AND caseId = ?', [teamId, caseId])
    dbRun('DELETE FROM support_case_notes WHERE teamId = ? AND caseId = ?', [teamId, caseId])
    dbRun(`DELETE FROM support_case_links WHERE ${ofCase}`, [caseId, caseId, teamId])
    dbRun(`DELETE FROM support_case_reads WHERE ${ofCase}`, [caseId, caseId, teamId])
    dbRun('DELETE FROM support_outbox WHERE teamId = ? AND caseId = ?', [teamId, caseId])
    dbRun('DELETE FROM support_signals WHERE teamId = ? AND caseId = ?', [teamId, caseId])
    dbRun(`DELETE FROM support_cases WHERE teamId = ? AND id = ? AND ${EXPIRED_DONE}`, [teamId, caseId, cutoffIso])
    dbRun('COMMIT')
    return true
  } catch (err) {
    dbRun('ROLLBACK')
    throw err
  }
}

// ─── Outbox (mails and command steps, audit) ─────────────────────────────────

export type OutboxKind = 'mail_outlook' | 'mail_system' | 'mail_internal' | 'command_step' | 'notification'
export type OutboxStatus = 'pending' | 'sent' | 'logged' | 'failed' | 'dry_run' | 'manual_confirmed'

export interface OutboxRow {
  id: string
  caseId?: string
  kind: OutboxKind
  status: OutboxStatus
  commandId?: string
  stepKey?: string
  /** Without secrets; mails: from/to/cc/subject/body (our own text) */
  payload: Record<string, unknown>
  error?: string
  userId?: string
  userName?: string
  createdAt: string
  executedAt?: string
}

export function insertOutbox(teamId: string, row: Omit<OutboxRow, 'id' | 'createdAt'>, now: string): OutboxRow {
  const id = uid()
  dbRun(
    `INSERT INTO support_outbox (id, teamId, caseId, kind, status, commandId, stepKey, payload, error, userId, userName, createdAt, executedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, teamId, row.caseId ?? null, row.kind, row.status, row.commandId ?? null, row.stepKey ?? null, JSON.stringify(row.payload ?? {}),
      row.error ?? null, row.userId ?? null, row.userName ?? null, now, row.executedAt ?? null],
  )
  return { ...row, id, createdAt: now }
}

/** Later verdict on a step (post-check of an API command: written, but the ticket does not show it) */
export function setOutboxStatus(teamId: string, id: string, status: OutboxStatus, error?: string): void {
  dbRun('UPDATE support_outbox SET status = ?, error = ? WHERE id = ? AND teamId = ?', [status, error ?? null, id, teamId])
}

export function listOutbox(teamId: string, caseId: string): OutboxRow[] {
  return dbAll<Row>('SELECT * FROM support_outbox WHERE teamId = ? AND caseId = ? ORDER BY createdAt DESC', [teamId, caseId]).map((r) => ({
    id: String(r.id), caseId: str(r.caseId), kind: r.kind as OutboxKind, status: r.status as OutboxStatus, commandId: str(r.commandId),
    stepKey: str(r.stepKey), payload: parseJson(r.payload as string, {}), error: str(r.error), userId: str(r.userId),
    userName: str(r.userName), createdAt: String(r.createdAt), executedAt: str(r.executedAt),
  }))
}

// ─── Notification queue (bundling) ───────────────────────────────────────────

export type NotificationPriority = 'normal' | 'acute' | 'summary'
/** logged = demo mode or dev fallback, the mail never left the server (SEC-23) */
export type NotificationStatus = 'queued' | 'sent' | 'logged' | 'failed' | 'skipped'

export interface NotificationRow {
  id: string
  teamId: string
  recipientEmail: string
  recipientName?: string
  priority: NotificationPriority
  eventIds: string[]
  status: NotificationStatus
  dueAt: string
  sentAt?: string
  error?: string
  createdAt: string
}

function toNotification(r: Row): NotificationRow {
  return {
    id: String(r.id), teamId: String(r.teamId), recipientEmail: String(r.recipientEmail), recipientName: str(r.recipientName),
    priority: r.priority as NotificationPriority, eventIds: parseJson<string[]>(r.eventIds as string, []), status: r.status as NotificationStatus,
    dueAt: String(r.dueAt), sentAt: str(r.sentAt), error: str(r.error), createdAt: String(r.createdAt),
  }
}

/** Open normal bundle of a recipient (case-insensitive address) */
export function findOpenBundle(teamId: string, email: string): NotificationRow | undefined {
  const r = dbGet<Row>(
    "SELECT * FROM support_notifications WHERE teamId = ? AND lower(recipientEmail) = lower(?) AND status = 'queued' AND priority = 'normal' ORDER BY createdAt LIMIT 1",
    [teamId, email],
  )
  return r ? toNotification(r) : undefined
}

export function insertNotification(n: Omit<NotificationRow, 'id' | 'status' | 'sentAt' | 'error'>): NotificationRow {
  const id = uid()
  dbRun(
    'INSERT INTO support_notifications (id, teamId, recipientEmail, recipientName, priority, eventIds, status, dueAt, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, n.teamId, n.recipientEmail, n.recipientName ?? null, n.priority, JSON.stringify(n.eventIds), 'queued', n.dueAt, n.createdAt],
  )
  return { ...n, id, status: 'queued' }
}

export function appendToBundle(id: string, eventIds: string[]): void {
  dbRun('UPDATE support_notifications SET eventIds = ? WHERE id = ?', [JSON.stringify(eventIds), id])
}

export function dueNotifications(teamId: string, nowIso: string): NotificationRow[] {
  return dbAll<Row>("SELECT * FROM support_notifications WHERE teamId = ? AND status = 'queued' AND dueAt <= ? ORDER BY dueAt", [teamId, nowIso]).map(toNotification)
}

export function listNotifications(teamId: string): NotificationRow[] {
  return dbAll<Row>('SELECT * FROM support_notifications WHERE teamId = ? ORDER BY createdAt', [teamId]).map(toNotification)
}

export function setNotificationStatus(id: string, status: NotificationStatus, at: string, error?: string): void {
  dbRun('UPDATE support_notifications SET status = ?, sentAt = ?, error = ? WHERE id = ?', [status, at, error ?? null, id])
}

/** Events of a team after a rowid (cursor of the notification pass) */
export function eventsAfter(teamId: string, rowid: number, limit = 500): Array<SupportEvent & { rowid: number }> {
  return dbAll<Row>('SELECT rowid AS _rowid, * FROM support_case_events WHERE teamId = ? AND rowid > ? ORDER BY rowid LIMIT ?', [teamId, rowid, limit])
    .map((r) => ({ ...toEvent(r), rowid: Number(r._rowid) }))
}

export function maxEventRowid(teamId: string): number {
  return Number(dbGet<{ m: number | null }>('SELECT MAX(rowid) AS m FROM support_case_events WHERE teamId = ?', [teamId])?.m ?? 0)
}

export function eventsByIds(ids: string[]): SupportEvent[] {
  if (ids.length === 0) return []
  return dbAll<Row>(`SELECT * FROM support_case_events WHERE id IN (${ids.map(() => '?').join(', ')}) ORDER BY createdAt`, ids).map(toEvent)
}

/** E-mail of the member linked to a user account (own actions never notify oneself) */
export function memberEmailForUser(userId: string): string | undefined {
  return str(dbGet<Row>('SELECT m.email AS email FROM users u JOIN members m ON m.id = u.member_id WHERE u.id = ?', [userId])?.email)
}

export function memberForUser(userId: string): { id: string; name: string; email: string } | undefined {
  const r = dbGet<Row>('SELECT m.id AS id, m.name AS name, m.email AS email FROM users u JOIN members m ON m.id = u.member_id WHERE u.id = ?', [userId])
  return r ? { id: String(r.id), name: String(r.name), email: String(r.email ?? '') } : undefined
}

export function teamName(teamId: string): string {
  return String(dbGet<Row>('SELECT name FROM teams WHERE id = ?', [teamId])?.name ?? '')
}

// ─── Skills (dialog "find support") ──────────────────────────────────────────

export function teamSkills(teamId: string): Array<{ id: string; name: string }> {
  return dbAll<Row>('SELECT id, name FROM skills WHERE teamId = ? ORDER BY name', [teamId]).map((r) => ({ id: String(r.id), name: String(r.name) }))
}

export function memberSkillLevels(teamId: string, skillIds: string[]): Array<{ memberId: string; skillId: string; level: number }> {
  if (skillIds.length === 0) return []
  return dbAll<Row>(
    `SELECT ms.memberId AS memberId, ms.skillId AS skillId, ms.level AS level FROM member_skills ms JOIN members m ON m.id = ms.memberId
     WHERE m.teamId = ? AND ms.skillId IN (${skillIds.map(() => '?').join(', ')})`,
    [teamId, ...skillIds],
  ).map((r) => ({ memberId: String(r.memberId), skillId: String(r.skillId), level: Number(r.level ?? 0) }))
}
