// DB part of the commands: preview with a fresh ticket, guided execution with outbox, events and
// local effects. Definitions and the step preview are pure (commands.ts).
//
// Guided execution (Phase 2): the user did the support-system steps by hand and confirmed each one.
// The board then sends its own mails (outlook/internal), records the confirmed system mails and applies
// the local effects. A failing board mail stops the command before any local effect.
import { createAdapter } from './adapters/registry'
import {
  buildCommandPreview, missingConfirmations, recipientIdsFor, type CommandDefinition, type CommandOverrides, type CommandPreview,
} from './commands'
import { composeMail, deliver, defaultChannel, type MailContext } from './mail'
import { loadMailContext, recordSentMail, withCommitment, type MailUser } from './mailService'
import { kickNotifications } from './notifications'
import { getCase, insertEvents, insertOutbox, markRead, readSecret, updateCase } from './repo'
import { laneChange, markCommitmentCommunicated, type NewEvent } from './rules'
import { refreshCase } from './sync'
import { resolveTemplate } from './templates'
import type { SupportCase, SupportTeamSettings } from './types'

export interface CommandEnv { writeEnabled: boolean; canWrite: boolean }

function ticketUrl(teamId: string, cfg: SupportTeamSettings, c: SupportCase): string | undefined {
  try { return createAdapter(teamId, cfg, { sdpToken: readSecret(teamId, 'sdpToken') }).requestUrl(c.externalId) } catch { return undefined }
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

async function context(teamId: string, c: SupportCase, cfg: SupportTeamSettings, user: MailUser, overrides: CommandOverrides) {
  const ctx0 = await loadMailContext(teamId, c, cfg, user, { fetchRequester: false })
  return withCommitment(ctx0, overrides.commitment, user, new Date().toISOString())
}

/** Preview: fetches the ticket fresh (so "before" is current); without connection the stored state is shown */
export async function previewCommand(teamId: string, c: SupportCase, cfg: SupportTeamSettings, user: MailUser, def: CommandDefinition, overrides: CommandOverrides, env: CommandEnv): Promise<CommandPreview & { stale: boolean }> {
  let current = c
  let stale = false
  try { current = await refreshCase(teamId, c, cfg) } catch { stale = true }
  const { ctx } = await context(teamId, current, cfg, user, overrides)
  return { ...buildCommandPreview(def, ctx, { ticketUrl: ticketUrl(teamId, cfg, current), ...env }, overrides), stale }
}

export interface StepResult { key: string; ok: boolean; skipped?: boolean; status?: string; error?: string }

export type ExecuteOutcome =
  | { ok: true; results: StepResult[]; case: SupportCase; next?: string }
  | { ok: false; code: 'preconditions' | 'steps_unconfirmed' | 'mail_blocked' | 'confirm_placeholders' | 'external_in_command'; detail: string[] }
  | { ok: false; code: 'step_failed'; results: StepResult[]; case: SupportCase }

export async function executeCommand(
  teamId: string, c: SupportCase, cfg: SupportTeamSettings, user: MailUser, def: CommandDefinition,
  body: { confirmedSteps: string[]; overrides: CommandOverrides; confirmPlaceholders?: boolean }, env: CommandEnv,
): Promise<ExecuteOutcome> {
  const now = new Date().toISOString()
  const actor = { actorName: user.name, userId: user.userId }
  const { ctx, result: commitmentResult } = await context(teamId, c, cfg, user, body.overrides)
  const preview = buildCommandPreview(def, ctx, { ticketUrl: ticketUrl(teamId, cfg, c), ...env }, body.overrides)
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
  let current = c
  if (commitmentResult?.patch) {
    current = updateCase(teamId, c.id, commitmentResult.patch, now) ?? c
    insertEvents(teamId, c.id, commitmentResult.events, now)
  }
  const mailCtx: MailContext = { ...ctx, c: current }

  const results: StepResult[] = []
  let failed = false
  const localPatch: Partial<SupportCase> = {}
  const localEvents: NewEvent[] = []

  for (const step of preview.steps) {
    if (step.optional && skip.includes(step.key)) { results.push({ key: step.key, ok: true, skipped: true }); continue }
    const effect = def.steps.find((s) => s.key === step.key)!.effect

    if (effect.kind === 'mail') {
      const tpl = resolveTemplate(effect.templateKey, cfg.language, cfg.templates)!
      const channel = defaultChannel(mailCtx, tpl)
      const m = composeMail(mailCtx, { channel, templateKey: tpl.key, recipientIds: recipientIdsFor(mailCtx, tpl, channel), body: body.overrides.bodies?.[step.key] })
      if (channel === 'system') {
        current = recordSentMail(teamId, current, m, 'manual_confirmed', user, now, { laneAfter: null, commandId: def.id, stepKey: step.key }).case
        results.push({ key: step.key, ok: true, status: 'manual_confirmed' })
        continue
      }
      const d = await deliver(m)
      if (d.status === 'failed') {
        insertOutbox(teamId, { caseId: c.id, kind: 'command_step', status: 'failed', commandId: def.id, stepKey: step.key, error: d.error, payload: { channel, templateKey: tpl.key, subject: m.subject }, userId: user.userId, userName: user.name, executedAt: now }, now)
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
        const fresh = getCase(teamId, c.id) ?? current
        if (fresh.commitment && (!fresh.commitment.communicatedAt || fresh.commitment.dateMoved)) {
          const r = markCommitmentCommunicated(fresh, actor, now)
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
      caseId: c.id, kind: 'command_step', status: 'manual_confirmed', commandId: def.id, stepKey: step.key,
      payload: { kind: step.kind, before: step.before ?? null, after: step.after ?? null }, userId: user.userId, userName: user.name, executedAt: now,
    }, now)
    results.push({ key: step.key, ok: true, status: 'manual_confirmed' })
  }

  if (!failed && Object.keys(localPatch).length > 0) current = updateCase(teamId, c.id, localPatch, now) ?? current
  insertEvents(teamId, c.id, [...(failed ? [] : localEvents), { kind: 'command_executed', ...actorEvent(user), data: { commandId: def.id, mode: 'manual', ok: !failed } }], now)
  markRead(user.userId, c.id, now)
  if (localPatch.isAcute) kickNotifications(teamId)
  const updated = getCase(teamId, c.id) ?? current
  if (failed) return { ok: false, code: 'step_failed', results, case: updated }
  return { ok: true, results, case: updated, next: def.next }
}

const actorEvent = (user: MailUser) => ({ actorType: 'user' as const, actorName: user.name, userId: user.userId })
