// DB part of the status reports: meeting status, handover and the "duty change" info mail.
// Grouping and marks are pure (report.ts); this file loads the cases and events.
import { getDutyInfo } from './dutyService'
import { composeMail, deliver, formatAddress, sendBlocker } from './mail'
import { loadMailContext, mailOptions, previewMail, type MailRequest, type MailUser } from './mailService'
import { computeMeetingWindow } from './meeting'
import { commitmentState, loadDecorated } from './overview'
import { buildHandoverReport, buildMeetingReport, isSameLocalDay } from './report'
import { insertOutbox, teamEventsSince } from './repo'
import { localDateISO } from './time'
import type { SupportCase, SupportTeamSettings } from './types'

/** Status for the support meeting: cases in the board, new/changed since the last scheduled meeting */
export function meetingStatus(teamId: string, cfg: SupportTeamSettings, userId: string, now = new Date()) {
  const window = computeMeetingWindow(now, cfg.meeting, cfg.meeting.graceHours)
  if (!window) return null
  const windowStart = window.windowStart.toISOString()
  const cases = loadDecorated(teamId, cfg, userId)
  const report = buildMeetingReport(cases, teamEventsSince(teamId, windowStart), windowStart)
  return {
    meetingAt: window.current.toISOString(),
    windowStart,
    next: window.next.toISOString(),
    today: isSameLocalDay(window.current, now),
    ...report,
  }
}

/** Handover from the previous to the current duty, built from the current state */
export function handover(teamId: string, cfg: SupportTeamSettings, user: { id: string; memberId?: string | null }, now = new Date()) {
  const duty = getDutyInfo(teamId, cfg, now)
  const today = localDateISO(now)
  const report = buildHandoverReport(loadDecorated(teamId, cfg, user.id, 0))
  return {
    duty,
    /** Only the member of the current duty can take over (and only once per assignment) */
    canAck: !!duty.current && !duty.handoverAcked && !!user.memberId && user.memberId === duty.current.memberId,
    isOnDuty: !!duty.current && !!user.memberId && user.memberId === duty.current.memberId,
    generatedAt: now.toISOString(),
    sections: report.sections,
    commitments: report.commitments.map((c) => ({ ...c, state: commitmentState({ commitment: { version: c.version, date: c.date, dateMoved: false }, lane: 'us' }, today) })),
    openCount: report.openCount,
  }
}

// ─── "Info to support" (template duty_change) ─────────────────────────────────
// Not bound to a case: the mail logic of the reply dialog runs with an empty case, so recipients,
// external check, placeholders and delivery are exactly the same. Only the internal channel.

const TEMPLATE = 'duty_change'

function emptyCase(now: string): SupportCase {
  return {
    id: '', system: '', externalId: '', displayId: '', subject: '', hasAttachments: false, conversationCount: 0,
    type: 'other', lane: 'new', laneChangedAt: now, isAcute: false, isPrivateHotfix: false, isViewerTopic: false,
    needsCustomerDocument: false, nextStep: '', supportMemberIds: [], skillIds: [], returnTarget: 'first_level',
    checklist: {}, source: 'manual', inTeamQueue: false, createdAt: now, updatedAt: now,
  }
}

const teamContext = (teamId: string, cfg: SupportTeamSettings, user: MailUser) =>
  loadMailContext(teamId, emptyCase(new Date().toISOString()), cfg, user, { fetchRequester: false })

/** Request of the dialog, pinned to the internal channel and the duty change template */
const pinned = (req: MailRequest): MailRequest => ({ ...req, channel: 'internal', templateKey: TEMPLATE, laneAfter: null, saveCommitment: undefined })

export async function handoverMailOptions(teamId: string, cfg: SupportTeamSettings, user: MailUser) {
  const o = mailOptions(await teamContext(teamId, cfg, user), TEMPLATE)
  return {
    ...o,
    channels: o.channels.filter((c) => c.channel === 'internal'),
    defaultChannel: 'internal' as const,
    recipients: o.recipients.filter((r) => r.kind === 'supportTeam' || r.kind === 'member'),
    templates: o.templates.filter((t) => t.key === TEMPLATE),
    template: o.template ? { ...o.template, laneAfter: null } : null,
    commitment: null,
  }
}

export async function handoverMailPreview(teamId: string, cfg: SupportTeamSettings, user: MailUser, req: MailRequest) {
  return previewMail(await teamContext(teamId, cfg, user), pinned(req), user)
}

export type HandoverMailOutcome =
  | { ok: true; outboxId: string; status: 'sent' | 'logged' }
  | { ok: false; blocker: NonNullable<ReturnType<typeof sendBlocker>>; preview: Awaited<ReturnType<typeof handoverMailPreview>> }
  | { ok: false; error: string; outboxId: string }

export async function sendHandoverMail(teamId: string, cfg: SupportTeamSettings, user: MailUser, req0: MailRequest): Promise<HandoverMailOutcome> {
  const req = pinned(req0)
  const now = new Date().toISOString()
  const ctx = await teamContext(teamId, cfg, user)
  const m = composeMail(ctx, req)
  const blocker = sendBlocker(ctx, m, { external: req.confirmExternal, placeholders: req.confirmPlaceholders })
  if (blocker) return { ok: false, blocker, preview: previewMail(ctx, req, user) }
  const d = await deliver(m, cfg)
  const payload = { channel: m.channel, templateKey: TEMPLATE, from: formatAddress(m.from), to: m.to.map(formatAddress), cc: m.cc.map(formatAddress), subject: m.subject }
  if (d.status === 'failed') {
    const out = insertOutbox(teamId, { kind: 'mail_internal', status: 'failed', error: d.error, payload, userId: user.userId, userName: user.name, executedAt: now }, now)
    return { ok: false, error: d.error ?? 'send_failed', outboxId: out.id }
  }
  const out = insertOutbox(teamId, { kind: 'mail_internal', status: d.status, payload: { ...payload, body: m.body }, userId: user.userId, userName: user.name, executedAt: now }, now)
  return { ok: true, outboxId: out.id, status: d.status }
}
