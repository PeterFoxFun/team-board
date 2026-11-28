// Synchronisation with the support system (and Azure DevOps).
//
// Triggers (all end in runTeam): in-process scheduler (60 s), syncIfStale() from overview/summary,
// POST /sync ("Refresh"), POST /api/public/support/tick (Windows task scheduler under IIS).
// Scheduler and tick also run the daily retention of done cases afterwards (retention.ts, SEC-15).
//
// Flow per team: lease → team queue (create/update, R1/R8/R9) → conversation metadata of changed
// tickets (R3) → inquiry scan + marker (R2) → [first run in demo mode: demo seed] → Azure (R5).
// Rules are pure functions (rules.ts); this file only fetches, compares and persists.
//
// Lease (SEC-22): TTL 120 s, renewed by a heartbeat every 30 s while the run lasts. A fixed TTL cannot
// cover the longest run (initial import or conversation scan at ~2 requests/s can take many minutes), the
// heartbeat can – and a crashed process still frees the team after at most 120 s. If a renewal fails (the
// lease expired and another process took it), the run stops at the next phase boundary.
import crypto from 'crypto'
import { AdapterError, type ExternalConversation, type ExternalRequestDetail, type ExternalRequestSummary, type SupportSystemAdapter } from './adapters/adapter'
import { createAdapter } from './adapters/registry'
import { azureProviderFor, type AzureProvider, type AzureWorkItem } from './azure/azureSupport'
import { applyDemoSeed } from './demoSeed'
import {
  acquireLease, countCases, findCaseByExternal, getCase, getSyncState, insertCase, insertEvents, linksForTeam,
  listCases, loadTeamSettings, markEventsInitial, maskedSecrets, readSecret, recordSignal, releaseLease, renewLease,
  setSyncState, teamsWithSettings, updateCase, upsertLink,
} from './repo'
import {
  applyAzureState, applyExternalUpdate, applyInboundMail, applyInquirySignal, caseFromInquiry, caseFromQueueItem, classifyConversation, isTeamOwned, senderLabel,
  type NewEvent, type RuleContext, type RuleResult,
} from './rules'
import { notificationTick, notificationTickAll } from './notifications'
import { runRetentionAll } from './retention'
import { isConfigured } from './settings'
import type { SupportCase, SupportTeamSettings } from './types'

const OWNER = `${process.pid}-${crypto.randomUUID().slice(0, 8)}`
const MIN = 60_000
const lower = (s?: string) => (s ?? '').trim().toLowerCase()

export interface SyncOutcome { ran: boolean; ok: boolean; error?: string; created?: number; updated?: number }
interface Stats { created: number; updated: number; createdIds: string[] }

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Only the keys whose value actually differs (avoids touching updatedAt on every run) */
function changedOnly(c: SupportCase, patch: Partial<SupportCase> = {}): Partial<SupportCase> {
  const out: Partial<SupportCase> = {}
  for (const [k, v] of Object.entries(patch)) {
    const before = (c as unknown as Record<string, unknown>)[k]
    if (JSON.stringify(before ?? null) !== JSON.stringify(v ?? null)) (out as Record<string, unknown>)[k] = v
  }
  return out
}

/** Persists a rule result for an existing case */
function persist(teamId: string, c: SupportCase, res: RuleResult, now: string): SupportCase {
  const patch = changedOnly(c, res.patch)
  const updated = Object.keys(patch).length > 0 ? updateCase(teamId, c.id, patch, now) ?? c : c
  if (res.events.length > 0) insertEvents(teamId, c.id, res.events, now)
  return updated
}

function safeMessage(err: unknown): string {
  if (err instanceof AdapterError) return `${err.code}: ${err.message}`
  return 'error: unexpected failure' // never log or store raw errors (they may contain request headers)
}


// ─── Conversations (R3) ───────────────────────────────────────────────────────

/**
 * A new case: all existing conversations count as history (no events). Only their IDs are
 * remembered and the last inbound time is taken over. Contents are never stored.
 */
async function seedConversations(teamId: string, c: SupportCase, adapter: SupportSystemAdapter, ctx: RuleContext, now: string): Promise<SupportCase> {
  if (!adapter.capabilities.conversations) return c
  const convs = await adapter.getConversations(c.externalId, { metadataOnly: true })
  let lastInbound: ExternalConversation | undefined
  for (const conv of convs) {
    recordSignal(teamId, 'conversation', conv.id, c.id, now)
    const role = classifyConversation(conv, ctx.cfg)
    if ((role === 'support' || role === 'customer' || role === 'unknown') && conv.direction === 'in') {
      if (!lastInbound || conv.sentAt > lastInbound.sentAt) lastInbound = conv
    }
  }
  const lastAt = convs.reduce<string | undefined>((m, x) => (!m || x.sentAt > m ? x.sentAt : m), undefined)
  return updateCase(teamId, c.id, {
    conversationCount: convs.length,
    lastConversationAt: lastAt,
    ...(lastInbound ? { lastInboundAt: lastInbound.sentAt, lastInboundFrom: senderLabel(lastInbound.from) } : {}),
  }, now) ?? c
}

/** Existing case whose ticket changed: new conversations from support/customer → R3 */
async function checkConversations(teamId: string, c: SupportCase, adapter: SupportSystemAdapter, ctx: RuleContext, now: string): Promise<SupportCase> {
  if (!adapter.capabilities.conversations) return c
  const convs = await adapter.getConversations(c.externalId, { metadataOnly: true })
  let current = c
  for (const conv of [...convs].sort((a, b) => a.sentAt.localeCompare(b.sentAt))) {
    if (!recordSignal(teamId, 'conversation', conv.id, c.id, now)) continue
    const role = classifyConversation(conv, ctx.cfg)
    if (role === 'own' || role === 'system' || conv.direction !== 'in') continue
    current = persist(teamId, current, applyInboundMail(current, { from: conv.from, role, at: conv.sentAt, conversationId: conv.id }, ctx), now)
  }
  const lastAt = convs.reduce<string | undefined>((m, x) => (!m || x.sentAt > m ? x.sentAt : m), undefined)
  return persist(teamId, current, { patch: { conversationCount: convs.length, lastConversationAt: lastAt }, events: [] }, now)
}

// ─── Team queue (R1, R8, R9) ──────────────────────────────────────────────────

async function processQueueItem(teamId: string, r: ExternalRequestSummary, adapter: SupportSystemAdapter, ctx: RuleContext, stats: Stats, initial: boolean) {
  const now = ctx.now
  const existing = findCaseByExternal(teamId, adapter.system, r.externalId)
  if (!existing) {
    const first = adapter.capabilities.firstTechnician ? (r as ExternalRequestDetail).firstTechnician : undefined
    const res = caseFromQueueItem(r, ctx, { system: adapter.system, firstTechnician: first })
    // "Ball since" of a newly seen ticket: when it was last changed in the support system
    const since = r.updatedAt && r.updatedAt < now ? r.updatedAt : now
    const c = insertCase(teamId, { ...res.create!, laneChangedAt: since }, now)
    insertEvents(teamId, c.id, res.events, initial ? since : now)
    await seedConversations(teamId, c, adapter, ctx, now)
    stats.created++
    stats.createdIds.push(c.id)
    return
  }
  const changed = existing.externalUpdatedAt !== r.updatedAt
  let c = persist(teamId, existing, applyExternalUpdate(existing, r, ctx), now)
  if (changed) {
    c = await checkConversations(teamId, c, adapter, ctx, now)
    stats.updated++
  }
}

async function syncQueue(teamId: string, adapter: SupportSystemAdapter, ctx: RuleContext, stats: Stats, opts: { initial: boolean; reconcile: boolean }) {
  const cfg = ctx.cfg
  const nowMs = Date.parse(ctx.now)
  const st = getSyncState(teamId, 'queue')
  const run = (st?.runCount ?? 0) + 1
  const base = {
    groupNames: cfg.queue.groupNames,
    teamAccount: cfg.queue.teamAccount.email ? cfg.queue.teamAccount : undefined,
    closedStatuses: cfg.queue.closedStatuses,
  }

  let list: ExternalRequestSummary[]
  if (opts.initial) {
    // First run: all open tickets plus closed ones of the look-back period, so the board starts with history
    const since = new Date(nowMs - cfg.sync.initialLookbackDays * 24 * 60 * MIN).toISOString()
    const open = await adapter.listQueue({ ...base, includeClosed: false })
    const recent = await adapter.listQueue({ ...base, updatedSince: since, includeClosed: true })
    list = [...new Map([...open, ...recent].map((r) => [r.externalId, r])).values()]
  } else {
    const since = st?.cursor ? new Date(Date.parse(st.cursor) - 2 * MIN).toISOString() : undefined
    list = await adapter.listQueue({ ...base, updatedSince: since, includeClosed: true })
  }
  for (const r of list) await processQueueItem(teamId, r, adapter, ctx, stats, opts.initial)

  // Full reconcile: tickets that left the team no longer show up in the group filter (R8)
  if (!opts.initial && (opts.reconcile || run % Math.max(1, cfg.sync.reconcileEveryRuns) === 0)) {
    const full = new Set((await adapter.listQueue({ ...base, includeClosed: false })).map((r) => r.externalId))
    for (const c of listCases(teamId, adapter.system, { doneDays: 0 })) {
      if (!c.inTeamQueue || c.lane === 'done' || full.has(c.externalId)) continue
      try {
        const fresh = await adapter.getRequest(c.externalId)
        persist(teamId, c, applyExternalUpdate(c, fresh, ctx), ctx.now)
      } catch (err) {
        if (!(err instanceof AdapterError && err.code === 'not_found')) throw err
      }
    }
  }

  const cursor = list.reduce<string | undefined>((m, r) => (r.updatedAt && (!m || r.updatedAt > m) ? r.updatedAt : m), st?.cursor)
  setSyncState(teamId, 'queue', { cursor, runCount: run, lastRunAt: ctx.now, lastSuccessAt: ctx.now })
}

// ─── Inquiry scan (R2) ────────────────────────────────────────────────────────

/**
 * Finds requests of other technicians where a mail went to the development address(es).
 * Existing inquiry cases are updated here as well (they are not part of the team queue).
 */
async function syncInquiries(teamId: string, adapter: SupportSystemAdapter, ctx: RuleContext, stats: Stats, initial: boolean) {
  const cfg = ctx.cfg
  const scan = cfg.inquiryDetection.conversationScan
  if (!scan.enabled || !adapter.capabilities.conversationRecipients || !adapter.listUpdatedSince) return
  const devs = new Set(scan.devAddresses.map(lower).filter(Boolean))
  if (devs.size === 0) return
  const st = getSyncState(teamId, 'inquiry_scan')
  const since = st?.cursor ?? new Date(Date.parse(ctx.now) - cfg.sync.inquiryLookbackDays * 24 * 60 * MIN).toISOString()

  const list = await adapter.listUpdatedSince({
    since, limit: scan.maxRequestsPerRun, excludeGroups: cfg.queue.groupNames, openOnly: false, closedStatuses: cfg.queue.closedStatuses,
  })
  for (const r of list) {
    const existing = findCaseByExternal(teamId, adapter.system, r.externalId)
    if (existing) {
      if (existing.externalUpdatedAt === r.updatedAt) continue
      const c = persist(teamId, existing, applyExternalUpdate(existing, r, ctx), ctx.now)
      await checkConversations(teamId, c, adapter, ctx, ctx.now)
      stats.updated++
      continue
    }
    if (cfg.queue.closedStatuses.some((s) => lower(s) === lower(r.status))) continue
    const convs = await adapter.getConversations(r.externalId, { metadataOnly: true })
    const hit = convs.find((c) => c.sentAt >= since && [...c.to, ...c.cc].some((p) => devs.has(lower(p.email))))
    if (!hit || !recordSignal(teamId, 'inquiry_scan', hit.id, null, ctx.now)) continue
    const res = caseFromInquiry(r, ctx, { system: adapter.system, source: 'inquiry_scan', signal: hit.id })
    // Observed first technician: the supporter who asked
    const c = insertCase(teamId, { ...res.create!, laneChangedAt: hit.sentAt, firstTechnicianName: r.technician?.name, firstTechnicianEmail: r.technician?.email }, ctx.now)
    insertEvents(teamId, c.id, res.events, initial ? hit.sentAt : ctx.now)
    await seedConversations(teamId, c, adapter, ctx, ctx.now)
    stats.created++
    stats.createdIds.push(c.id)
  }
  setSyncState(teamId, 'inquiry_scan', { cursor: ctx.now, lastRunAt: ctx.now, lastSuccessAt: ctx.now })
}

// ─── Marker source (R2) ───────────────────────────────────────────────────────

/**
 * The supporter sets an extra field on the ticket (e.g. pick list "development asked" = team).
 * Every marked open request becomes an inquiry case once (dedup per ticket in support_signals).
 */
async function syncMarker(teamId: string, adapter: SupportSystemAdapter, ctx: RuleContext, stats: Stats) {
  const m = ctx.cfg.inquiryDetection.marker
  if (!m.enabled || !m.field || !m.value || !adapter.listByField) return
  const list = await adapter.listByField({ field: m.field, value: m.value, limit: ctx.cfg.inquiryDetection.conversationScan.maxRequestsPerRun, closedStatuses: ctx.cfg.queue.closedStatuses })
  for (const r of list) {
    if (isTeamOwnedRequest(r, ctx)) continue // already a team case via the queue
    const existing = findCaseByExternal(teamId, adapter.system, r.externalId)
    if (!recordSignal(teamId, 'marker', `${r.externalId}:${r.updatedAt ?? ''}`, existing?.id ?? null, ctx.now)) continue
    const res = applyInquirySignal(existing ?? null, r, ctx, { system: adapter.system, source: 'marker', signal: m.field })
    if (existing) { persist(teamId, existing, res, ctx.now); continue }
    const c = insertCase(teamId, { ...res.create!, firstTechnicianName: r.technician?.name, firstTechnicianEmail: r.technician?.email }, ctx.now)
    insertEvents(teamId, c.id, res.events, ctx.now)
    await seedConversations(teamId, c, adapter, ctx, ctx.now)
    stats.created++
    stats.createdIds.push(c.id)
  }
  setSyncState(teamId, 'marker', { lastRunAt: ctx.now, lastSuccessAt: ctx.now })
}

const isTeamOwnedRequest = (r: ExternalRequestSummary, ctx: RuleContext) => isTeamOwned(r, ctx.cfg)

// ─── Azure DevOps (R5) ────────────────────────────────────────────────────────

/** Links a work item to a case (auto-detected or manual) and applies R5 */
export function attachWorkItem(teamId: string, c: SupportCase, item: AzureWorkItem, opts: { auto: boolean; ctx: RuleContext; actor?: NewEvent }): SupportCase {
  const before = linksForTeam(teamId, 'azure_workitem').find((l) => l.caseId === c.id && l.ref === item.id)
  const { created } = upsertLink(c.id, {
    kind: 'azure_workitem', ref: item.id, title: item.title, state: item.state, workItemType: item.type, assignedTo: item.assignedTo,
    iterationPath: item.iterationPath, url: item.url, autoDetected: opts.auto,
  }, opts.ctx.now)
  const events: NewEvent[] = []
  if (created) {
    events.push(opts.actor
      ? { ...opts.actor, kind: 'azure_linked', data: { id: item.id, title: item.title, auto: false } }
      : { kind: 'azure_linked', actorType: 'system', data: { id: item.id, title: item.title, auto: opts.auto } })
  }
  const r5 = applyAzureState(c, { id: item.id, from: created ? undefined : before?.state, to: item.state }, opts.ctx)
  return persist(teamId, c, { patch: r5.patch, events: [...events, ...r5.events] }, opts.ctx.now)
}

/** Searches Azure for bugs with the support numbers of the given cases (auto-link) */
export async function detectWorkItems(teamId: string, cases: SupportCase[], provider: AzureProvider, ctx: RuleContext): Promise<number> {
  const ids = cases.map((c) => c.displayId)
  if (ids.length === 0) return 0
  const found = await provider.findBySupportIds(ids)
  let linked = 0
  for (const item of found) {
    const c = cases.find((x) => x.displayId === item.supportId)
    if (!c) continue
    attachWorkItem(teamId, c, item, { auto: true, ctx })
    linked++
  }
  return linked
}

async function syncAzure(teamId: string, cfg: SupportTeamSettings, system: string, ctx: RuleContext, force: boolean) {
  const st = getSyncState(teamId, 'azure')
  if (!force && st?.lastRunAt && Date.parse(ctx.now) - Date.parse(st.lastRunAt) < cfg.sync.azureIntervalMinutes * MIN) return
  const provider = azureProviderFor(teamId, cfg)
  if (!provider) return
  const open = listCases(teamId, system, { doneDays: 0 }).filter((c) => c.lane !== 'done')
  const links = linksForTeam(teamId, 'azure_workitem')
  const linkedCaseIds = new Set(links.map((l) => l.caseId))

  await detectWorkItems(teamId, open.filter((c) => !linkedCaseIds.has(c.id) && c.type !== 'inquiry'), provider, ctx)

  // Refresh states of linked items of open cases
  const openIds = new Set(open.map((c) => c.id))
  const relevant = links.filter((l) => openIds.has(l.caseId))
  if (relevant.length > 0) {
    const fresh = new Map((await provider.getWorkItems([...new Set(relevant.map((l) => l.ref))])).map((w) => [w.id, w]))
    for (const l of relevant) {
      const item = fresh.get(l.ref)
      const c = open.find((x) => x.id === l.caseId)
      if (!item || !c) continue
      if (lower(item.state) !== lower(l.state) || item.title !== l.title) attachWorkItem(teamId, getCase(teamId, c.id) ?? c, item, { auto: l.autoDetected, ctx })
    }
  }
  setSyncState(teamId, 'azure', { lastRunAt: ctx.now, lastSuccessAt: ctx.now })
}

// ─── Run ──────────────────────────────────────────────────────────────────────

const running = new Map<string, Promise<SyncOutcome>>()

export const LEASE_TTL_MS = 120_000
const LEASE_HEARTBEAT_MS = 30_000

export interface LeaseHeartbeat { stop(): void; readonly lost: boolean }

/** Renews the lease every `intervalMs` until stopped; `clock` gives the current (possibly simulated) time */
export function startLeaseHeartbeat(teamId: string, owner: string, clock: () => Date, intervalMs = LEASE_HEARTBEAT_MS): LeaseHeartbeat {
  let lost = false
  const timer = setInterval(() => {
    if (lost) return
    if (!renewLease(teamId, owner, clock(), LEASE_TTL_MS)) {
      lost = true
      console.warn(`[support] sync lease of team ${teamId} lost – the run stops at the next step`)
    }
  }, intervalMs)
  timer.unref()
  return { stop: () => clearInterval(timer), get lost() { return lost } }
}

export interface RunOptions { reason?: string; forceAzure?: boolean; reconcile?: boolean; now?: Date }

/** One synchronisation of a team. Parallel calls for the same team share the running promise. */
export function runTeam(teamId: string, opts: RunOptions = {}): Promise<SyncOutcome> {
  const existing = running.get(teamId)
  if (existing) return existing
  const p = runTeamInner(teamId, opts).finally(() => running.delete(teamId))
  running.set(teamId, p)
  return p
}

async function runTeamInner(teamId: string, opts: RunOptions): Promise<SyncOutcome> {
  const record = loadTeamSettings(teamId)
  const cfg = record.config
  const secrets = maskedSecrets(teamId)
  if (!isConfigured(record.stored, cfg, secrets.sdpToken.set && !secrets.sdpToken.unreadable)) return { ran: false, ok: true }

  const nowDate = opts.now ?? new Date()
  if (!acquireLease(teamId, OWNER, nowDate, LEASE_TTL_MS)) return { ran: false, ok: true }
  const startedAt = Date.now()
  const heartbeat = startLeaseHeartbeat(teamId, OWNER, () => new Date(nowDate.getTime() + Date.now() - startedAt))
  const keepLease = () => { if (heartbeat.lost) throw new AdapterError('error', 'Sync lease lost') }
  const ctx: RuleContext = { cfg, now: nowDate.toISOString() }
  const stats: Stats = { created: 0, updated: 0, createdIds: [] }
  const all = getSyncState(teamId, 'all')
  try {
    const adapter = createAdapter(teamId, cfg, { sdpToken: readSecret(teamId, 'sdpToken') })
    const initial = countCases(teamId, adapter.system) === 0
    await syncQueue(teamId, adapter, ctx, stats, { initial, reconcile: !!opts.reconcile })
    keepLease()
    await syncInquiries(teamId, adapter, ctx, stats, initial)
    keepLease()
    await syncMarker(teamId, adapter, ctx, stats)
    keepLease()
    if (initial && adapter.kind === 'mock' && stats.created > 0) applyDemoSeed(teamId, cfg, nowDate)
    await syncAzure(teamId, cfg, adapter.system, ctx, initial || !!opts.forceAzure)
    if (initial) finishInitialImport(teamId, adapter.system, stats.createdIds)

    setSyncState(teamId, 'all', { lastRunAt: ctx.now, lastSuccessAt: ctx.now, error: undefined, errorSince: undefined, runCount: (all?.runCount ?? 0) + 1 })
    if (!opts.now) void notificationTick(teamId).catch(() => undefined)
    return { ran: true, ok: true, created: stats.created, updated: stats.updated }
  } catch (err) {
    const message = safeMessage(err)
    const errorSince = all?.errorSince ?? ctx.now
    setSyncState(teamId, 'all', { lastRunAt: ctx.now, error: message, errorSince, runCount: (all?.runCount ?? 0) + 1 })
    // Team-wide event once per outage, when it lasts longer than 30 minutes
    if (Date.parse(ctx.now) - Date.parse(errorSince) > 30 * MIN && recordSignal(teamId, 'sync_failed', errorSince, null, ctx.now)) {
      insertEvents(teamId, null, [{ kind: 'sync_failed', actorType: 'system', data: { since: errorSince, message } }], ctx.now)
    }
    // Log only team and error code (SEC-21, 06 §4): the message text comes from the support system
    // and may contain ticket or person data. The text stays in support_sync_state for the admin view.
    console.error(`[support] sync of team ${teamId} failed: ${err instanceof AdapterError ? err.code : 'unexpected'}`)
    return { ran: true, ok: false, error: message }
  } finally {
    heartbeat.stop()
    releaseLease(teamId, OWNER)
  }
}

/**
 * After the first import: cases already moved on (in development, waiting, done …) are history
 * and do not count as "new for you"; their "ball since" is the last change in the support system,
 * not the moment of the import.
 */
function finishInitialImport(teamId: string, system: string, createdIds: string[]) {
  const created = new Set(createdIds)
  const cases = listCases(teamId, system, { doneDays: null }).filter((c) => created.has(c.id))
  markEventsInitial(teamId, cases.filter((c) => c.lane !== 'new').map((c) => c.id))
  for (const c of cases) {
    if (c.externalUpdatedAt && c.laneChangedAt > c.externalUpdatedAt && c.laneChangedAt === c.updatedAt) {
      updateCase(teamId, c.id, { laneChangedAt: c.externalUpdatedAt }, c.updatedAt)
    }
  }
}

// ─── When is a team due? Scheduler, tick, "sync if stale" ────────────────────

/** Next run: regular interval; during an outage the pause grows with its duration (max. 30 min) */
export function isDue(teamId: string, cfg: SupportTeamSettings, now = new Date()): boolean {
  const st = getSyncState(teamId, 'all')
  if (!st?.lastRunAt) return true
  const interval = cfg.sync.intervalMinutes * MIN
  const since = now.getTime() - Date.parse(st.lastRunAt)
  if (!st.error || !st.errorSince) return since >= interval
  const outage = now.getTime() - Date.parse(st.errorSince)
  return since >= Math.min(30 * MIN, Math.max(interval, outage / 2))
}

export async function runDueTeams(reason: string): Promise<Array<{ teamId: string; ran: boolean; ok: boolean }>> {
  const out: Array<{ teamId: string; ran: boolean; ok: boolean }> = []
  for (const teamId of teamsWithSettings()) {
    const { config, stored } = loadTeamSettings(teamId)
    if (!stored || !config.enabled || !isDue(teamId, config)) { out.push({ teamId, ran: false, ok: true }); continue }
    const r = await runTeam(teamId, { reason })
    out.push({ teamId, ran: r.ran, ok: r.ok })
  }
  return out
}

/** Non-blocking: starts a run when the last success is older than maxAgeMs */
export function syncIfStale(teamId: string, maxAgeMs = 120_000): void {
  const st = getSyncState(teamId, 'all')
  if (running.has(teamId)) return
  if (st?.lastRunAt && Date.now() - Date.parse(st.lastRunAt) < maxAgeMs) return
  void runTeam(teamId, { reason: 'stale' }).catch(() => undefined)
}

export function isRunning(teamId: string): boolean {
  return running.has(teamId)
}

let timer: NodeJS.Timeout | null = null

export function startSupportScheduler(): void {
  if (process.env.SUPPORT_SYNC_ENABLED === 'false' || timer) return
  const tick = () => {
    runDueTeams('scheduler')
      .then(() => { runRetentionAll() })
      .then(() => notificationTickAll())
      .catch((err) => console.error('[support] scheduler failed:', (err as Error).name))
  }
  timer = setInterval(tick, 60_000)
  timer.unref()
  setTimeout(tick, 5_000).unref()
}

/** Re-detection for one case ("search now" in the Azure card) */
export async function detectForCase(teamId: string, c: SupportCase, cfg: SupportTeamSettings): Promise<number> {
  const provider = azureProviderFor(teamId, cfg)
  if (!provider) throw new AdapterError('error', 'Azure DevOps is not connected')
  return detectWorkItems(teamId, [c], provider, { cfg, now: new Date().toISOString() })
}

export interface RefreshOptions {
  /** Adapter of a running command (one client → one throttle) */
  adapter?: SupportSystemAdapter
  /** Post-check of an API command: the board caused the change itself */
  causedBy?: { commandId: string; actorName: string; userId?: string }
}

/** Changes the board wrote itself are the user's (not "external"), and "left the team" is not reported */
function ownChange(res: RuleResult, by: NonNullable<RefreshOptions['causedBy']>): RuleResult {
  return {
    patch: res.patch,
    events: res.events
      .filter((e) => e.kind !== 'left_team_queue')
      .map((e) => (e.kind === 'external_status_changed' || e.kind === 'external_assignee_changed'
        ? { ...e, actorType: 'user' as const, actorName: by.actorName, userId: by.userId, data: { ...e.data, commandId: by.commandId } }
        : e)),
  }
}

/** Refreshes one case from the support system and also returns the fresh request (post-check of commands) */
export async function refreshCaseDetailed(teamId: string, c: SupportCase, cfg: SupportTeamSettings, opts: RefreshOptions = {}): Promise<{ case: SupportCase; fresh: ExternalRequestDetail }> {
  const adapter = opts.adapter ?? createAdapter(teamId, cfg, { sdpToken: readSecret(teamId, 'sdpToken') })
  const ctx: RuleContext = { cfg, now: new Date().toISOString() }
  const fresh = await adapter.getRequest(c.externalId)
  const res = applyExternalUpdate(c, fresh, ctx)
  const updated = persist(teamId, c, opts.causedBy ? ownChange(res, opts.causedBy) : res, ctx.now)
  return { case: await checkConversations(teamId, updated, adapter, ctx, ctx.now), fresh }
}

/** Refreshes one case from the support system (detail page "Refresh", command preview) */
export async function refreshCase(teamId: string, c: SupportCase, cfg: SupportTeamSettings, opts: RefreshOptions = {}): Promise<SupportCase> {
  return (await refreshCaseDetailed(teamId, c, cfg, opts)).case
}

