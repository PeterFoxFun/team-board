// DB part of the commands: preview with a fresh ticket, execution with outbox, events and local effects.
// Definitions, step preview, write targets and the post-check comparison are pure (commands.ts).
//
// Guided (manual): the user did the support-system steps by hand and confirmed each one. The board then
// sends its own mails (outlook/internal), records the confirmed system mails and applies the local effects.
// A failing board mail stops the command before any local effect.
//
// API mode (Phase 4 – 04_TECHNIK.md §7, guard rails 05_INTEGRATIONEN.md §2.5):
//   1. mode check (writeEnabled, adapter capability, permission) – otherwise mode_unavailable
//   2. rate limit: 30 API commands per user and 10 minutes (history in SQLite, SEC-22)
//   3. fresh fetch; no last_updated_time → mode_unavailable/no_timestamp (SEC-29);
//      last_updated_time ≠ the one of the preview → conflict (409); nothing is written in both cases
//   4. the same checks as guided (preconditions, confirmations of remaining manual steps, mail blockers)
//   5. steps strictly one after another, the first failure stops the command; dryRun → outbox 'dry_run'
//      and no call to the support system
//   6. post-check: before the first step after the writes (mails, local effects) the ticket is loaded again
//      and compared with the targets; a mismatch stops the command as "unclear"
//   7. every step → support_outbox (payload without secrets), event command_executed { mode, dryRun, ok }
// Mails and local effects only follow once the support system shows the written state, so nobody is told
// "returned" while the ticket still sits with us.
import { AdapterError, type ExternalRequestDetail, type SupportSystemAdapter } from './adapters/adapter'
import { createAdapter } from './adapters/registry'
import {
  API_COMMAND_LIMIT, buildCommandPreview, missingConfirmations, rateWindow, recipientIdsFor, sameInstant, verifyWrite,
  type CommandDefinition, type CommandOverrides, type CommandPreview, type ManualReason, type PreviewEnv, type WriteTarget,
} from './commands'
import { composeMail, deliver, defaultChannel, type MailContext } from './mail'
import { loadMailContext, recordSentMail, withCommitment, type MailUser } from './mailService'
import { kickNotifications } from './notifications'
import { clearRateEvents, getCase, insertEvents, insertOutbox, markRead, readSecret, setOutboxStatus, takeRateSlot, updateCase } from './repo'
import { laneChange, markCommitmentCommunicated, type NewEvent } from './rules'
import { refreshCaseDetailed } from './sync'
import { resolveTemplate } from './templates'
import type { SupportCase, SupportTeamSettings } from './types'

/** What the user may do; writeEnabled and dryRun come from the team settings */
export interface CommandEnv { canWrite: boolean }

export type CommandMode = 'api' | 'manual'

function adapterFor(teamId: string, cfg: SupportTeamSettings): SupportSystemAdapter | undefined {
  try { return createAdapter(teamId, cfg, { sdpToken: readSecret(teamId, 'sdpToken') }) } catch { return undefined }
}

function previewEnv(cfg: SupportTeamSettings, c: SupportCase, adapter: SupportSystemAdapter | undefined, env: CommandEnv, requestedMode?: CommandMode): PreviewEnv {
  return {
    writeEnabled: cfg.connection.writeEnabled,
    dryRun: cfg.connection.dryRun,
    canWrite: env.canWrite,
    write: adapter?.capabilities.write,
    requestedMode,
    ticketUrl: adapter?.requestUrl(c.externalId),
  }
}

export function parseOverrides(raw: unknown): CommandOverrides {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out: CommandOverrides = {}
  if (typeof o.version === 'string') out.version = o.version.slice(0, 60)
  if (o.bodies && typeof o.bodies === 'object') {
    out.bodies = {}
    for (const [k, v] of Object.entries(o.bodies as Record<string, unknown>)) if (/^[a-z_]{2,40}$/.test(k) && typeof v === 'string') out.bodies[k] = v.slice(0, 20_000)
  }
  if (Array.isArray(o.skip)) out.skip = o.skip.filter((x): x is string => typeof x === 'string').slice(0, 20)
  const cm = o.commitment as Record<string, unknown> | undefined
  if (cm && typeof cm.version === 'string' && cm.version.trim()) {
    out.commitment = { version: cm.version.trim().slice(0, 60), ...(typeof cm.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(cm.date) ? { date: cm.date } : {}) }
  }
  return out
}

export const parseMode = (raw: unknown): CommandMode | undefined => (raw === 'api' || raw === 'manual' ? raw : undefined)

async function context(teamId: string, c: SupportCase, cfg: SupportTeamSettings, user: MailUser, overrides: CommandOverrides) {
  const ctx0 = await loadMailContext(teamId, c, cfg, user, { fetchRequester: false })
  return withCommitment(ctx0, overrides.commitment, user, new Date().toISOString())
}

/** Preview: fetches the ticket fresh (so "before" is current); without connection the stored state is shown */
export async function previewCommand(
  teamId: string, c: SupportCase, cfg: SupportTeamSettings, user: MailUser, def: CommandDefinition, overrides: CommandOverrides, env: CommandEnv,
  requestedMode?: CommandMode,
): Promise<CommandPreview & { stale: boolean }> {
  const adapter = adapterFor(teamId, cfg)
  let current = c
  let fresh: ExternalRequestDetail | undefined
  let stale = false
  try {
    if (!adapter) throw new Error('no adapter')
    const r = await refreshCaseDetailed(teamId, c, cfg, { adapter })
    current = r.case
    fresh = r.fresh
  } catch { stale = true }
  const { ctx } = await context(teamId, current, cfg, user, overrides)
  return { ...buildCommandPreview(def, ctx, { ...previewEnv(cfg, current, adapter, env, requestedMode), fresh }, overrides), stale }
}

// ─── Rate limit (API mode) ───────────────────────────────────────────────────

// History in SQLite (support_rate_events, SEC-22): survives iisnode recycling and holds across several
// processes. Every API attempt counts, conflicts (409) included.
const RATE_KIND = 'api_command'

/** Tests only */
export function resetCommandRateLimit(): void {
  clearRateEvents(RATE_KIND)
}

function takeApiSlot(user: MailUser, now = Date.now()): { allowed: boolean; retryAfterSec: number } {
  const slot = takeRateSlot(user.userId || user.name, RATE_KIND, now, API_COMMAND_LIMIT)
  if (slot.allowed) return { allowed: true, retryAfterSec: 0 }
  return { allowed: false, retryAfterSec: Math.max(1, rateWindow(slot.recent, now).retryAfterSec) }
}

// ─── Execute ─────────────────────────────────────────────────────────────────

export interface StepResult {
  key: string
  ok: boolean
  skipped?: boolean
  /** sent = written via API · dry_run = only logged · unclear = written, but the post-check does not confirm it */
  status?: string
  error?: string
}

export interface ConflictInfo { updatedAt: string | null; status?: string; technicianName?: string }

export interface ExecuteBody {
  mode?: CommandMode
  /** API mode: last_updated_time of the preview (conflict check) */
  expectedExternalUpdatedAt?: string | null
  confirmedSteps: string[]
  overrides: CommandOverrides
  confirmPlaceholders?: boolean
}

interface RunInfo { mode: CommandMode; dryRun: boolean }

export type ExecuteOutcome =
  | ({ ok: true; results: StepResult[]; case: SupportCase; next?: string; verified: boolean } & RunInfo)
  | { ok: false; code: 'preconditions' | 'steps_unconfirmed' | 'mail_blocked' | 'confirm_placeholders' | 'external_in_command'; detail: string[] }
  | { ok: false; code: 'mode_unavailable'; reason?: ManualReason }
  | { ok: false; code: 'conflict'; conflict: ConflictInfo; case: SupportCase }
  | { ok: false; code: 'rate_limited'; retryAfterSec: number }
  | { ok: false; code: 'support_unreachable'; error: string }
  | ({ ok: false; code: 'step_failed'; results: StepResult[]; case: SupportCase } & RunInfo)

/** One write through the adapter (capability was checked when building the preview) */
async function runWrite(adapter: SupportSystemAdapter, externalId: string, t: WriteTarget): Promise<void> {
  if (t.kind === 'setStatus') return adapter.setStatus!(externalId, t.status)
  if (t.kind === 'setField') return adapter.setField!(externalId, t.fieldKey, t.value)
  return adapter.assign!(externalId, { groupName: t.groupName, technician: t.technician })
}

/** Safe error text for the audit (AdapterError messages never contain tokens or raw responses) */
const auditError = (err: unknown) => (err instanceof AdapterError ? `${err.code}: ${err.message}`.slice(0, 300) : 'error: unexpected failure')

export async function executeCommand(
  teamId: string, c: SupportCase, cfg: SupportTeamSettings, user: MailUser, def: CommandDefinition, body: ExecuteBody, env: CommandEnv,
): Promise<ExecuteOutcome> {
  const now = new Date().toISOString()
  const actor = { actorName: user.name, userId: user.userId }
  const mode: CommandMode = body.mode === 'api' ? 'api' : 'manual'
  const adapter = adapterFor(teamId, cfg)
  let base = c
  let fresh: ExternalRequestDetail | undefined

  if (mode === 'api') {
    // Cheap checks first (stored state): is API mode possible at all, is the user within the limit?
    const probe = buildCommandPreview(def, (await context(teamId, c, cfg, user, body.overrides)).ctx, previewEnv(cfg, c, adapter, env, 'api'), body.overrides)
    if (probe.mode !== 'api' || !adapter) return { ok: false, code: 'mode_unavailable', reason: probe.reasonIfManual }
    const slot = takeApiSlot(user)
    if (!slot.allowed) return { ok: false, code: 'rate_limited', retryAfterSec: slot.retryAfterSec }
    try {
      const r = await refreshCaseDetailed(teamId, c, cfg, { adapter })
      base = r.case
      fresh = r.fresh
    } catch (err) {
      return { ok: false, code: 'support_unreachable', error: err instanceof AdapterError ? err.code : 'error' }
    }
    // Without a fresh last_updated_time the conflict check cannot work (SEC-29) → nothing is written.
    // This also covers expectedExternalUpdatedAt = null: it can only ever match a missing timestamp.
    if (!fresh.updatedAt) return { ok: false, code: 'mode_unavailable', reason: 'no_timestamp' }
    // Conflict: the ticket changed since the preview → nothing is written, the user reloads
    if (!sameInstant(fresh.updatedAt, body.expectedExternalUpdatedAt)) {
      return { ok: false, code: 'conflict', conflict: { updatedAt: fresh.updatedAt ?? null, status: fresh.status, technicianName: fresh.technician?.name }, case: base }
    }
  }

  const { ctx, result: commitmentResult } = await context(teamId, base, cfg, user, body.overrides)
  const preview = buildCommandPreview(def, ctx, { ...previewEnv(cfg, base, adapter, env, mode), fresh }, body.overrides)
  if (mode === 'api' && preview.mode !== 'api') return { ok: false, code: 'mode_unavailable', reason: preview.reasonIfManual }
  const dryRun = preview.dryRun
  const skip = body.overrides.skip ?? []

  // ─── Checks before anything is written ───
  if (preview.unmet.length > 0) return { ok: false, code: 'preconditions', detail: preview.unmet }
  const missing = missingConfirmations(preview, body.confirmedSteps, skip)
  if (missing.length > 0) return { ok: false, code: 'steps_unconfirmed', detail: missing }
  const active = preview.steps.filter((s) => !(s.optional && skip.includes(s.key)))
  const blocked = active.filter((s) => s.mail?.blocked).map((s) => s.key)
  if (blocked.length > 0) return { ok: false, code: 'mail_blocked', detail: blocked }
  const external = active.filter((s) => (s.mail?.externalRecipients.length ?? 0) > 0).map((s) => s.key)
  if (external.length > 0) return { ok: false, code: 'external_in_command', detail: external }
  const placeholders = active.filter((s) => (s.mail?.missingPlaceholders.length ?? 0) > 0).map((s) => s.key)
  if (placeholders.length > 0 && body.confirmPlaceholders !== true) return { ok: false, code: 'confirm_placeholders', detail: placeholders }

  // The commitment typed in the dialog is stored first, so mails and the local step see it
  let current = base
  if (commitmentResult?.patch) {
    current = updateCase(teamId, c.id, commitmentResult.patch, now) ?? base
    insertEvents(teamId, c.id, commitmentResult.events, now)
  }
  // Mails are composed on the state of the preview (before the writes), so channel and recipients stay what
  // the user saw – e.g. after "assign to first technician" the case would otherwise count as the supporter's
  const mailCtx: MailContext = { ...ctx, c: current }

  const results: StepResult[] = []
  let failed = false
  let verified = false
  const localPatch: Partial<SupportCase> = {}
  const localEvents: NewEvent[] = []
  const written: Array<{ key: string; target: WriteTarget; outboxId: string }> = []
  const outboxBase = { caseId: c.id, kind: 'command_step' as const, commandId: def.id, userId: user.userId, userName: user.name, executedAt: now }

  /** Post-check of the writes so far; false = not confirmed (the command stops) */
  const postCheck = async (): Promise<boolean> => {
    const pending = written.splice(0)
    if (pending.length === 0) return true
    const mark = (key: string, error: string) => Object.assign(results.find((r) => r.key === key)!, { ok: false, status: 'unclear', error })
    try {
      const r = await refreshCaseDetailed(teamId, getCase(teamId, c.id) ?? current, cfg, { adapter, causedBy: { commandId: def.id, ...actor } })
      current = r.case
      let allOk = true
      for (const w of pending) {
        if (verifyWrite(w.target, r.fresh)) continue
        allOk = false
        setOutboxStatus(teamId, w.outboxId, 'failed', 'verify_mismatch')
        mark(w.key, 'verify_mismatch')
      }
      if (allOk) verified = true
      return allOk
    } catch {
      for (const w of pending) {
        setOutboxStatus(teamId, w.outboxId, 'sent', 'verify_unavailable')
        mark(w.key, 'verify_unavailable')
      }
      return false
    }
  }

  for (const step of preview.steps) {
    if (step.optional && skip.includes(step.key)) { results.push({ key: step.key, ok: true, skipped: true }); continue }
    const effect = def.steps.find((s) => s.key === step.key)!.effect
    // Leaving the block of writes: check them before anybody is told or the board state changes
    if (step.mode !== 'api' && written.length > 0 && !(await postCheck())) { failed = true; break }

    if (step.mode === 'api') {
      const target = step.target!
      const payload = { kind: step.kind, mode: 'api', before: step.before ?? null, after: step.after ?? null, target }
      if (dryRun) {
        insertOutbox(teamId, { ...outboxBase, status: 'dry_run', stepKey: step.key, payload }, now)
        results.push({ key: step.key, ok: true, status: 'dry_run' })
        continue
      }
      try {
        await runWrite(adapter!, current.externalId, target)
        const row = insertOutbox(teamId, { ...outboxBase, status: 'sent', stepKey: step.key, payload }, now)
        written.push({ key: step.key, target, outboxId: row.id })
        results.push({ key: step.key, ok: true, status: 'sent' })
      } catch (err) {
        // A timeout leaves open whether the support system applied the change
        const code = err instanceof AdapterError ? err.code : 'error'
        insertOutbox(teamId, { ...outboxBase, status: 'failed', stepKey: step.key, payload, error: auditError(err) }, now)
        results.push({ key: step.key, ok: false, status: code === 'timeout' ? 'unclear' : 'failed', error: code })
        failed = true
        break
      }
      continue
    }

    if (effect.kind === 'mail') {
      const tpl = resolveTemplate(effect.templateKey, cfg.language, cfg.templates)!
      const channel = defaultChannel(mailCtx, tpl)
      const m = composeMail(mailCtx, { channel, templateKey: tpl.key, recipientIds: recipientIdsFor(mailCtx, tpl, channel), body: body.overrides.bodies?.[step.key] })
      if (channel === 'system') {
        current = recordSentMail(teamId, current, m, 'manual_confirmed', user, now, { laneAfter: null, commandId: def.id, stepKey: step.key }).case
        results.push({ key: step.key, ok: true, status: 'manual_confirmed' })
        continue
      }
      const d = await deliver(m, cfg)
      if (d.status === 'failed') {
        insertOutbox(teamId, { ...outboxBase, status: 'failed', stepKey: step.key, error: d.error, payload: { channel, templateKey: tpl.key, subject: m.subject } }, now)
        results.push({ key: step.key, ok: false, error: d.error })
        failed = true
        break
      }
      current = recordSentMail(teamId, current, m, d.status, user, now, { laneAfter: null, commandId: def.id, stepKey: step.key }).case
      results.push({ key: step.key, ok: true, status: d.status })
      continue
    }

    if (effect.kind === 'local') {
      if (effect.isAcute && !current.isAcute) {
        localPatch.isAcute = true
        localEvents.push({ kind: 'acute_set', ...actorEvent(user), data: { by: user.name } })
      }
      if (effect.returnedByBoard) localPatch.returnedByBoardAt = now
      if (effect.commitmentCommunicated) {
        const latest = getCase(teamId, c.id) ?? current
        if (latest.commitment && (!latest.commitment.communicatedAt || latest.commitment.dateMoved)) {
          const r = markCommitmentCommunicated(latest, actor, now)
          Object.assign(localPatch, r.patch)
          localEvents.push(...r.events)
        }
      }
      if (effect.lane) {
        const change = laneChange(current, effect.lane, `command:${def.id}`, now)
        Object.assign(localPatch, change.patch)
        localEvents.push(...change.events.map((e) => ({ ...e, ...actorEvent(user) })))
        if (effect.lane !== 'done') localPatch.closedAt = undefined
      }
      results.push({ key: step.key, ok: true })
      continue
    }

    // Support-system step done by hand and confirmed by the user
    insertOutbox(teamId, {
      ...outboxBase, status: 'manual_confirmed', stepKey: step.key,
      payload: { kind: step.kind, mode: 'manual', before: step.before ?? null, after: step.after ?? null },
    }, now)
    results.push({ key: step.key, ok: true, status: 'manual_confirmed' })
  }
  // Writes at the very end (or before a failure) are checked as well
  if (written.length > 0 && !(await postCheck())) failed = true

  if (!failed && Object.keys(localPatch).length > 0) current = updateCase(teamId, c.id, localPatch, now) ?? current
  insertEvents(teamId, c.id, [
    ...(failed ? [] : localEvents),
    { kind: 'command_executed', ...actorEvent(user), data: { commandId: def.id, mode, ok: !failed, ...(dryRun ? { dryRun: true } : {}) } },
  ], now)
  markRead(user.userId, c.id, now)
  if (localPatch.isAcute) kickNotifications(teamId)
  const updated = getCase(teamId, c.id) ?? current
  if (failed) return { ok: false, code: 'step_failed', results, case: updated, mode, dryRun }
  return { ok: true, results, case: updated, next: def.next, mode, dryRun, verified }
}

const actorEvent = (user: MailUser) => ({ actorType: 'user' as const, actorName: user.name, userId: user.userId })
