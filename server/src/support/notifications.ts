// "Look into the Team Board" notifications (02_FACHKONZEPT.md §14, 04_TECHNIK.md §12).
//
// How events become mails: a notification pass reads the team's events after a cursor (rowid in
// support_sync_state, source 'notifications'), decides per event who gets it and either appends it to
// the recipient's open bundle or queues an acute item. flushDue() sends what is due. The pass runs in the
// scheduler (every minute), after each sync and right after user actions that set "acute".
// Using a cursor instead of hooks in insertEvents keeps rules and repository free of mail logic, and an
// initial import never floods anyone (the very first pass only sets the cursor).
//
// Pure functions (recipients, due time, mail text) come first and are unit-tested with a fixed clock.
import { getTransporter, sendMail } from '../email'
import { getDutyInfo } from './dutyService'
import { appLinkBase, textToHtml } from './mail'
import { commitmentState, systemOf } from './overview'
import {
  appendToBundle, dueNotifications, eventsAfter, eventsByIds, findOpenBundle, getCase, getSyncState, insertEvents, insertNotification,
  listCases, listTeamMembers, loadTeamSettings, maskedSecrets, maxEventRowid, memberEmailForUser, recordSignal, setNotificationStatus,
  setSyncState, teamsWithSettings, type NotificationPriority,
} from './repo'
import { isConfigured, mailLogOnly } from './settings'
import { addDaysISO, localDateISO, parseTimeOfDay } from './time'
import type { DutyInfo, SupportCase, SupportEvent, SupportTeamSettings } from './types'

const lower = (s?: string) => (s ?? '').trim().toLowerCase()

// ─── Which events notify ──────────────────────────────────────────────────────

/** null = no mail. Imported history (data.initial) never notifies. */
export function notificationPriority(e: Pick<SupportEvent, 'kind' | 'data'>, cfg: SupportTeamSettings): 'normal' | 'acute' | null {
  if (e.data?.initial) return null
  switch (e.kind) {
    case 'acute_set':
      return cfg.notifications.acuteImmediate ? 'acute' : 'normal'
    case 'case_created': case 'inbound_mail': case 'reopened': case 'left_team_queue':
    case 'commitment_date_moved': case 'commitment_due': case 'private_hotfix_ready': case 'sync_failed':
      return 'normal'
    case 'lane_changed':
      return e.data?.to === 'ready_to_return' ? 'normal' : null
    case 'azure_state_changed':
      return cfg.azure.stateMap.waiting_release.some((s) => lower(s) === lower(String(e.data?.to ?? ''))) ? 'normal' : null
    default:
      return null
  }
}

// ─── Recipients ───────────────────────────────────────────────────────────────

export interface Recipient { email: string; name?: string }

export interface RecipientContext {
  duty: Pick<DutyInfo, 'current' | 'deputy' | 'deputyActive'>
  /** Members supporting the event's case (with e-mail) */
  supportMembers: Recipient[]
  /** E-mail of the member who caused the event (own actions never notify) */
  actorEmail?: string
}

export function recipientsForEvent(e: Pick<SupportEvent, 'kind'>, priority: 'normal' | 'acute', cfg: SupportTeamSettings, rc: RecipientContext): Recipient[] {
  const n = cfg.notifications
  if (!n.enabled) return []
  const out: Recipient[] = []
  const add = (r?: { email?: string; name?: string }) => { if (r?.email) out.push({ email: r.email, name: r.name }) }
  const { current, deputy, deputyActive } = rc.duty
  if (current?.email) {
    add(current)
    const deputyGets = n.deputyRule === 'always' || (n.deputyRule === 'acute_or_active' && (priority === 'acute' || deputyActive))
    if (deputyGets) add(deputy)
  } else if (deputy?.email) {
    add(deputy) // nobody on duty → deputy
  } else {
    for (const email of n.fallbackEmails) add({ email }) // nobody at all → fallback addresses
  }
  if (e.kind === 'sync_failed') for (const email of n.fallbackEmails) add({ email })
  if (n.notifySupportMembers) for (const m of rc.supportMembers) add(m)
  const actor = lower(rc.actorEmail)
  const seen = new Set<string>()
  return out.filter((r) => {
    const key = lower(r.email)
    if (!key || key === actor || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// ─── Quiet hours and working days ─────────────────────────────────────────────

const minutesOf = (d: Date) => d.getHours() * 60 + d.getMinutes()

function inQuietHours(d: Date, cfg: SupportTeamSettings): boolean {
  const from = parseTimeOfDay(cfg.notifications.quietHours.from)
  const to = parseTimeOfDay(cfg.notifications.quietHours.to)
  if (from === null || to === null || from === to) return false
  const m = minutesOf(d)
  return from > to ? m >= from || m < to : m >= from && m < to
}

const isWorkingDay = (d: Date, cfg: SupportTeamSettings) => cfg.notifications.workingDays.includes(d.getDay())

export function isQuietTime(d: Date, cfg: SupportTeamSettings): boolean {
  return !isWorkingDay(d, cfg) || inQuietHours(d, cfg)
}

/** First moment at or after `d` outside quiet hours on a working day (quiet periods end at midnight or at quietHours.to) */
export function nextAllowedTime(d: Date, cfg: SupportTeamSettings): Date {
  if (!isQuietTime(d, cfg)) return d
  const to = parseTimeOfDay(cfg.notifications.quietHours.to) ?? 0
  for (let k = 0; k <= 14; k++) {
    for (const minute of [0, to]) {
      const c = new Date(d.getFullYear(), d.getMonth(), d.getDate() + k, Math.floor(minute / 60), minute % 60, 0, 0)
      if (c.getTime() >= d.getTime() && !isQuietTime(c, cfg)) return c
    }
  }
  return d // misconfigured (no working days): send rather than never
}

/** When a new item is due: normal = start of a bundle window; acute = now (quiet hours only on non-working days, configurable) */
export function scheduleDue(now: Date, priority: 'normal' | 'acute', cfg: SupportTeamSettings): Date {
  if (priority === 'acute') {
    if (!cfg.notifications.acuteOnlyOnWorkingDays) return now
    return isWorkingDay(now, cfg) ? now : nextAllowedTime(now, cfg)
  }
  return nextAllowedTime(new Date(now.getTime() + cfg.notifications.bundleMinutes * 60_000), cfg)
}

// ─── Mail text ────────────────────────────────────────────────────────────────

const TEXTS = {
  de: {
    prefix: 'Support-Dienst',
    newCases: (n: number) => `${n} ${n === 1 ? 'neuer Fall' : 'neue Fälle'}`,
    replies: (n: number) => `${n} ${n === 1 ? 'Antwort' : 'Antworten'}`,
    acute: (n: number) => `${n} Akut`,
    other: (n: number) => `${n} ${n === 1 ? 'weiteres Ereignis' : 'weitere Ereignisse'}`,
    intro: 'Im Team Board gibt es Neuigkeiten für den Support-Dienst:',
    open: 'Öffnen',
    footer: 'Du erhältst diese E-Mail, weil du im Support-Dienst eingeteilt bist (oder ihn vertrittst).',
    team: 'Team',
    events: {
      case_created: 'Neuer Fall', inbound_mail: 'Neue Antwort', reopened: 'Wieder geöffnet', left_team_queue: 'Nicht mehr bei uns',
      commitment_date_moved: 'Zusage-Termin verschoben', commitment_due: 'Zusage morgen fällig', commitment_overdue: 'Zusage überfällig',
      private_hotfix_ready: 'Privater Hotfix bereit', sync_failed: 'Synchronisation seit über 30 Minuten gestört',
      ready_to_return: 'Rückgabe bereit', azure_resolved: 'Azure-Bug gelöst', acute_set: 'Akut gesetzt',
    } as Record<string, string>,
    summarySubject: (d: string) => `[Team Board] Support-Dienst: Zusammenfassung ${d}`,
    summaryIntro: 'Guten Morgen. Stand im Support-Cockpit:',
    summaryLines: { us: 'Bei uns', due: 'Zusagen fällig', ready: 'Rückgabe bereit', meeting: 'Support-Meeting heute um' },
  },
  en: {
    prefix: 'Support duty',
    newCases: (n: number) => `${n} new ${n === 1 ? 'case' : 'cases'}`,
    replies: (n: number) => `${n} ${n === 1 ? 'reply' : 'replies'}`,
    acute: (n: number) => `${n} acute`,
    other: (n: number) => `${n} other ${n === 1 ? 'event' : 'events'}`,
    intro: 'There is news for the support duty in Team Board:',
    open: 'Open',
    footer: 'You receive this e-mail because you are on support duty (or its deputy).',
    team: 'Team',
    events: {
      case_created: 'New case', inbound_mail: 'New reply', reopened: 'Reopened', left_team_queue: 'No longer with us',
      commitment_date_moved: 'Commitment date moved', commitment_due: 'Commitment due tomorrow', commitment_overdue: 'Commitment overdue',
      private_hotfix_ready: 'Private hotfix ready', sync_failed: 'Synchronisation failing for more than 30 minutes',
      ready_to_return: 'Ready to return', azure_resolved: 'Azure bug resolved', acute_set: 'Marked acute',
    } as Record<string, string>,
    summarySubject: (d: string) => `[Team Board] Support duty: summary ${d}`,
    summaryIntro: 'Good morning. Current state of the support cockpit:',
    summaryLines: { us: 'With us', due: 'Commitments due', ready: 'Ready to return', meeting: 'Support meeting today at' },
  },
}

function eventLabel(e: Pick<SupportEvent, 'kind' | 'data'>, tx: typeof TEXTS.de): string {
  if (e.kind === 'lane_changed') return tx.events.ready_to_return
  if (e.kind === 'azure_state_changed') return `${tx.events.azure_resolved} (${String(e.data?.id ?? '')})`
  if (e.kind === 'commitment_due') return e.data?.overdue ? tx.events.commitment_overdue : tx.events.commitment_due
  return tx.events[e.kind] ?? e.kind
}

const truncate = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** One mail for a bundle: grouped by case, number · subject (80) · events · link. Never mail contents. */
export function buildNotificationMail(
  events: Array<Pick<SupportEvent, 'kind' | 'data' | 'caseId'>>,
  cases: Map<string, Pick<SupportCase, 'id' | 'displayId' | 'subject'>>,
  cfg: SupportTeamSettings,
  appUrl: string,
): { subject: string; text: string; html: string } {
  const tx = TEXTS[cfg.language] ?? TEXTS.de
  const count = (pred: (e: (typeof events)[number]) => boolean) => events.filter(pred).length
  const created = count((e) => e.kind === 'case_created')
  const replies = count((e) => e.kind === 'inbound_mail')
  const acute = count((e) => e.kind === 'acute_set')
  const other = events.length - created - replies - acute
  const parts = [created && tx.newCases(created), replies && tx.replies(replies), acute && tx.acute(acute), other && tx.other(other)].filter(Boolean)
  const subject = `[Team Board] ${tx.prefix}: ${parts.join(', ')}`

  const groups = new Map<string, string[]>()
  for (const e of events) {
    const key = e.caseId ?? ''
    groups.set(key, [...(groups.get(key) ?? []), eventLabel(e, tx)])
  }
  const lines: string[] = [tx.intro, '']
  for (const [caseId, labels] of groups) {
    const c = caseId ? cases.get(caseId) : undefined
    const unique = [...new Set(labels)].join(', ')
    if (c) lines.push(`#${c.displayId} · ${truncate(c.subject, 80)} · ${unique}`, `${appUrl}/support/cases/${c.id}`, '')
    else lines.push(`${tx.team}: ${unique}`, `${appUrl}/support`, '')
  }
  lines.push('—', tx.footer)
  const text = lines.join('\n')
  return { subject, text, html: textToHtml(text) }
}

// ─── DB part ──────────────────────────────────────────────────────────────────

function supportMembersOf(teamId: string, c: SupportCase | undefined): Recipient[] {
  if (!c || c.supportMemberIds.length === 0) return []
  const ids = new Set(c.supportMemberIds)
  return listTeamMembers(teamId).filter((m) => ids.has(m.id) && m.isActive && m.email).map((m) => ({ email: m.email, name: m.name }))
}

/** Queues one event for its recipients (bundle or acute item) */
export function enqueueForEvent(teamId: string, cfg: SupportTeamSettings, e: SupportEvent, now: Date, duty?: DutyInfo): number {
  const priority = notificationPriority(e, cfg)
  if (!priority) return 0
  const c = e.caseId ? getCase(teamId, e.caseId) : undefined
  const recipients = recipientsForEvent(e, priority, cfg, {
    duty: duty ?? getDutyInfo(teamId, cfg, now),
    supportMembers: supportMembersOf(teamId, c),
    actorEmail: e.userId ? memberEmailForUser(e.userId) : undefined,
  })
  for (const r of recipients) {
    if (priority === 'normal') {
      const open = findOpenBundle(teamId, r.email)
      if (open) { appendToBundle(open.id, [...open.eventIds, e.id]); continue }
    }
    insertNotification({ teamId, recipientEmail: r.email, recipientName: r.name, priority, eventIds: [e.id], dueAt: scheduleDue(now, priority, cfg).toISOString(), createdAt: now.toISOString() })
  }
  return recipients.length
}

/** Reads new events after the cursor. The first pass of a team only sets the cursor (no backlog). */
export function processNewEvents(teamId: string, cfg: SupportTeamSettings, now: Date): number {
  const st = getSyncState(teamId, 'notifications')
  if (!st?.cursor) {
    setSyncState(teamId, 'notifications', { cursor: String(maxEventRowid(teamId)), lastRunAt: now.toISOString() })
    return 0
  }
  const events = eventsAfter(teamId, Number(st.cursor))
  if (events.length === 0) return 0
  const duty = getDutyInfo(teamId, cfg, now)
  let n = 0
  for (const e of events) n += enqueueForEvent(teamId, cfg, e, now, duty)
  setSyncState(teamId, 'notifications', { cursor: String(events[events.length - 1].rowid), lastRunAt: now.toISOString() })
  return n
}

/** Sends due bundles. Without mail transport the items are marked skipped (settings show a hint). */
export async function flushDue(teamId: string, cfg: SupportTeamSettings, now: Date): Promise<number> {
  const due = dueNotifications(teamId, now.toISOString())
  let sent = 0
  for (const item of due) {
    const at = now.toISOString()
    if (item.priority === 'summary') continue // summaries are sent directly
    const events = eventsByIds(item.eventIds)
    if (events.length === 0 || !cfg.notifications.enabled) { setNotificationStatus(item.id, 'skipped', at); continue }
    const logOnly = mailLogOnly(cfg)
    if (!getTransporter({ logOnly })) { setNotificationStatus(item.id, 'skipped', at, 'mail_not_configured'); continue }
    const cases = new Map<string, SupportCase>()
    for (const e of events) if (e.caseId && !cases.has(e.caseId)) { const c = getCase(teamId, e.caseId); if (c) cases.set(c.id, c) }
    const mail = buildNotificationMail(events, cases, cfg, appLinkBase())
    try {
      const r = await sendMail({ from: senderOf(cfg), to: [item.recipientEmail], subject: mail.subject, text: mail.text, html: mail.html, logOnly })
      setNotificationStatus(item.id, r.status === 'logged' ? 'logged' : 'sent', at)
      sent++
    } catch (err) {
      setNotificationStatus(item.id, 'failed', at, 'smtp_error')
      console.error('[support] notification failed:', (err as Error).name)
    }
  }
  return sent
}

function senderOf(cfg: SupportTeamSettings): string | undefined {
  if (!cfg.mail.fromAddress) return undefined
  return cfg.mail.fromName ? `${cfg.mail.fromName} <${cfg.mail.fromAddress}>` : cfg.mail.fromAddress
}

/** Daily: commitment due tomorrow or overdue → event commitment_due (once per case, date and kind) */
export function createCommitmentDueEvents(teamId: string, now: Date): number {
  const today = localDateISO(now)
  const tomorrow = addDaysISO(today, 1)
  let n = 0
  for (const c of listCases(teamId, systemOf(loadTeamSettings(teamId).config), { doneDays: 0 })) {
    const date = c.commitment?.date
    if (!date || c.lane === 'done') continue
    const overdue = commitmentState(c, today) === 'overdue'
    if (date !== tomorrow && !overdue) continue
    if (!recordSignal(teamId, 'commitment_due', `${c.id}:${date}:${overdue ? 'overdue' : 'due'}`, c.id, now.toISOString())) continue
    insertEvents(teamId, c.id, [{ kind: 'commitment_due', actorType: 'system', data: { version: c.commitment!.version, date, overdue } }], now.toISOString())
    n++
  }
  return n
}


/** Mo–Fr at the configured time: with us, commitments due, ready to return, meeting today (once per day) */
export async function sendMorningSummary(teamId: string, cfg: SupportTeamSettings, now: Date): Promise<boolean> {
  const ms = cfg.notifications.morningSummary
  const at = parseTimeOfDay(ms.time)
  const today = localDateISO(now)
  if (!cfg.notifications.enabled || !ms.enabled || at === null || !isWorkingDay(now, cfg) || minutesOf(now) < at) return false
  if (getSyncState(teamId, 'morning')?.cursor === today) return false
  setSyncState(teamId, 'morning', { cursor: today, lastRunAt: now.toISOString() })

  const cases = listCases(teamId, systemOf(loadTeamSettings(teamId).config), { doneDays: 0 })
  const us = cases.filter((c) => c.lane === 'us').length
  const due = cases.filter((c) => ['due', 'overdue'].includes(commitmentState(c, today))).length
  const ready = cases.filter((c) => c.lane === 'ready_to_return').length
  const meetingToday = cfg.meeting.weekdays.includes(now.getDay())
  if (us + due + ready === 0 && !meetingToday) return false

  const recipients = recipientsForEvent({ kind: 'case_created' }, 'normal', cfg, { duty: getDutyInfo(teamId, cfg, now), supportMembers: [] })
  const logOnly = mailLogOnly(cfg)
  if (recipients.length === 0 || !getTransporter({ logOnly })) return false
  const tx = TEXTS[cfg.language] ?? TEXTS.de
  const lines = [tx.summaryIntro, '', `${tx.summaryLines.us}: ${us}`, `${tx.summaryLines.due}: ${due}`, `${tx.summaryLines.ready}: ${ready}`]
  if (meetingToday) lines.push(`${tx.summaryLines.meeting} ${cfg.meeting.time}`)
  lines.push('', `${appLinkBase()}/support`)
  const text = lines.join('\n')
  const subject = tx.summarySubject(`${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.`)
  for (const r of recipients) {
    const item = insertNotification({ teamId, recipientEmail: r.email, recipientName: r.name, priority: 'summary', eventIds: [], dueAt: now.toISOString(), createdAt: now.toISOString() })
    try {
      const sent = await sendMail({ from: senderOf(cfg), to: [r.email], subject, text, html: textToHtml(text), logOnly })
      setNotificationStatus(item.id, sent.status === 'logged' ? 'logged' : 'sent', now.toISOString())
    } catch {
      setNotificationStatus(item.id, 'failed', now.toISOString(), 'smtp_error')
    }
  }
  return true
}

// ─── Ticks ────────────────────────────────────────────────────────────────────

/** One notification pass of a team: new events, daily commitment check, morning summary, due bundles */
export async function notificationTick(teamId: string, now = new Date()): Promise<void> {
  const rec = loadTeamSettings(teamId)
  const secrets = maskedSecrets(teamId)
  if (!isConfigured(rec.stored, rec.config, secrets.sdpToken.set && !secrets.sdpToken.unreadable)) return
  const cfg = rec.config
  const today = localDateISO(now)
  if (getSyncState(teamId, 'daily')?.cursor !== today) {
    setSyncState(teamId, 'daily', { cursor: today, lastRunAt: now.toISOString() })
    createCommitmentDueEvents(teamId, now)
  }
  processNewEvents(teamId, cfg, now)
  await sendMorningSummary(teamId, cfg, now)
  await flushDue(teamId, cfg, now)
}

export async function notificationTickAll(now = new Date()): Promise<void> {
  for (const teamId of teamsWithSettings()) {
    try { await notificationTick(teamId, now) } catch (err) { console.error('[support] notification tick failed:', (err as Error).name) }
  }
}

/** Right after a user action with an acute event: do not wait for the next scheduler minute */
export function kickNotifications(teamId: string): void {
  void notificationTick(teamId).catch(() => undefined)
}


export type { NotificationPriority }
