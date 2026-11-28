// DB part of the case mails: loads the context, previews and sends (outbox, events, R4, commitment).
// Composition and all checks are pure functions in mail.ts; this file only loads and persists.
import { createAdapter } from './adapters/registry'
import { getDutyInfo } from './dutyService'
import {
  appLinkBase, channelOptions, composeMail, defaultChannel, deliver, formatAddress, ownershipOf, recipientOptions, sendBlocker,
  type ComposeInput, type ComposedMail, type MailChannel, type MailContext, type SendBlocker,
} from './mail'
import {
  getCase, insertEvents, insertOutbox, listCaseEvents, listLinks, listTeamMembers, markRead, memberEmailForUser, readSecret,
  teamName, updateCase,
} from './repo'
import { applyCommitmentInput, applyMailSent, type CommitmentInput, type NewEvent, type RuleResult } from './rules'
import { defaultTemplates, resolveTemplate } from './templates'
import { LANE_ORDER, type Lane, type SupportCase, type SupportTeamSettings } from './types'

export interface MailUser { userId: string; name: string }

/** Loads everything the templates and recipient rules need. The requester comes live from the support system. */
export async function loadMailContext(teamId: string, c: SupportCase, cfg: SupportTeamSettings, user: MailUser, opts: { fetchRequester?: boolean } = {}): Promise<MailContext> {
  let ticketUrl: string | undefined
  let requester: MailContext['requester']
  try {
    const adapter = createAdapter(teamId, cfg, { sdpToken: readSecret(teamId, 'sdpToken') })
    ticketUrl = adapter.requestUrl(c.externalId)
    if (opts.fetchRequester !== false) requester = (await adapter.getRequest(c.externalId)).requester
  } catch { /* requester stays unknown: the chip is not offered */ }
  const moved = listCaseEvents(teamId, c.id).find((e) => e.kind === 'commitment_date_moved')
  return {
    c,
    cfg,
    me: { name: user.name, email: memberEmailForUser(user.userId) },
    teamName: teamName(teamId),
    members: listTeamMembers(teamId),
    links: listLinks(c.id),
    duty: getDutyInfo(teamId, cfg),
    requester,
    oldCommitment: moved ? { version: moved.data.oldVersion as string | undefined, date: moved.data.oldDate as string | undefined } : undefined,
    urls: { case: `${appLinkBase()}/support/cases/${c.id}`, ticket: ticketUrl, publicDashboard: `${appLinkBase()}/public-dashboard` },
  }
}

/** What the reply dialog needs to start: channels, recipients, template defaults */
export function mailOptions(ctx: MailContext, templateKey?: string) {
  const tpl = templateKey ? resolveTemplate(templateKey, ctx.cfg.language, ctx.cfg.templates) : undefined
  const channel = defaultChannel(ctx, tpl)
  const composed = tpl ? composeMail(ctx, { channel, templateKey: tpl.key, recipientIds: [] }) : undefined
  return {
    channels: channelOptions(ctx),
    defaultChannel: channel,
    recipients: recipientOptions(ctx, tpl, channel),
    templates: defaultTemplates(ctx.cfg.language).map((t) => ({ key: t.key, channel: t.channel, laneAfter: t.laneAfter, communicatesCommitment: !!t.communicatesCommitment })),
    template: tpl ? { key: tpl.key, laneAfter: tpl.laneAfter, communicatesCommitment: !!tpl.communicatesCommitment, body: composed!.body, subject: tpl.subject ? composed!.subject : undefined } : null,
    from: composed?.from ?? composeMail(ctx, { channel, recipientIds: [] }).from,
    sdpMailbox: ctx.cfg.mail.sdpMailbox,
    commitment: ctx.c.commitment ?? null,
    ownership: ownershipOf(ctx.c, ctx.cfg),
  }
}

// ─── Request body → compose input (validated) ────────────────────────────────

export interface MailRequest extends ComposeInput {
  laneAfter: Lane | null | undefined
  saveCommitment?: CommitmentInput
  confirmExternal?: boolean
  confirmPlaceholders?: boolean
}

const strArray = (v: unknown, max = 30) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, max).map((x) => x.slice(0, 254)) : [])

export function parseMailRequest(body: Record<string, unknown>): MailRequest | { error: string } {
  const channel = body.channel as MailChannel
  if (!['outlook', 'system', 'internal'].includes(channel)) return { error: 'invalid_channel' }
  const laneAfter = body.laneAfter === null ? null : body.laneAfter === undefined ? undefined : (body.laneAfter as Lane)
  if (laneAfter && !LANE_ORDER.includes(laneAfter)) return { error: 'invalid_lane' }
  let saveCommitment: CommitmentInput | undefined
  const sc = body.saveCommitment as Record<string, unknown> | undefined
  if (sc && typeof sc === 'object') {
    if (typeof sc.version !== 'string' || !sc.version.trim() || sc.version.length > 60) return { error: 'invalid_commitment' }
    if (sc.date !== undefined && sc.date !== null && (typeof sc.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(sc.date))) return { error: 'invalid_commitment' }
    saveCommitment = { version: sc.version, date: (sc.date as string | null) ?? undefined }
  }
  return {
    channel,
    templateKey: typeof body.templateKey === 'string' && /^[a-z_]{2,40}$/.test(body.templateKey) ? body.templateKey : undefined,
    recipientIds: strArray(body.recipients),
    extraAddresses: strArray(body.extraAddresses, 10),
    subject: typeof body.subject === 'string' ? body.subject.slice(0, 500) : undefined,
    body: typeof body.body === 'string' ? body.body.slice(0, 20_000) : undefined,
    laneAfter,
    saveCommitment,
    confirmExternal: body.confirmExternal === true,
    confirmPlaceholders: body.confirmPlaceholders === true,
  }
}

/** The commitment typed in the dialog is used for the preview already (not stored yet) */
export function withCommitment(ctx: MailContext, sc: CommitmentInput | undefined, user: MailUser, now: string): { ctx: MailContext; result?: RuleResult } {
  if (!sc) return { ctx }
  const result = applyCommitmentInput(ctx.c, sc, { actorName: user.name, userId: user.userId }, now)
  return { ctx: result.patch ? { ...ctx, c: { ...ctx.c, ...result.patch } } : ctx, result }
}

export function previewMail(ctx0: MailContext, req: MailRequest, user: MailUser) {
  const { ctx } = withCommitment(ctx0, req.saveCommitment, user, new Date().toISOString())
  const m = composeMail(ctx, req)
  return {
    from: formatAddress(m.from),
    replyTo: m.replyTo ?? null,
    to: m.to,
    cc: m.cc,
    notifiedBySystem: m.notifiedBySystem,
    subject: m.subject,
    body: m.body,
    html: m.html,
    channel: m.channel,
    missingPlaceholders: m.missingPlaceholders,
    externalRecipients: m.externalRecipients,
    invalidAddresses: m.invalidAddresses,
    warnings: m.warnings,
    blocker: sendBlocker(ctx, m, { external: req.confirmExternal, placeholders: req.confirmPlaceholders }),
  }
}

export type SendOutcome =
  | { ok: true; outboxId: string; status: 'sent' | 'logged' | 'manual_confirmed'; case: SupportCase }
  | { ok: false; blocker: SendBlocker; preview: ReturnType<typeof previewMail> }
  | { ok: false; error: string; outboxId: string }

const OUTBOX_KIND = { outlook: 'mail_outlook', system: 'mail_system', internal: 'mail_internal' } as const

/** Persists a mail that went out (or was confirmed as sent in the support system): outbox, events, R4 */
export function recordSentMail(
  teamId: string, c: SupportCase, m: ComposedMail, status: 'sent' | 'logged' | 'manual_confirmed', user: MailUser, now: string,
  opts: { laneAfter: Lane | null; commitmentResult?: RuleResult; commandId?: string; stepKey?: string; extraPatch?: Partial<SupportCase> },
): { outboxId: string; case: SupportCase } {
  const out = insertOutbox(teamId, {
    caseId: c.id, kind: opts.commandId ? 'command_step' : OUTBOX_KIND[m.channel], status, commandId: opts.commandId, stepKey: opts.stepKey,
    payload: { channel: m.channel, templateKey: m.templateKey ?? null, from: formatAddress(m.from), to: m.to.map(formatAddress), cc: m.cc.map(formatAddress), subject: m.subject, body: m.body },
    userId: user.userId, userName: user.name, executedAt: now,
  }, now)
  const base = opts.commitmentResult?.patch ? { ...c, ...opts.commitmentResult.patch } : c
  const r4 = applyMailSent(base, {
    channel: m.channel,
    templateKey: m.templateKey,
    laneAfter: opts.laneAfter,
    communicatesCommitment: !!m.template?.communicatesCommitment && !!base.commitment,
    display: {
      from: formatAddress(m.from),
      to: m.to.map((a) => a.name || a.email),
      notified: m.notifiedBySystem.map((a) => a.name || a.email),
      cc: m.cc.map((a) => a.name || a.email),
      status,
      outboxId: out.id,
      ...(opts.commandId ? { commandId: opts.commandId } : {}),
    },
  }, { actorName: user.name, userId: user.userId }, now)
  const patch = { ...(opts.commitmentResult?.patch ?? {}), ...(r4.patch ?? {}), ...(opts.extraPatch ?? {}) }
  if (patch.lane && patch.lane !== 'done') patch.closedAt = undefined
  const updated = Object.keys(patch).length > 0 ? updateCase(teamId, c.id, patch, now) ?? c : c
  const events: NewEvent[] = [...(opts.commitmentResult?.events ?? []), ...r4.events]
  if (events.length > 0) insertEvents(teamId, c.id, events, now)
  markRead(user.userId, c.id, now)
  return { outboxId: out.id, case: getCase(teamId, updated.id) ?? updated }
}

export async function sendCaseMail(teamId: string, c: SupportCase, cfg: SupportTeamSettings, user: MailUser, req: MailRequest): Promise<SendOutcome> {
  const now = new Date().toISOString()
  const ctx0 = await loadMailContext(teamId, c, cfg, user)
  const { ctx, result: commitmentResult } = withCommitment(ctx0, req.saveCommitment, user, now)
  const m = composeMail(ctx, req)
  const blocker = sendBlocker(ctx, m, { external: req.confirmExternal, placeholders: req.confirmPlaceholders })
  if (blocker) return { ok: false, blocker, preview: previewMail(ctx0, req, user) }

  // Default lane after sending comes from the template; null = unchanged
  const laneAfter = req.laneAfter !== undefined ? req.laneAfter : m.template?.laneAfter ?? null

  if (m.channel === 'system') {
    // Guided: the user sent it in the support system and confirms here
    const r = recordSentMail(teamId, c, m, 'manual_confirmed', user, now, { laneAfter, commitmentResult })
    return { ok: true, status: 'manual_confirmed', ...r }
  }
  const d = await deliver(m, cfg)
  if (d.status === 'failed') {
    const out = insertOutbox(teamId, {
      caseId: c.id, kind: OUTBOX_KIND[m.channel], status: 'failed', error: d.error,
      payload: { channel: m.channel, templateKey: m.templateKey ?? null, from: formatAddress(m.from), to: m.to.map(formatAddress), cc: m.cc.map(formatAddress), subject: m.subject },
      userId: user.userId, userName: user.name, executedAt: now,
    }, now)
    return { ok: false, error: d.error ?? 'send_failed', outboxId: out.id }
  }
  const r = recordSentMail(teamId, c, m, d.status, user, now, { laneAfter, commitmentResult })
  return { ok: true, status: d.status, ...r }
}
