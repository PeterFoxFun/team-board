// Time and text formatting of the support cockpit: relative ages ("vor 12 Min.", "seit 3 T"),
// absolute tooltips and the plain-language texts of timeline events.
import type { TFunction } from 'i18next'
import { addDays, format, parseISO } from 'date-fns'
import { de, enUS } from 'date-fns/locale'
import i18n from '@/i18n'
import type { SupportCase, SupportEvent, SupportLane } from '@/types'
import { localTodayISO, toISODate } from '@/utils/sprint'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR

export const dateLocale = () => (i18n.language?.startsWith('en') ? enUS : de)

/** Short age without prefix: "12 Min.", "3 Std.", "4 T" */
export function ageShort(t: TFunction, iso: string | undefined, now = Date.now()): string {
  if (!iso) return ''
  const ms = Math.max(0, now - new Date(iso).getTime())
  if (ms < MIN) return t('support.time.justNow')
  if (ms < HOUR) return t('support.time.minutes', { count: Math.floor(ms / MIN) })
  if (ms < DAY) return t('support.time.hours', { count: Math.floor(ms / HOUR) })
  return t('support.time.days', { count: Math.floor(ms / DAY) })
}

/** "vor 12 Min." – for events */
export function ago(t: TFunction, iso: string | undefined, now = Date.now()): string {
  if (!iso) return ''
  if (now - new Date(iso).getTime() < MIN) return t('support.time.justNow')
  return t('support.time.ago', { age: ageShort(t, iso, now) })
}

/** "seit 3 T" – for states ("ball since") */
export function since(t: TFunction, iso: string | undefined, now = Date.now()): string {
  if (!iso) return ''
  return t('support.time.since', { age: ageShort(t, iso, now) })
}

/** Absolute timestamp for title tooltips: dd.MM.yyyy HH:mm */
export function absolute(iso: string | undefined): string {
  if (!iso) return ''
  try {
    return format(parseISO(iso), 'dd.MM.yyyy HH:mm')
  } catch {
    return iso
  }
}

/** "Fr, 04.12." */
export function weekdayDate(iso: string | undefined): string {
  if (!iso) return ''
  try {
    return format(parseISO(iso), 'EEEEEE, dd.MM.', { locale: dateLocale() })
  } catch {
    return iso
  }
}

/** "Di, 01.12. · 10:00" */
export function weekdayDateTime(iso: string | undefined): string {
  if (!iso) return ''
  try {
    return format(parseISO(iso), 'EEEEEE, dd.MM. · HH:mm', { locale: dateLocale() })
  } catch {
    return iso
  }
}

/** "15.12." */
export function dayMonth(iso: string | undefined): string {
  if (!iso) return ''
  try {
    return format(parseISO(iso), 'dd.MM.')
  } catch {
    return iso
  }
}

/** "10:00" */
export function timeOfDay(iso: string | undefined): string {
  if (!iso) return ''
  try {
    return format(parseISO(iso), 'HH:mm')
  } catch {
    return iso
  }
}

export type CommitmentChipState ='none' | 'planned' | 'due' | 'overdue' | 'moved'

/** Same rule as the server (overview.ts commitmentState): due within 7 days, overdue while not returned */
export function commitmentChipState(c: Pick<SupportCase, 'commitment' | 'lane'>, today = localTodayISO()): CommitmentChipState {
  const cm = c.commitment
  if (!cm) return 'none'
  if (cm.dateMoved) return 'moved'
  if (!cm.date || c.lane === 'done') return 'planned'
  if (cm.date < today) return 'overdue'
  if (cm.date <= toISODate(addDays(parseISO(today), 7))) return 'due'
  return 'planned'
}

const laneLabel = (t: TFunction, lane: unknown) =>
  typeof lane === 'string' ? t(`support.lane.${lane as SupportLane}`) : '–'

const str = (v: unknown): string => (v === null || v === undefined || v === '' ? '–' : String(v))

/** Plain-language text of an event ("Neue Antwort von Nina Weber (Support)") */
export function eventText(t: TFunction, e: Pick<SupportEvent, 'kind' | 'data' | 'actorName'>, caseType?: string): string {
  const d = e.data ?? {}
  switch (e.kind) {
    case 'inbound_mail':
      return t('support.events.inbound_mail', {
        from: str(d.from),
        role: t(`support.role.${typeof d.fromRole === 'string' ? d.fromRole : 'unknown'}`),
      })
    case 'case_created':
      return t(`support.events.case_created.${d.source === 'manual' ? 'manual' : d.source === 'queue' ? 'queue' : 'inquiry'}`)
    case 'reopened':
      return t('support.events.reopened', { from: laneLabel(t, d.fromLane) })
    case 'lane_changed':
      return t('support.events.lane_changed', { from: laneLabel(t, d.from), to: laneLabel(t, d.to) })
    case 'external_status_changed':
      return t('support.events.external_status_changed', { from: str(d.from), to: str(d.to) })
    case 'external_assignee_changed':
      return t('support.events.external_assignee_changed', { to: str(d.toTech ?? d.toGroup) })
    case 'left_team_queue':
      return t('support.events.left_team_queue', { now: str(d.now) })
    case 'azure_linked':
      return t(d.auto ? 'support.events.azure_linked_auto' : 'support.events.azure_linked', { id: str(d.id), title: str(d.title) })
    case 'azure_state_changed':
      return t('support.events.azure_state_changed', { id: str(d.id), from: str(d.from), to: str(d.to) })
    case 'acute_set':
      return d.priority
        ? t('support.events.acute_set_priority', { priority: str(d.priority) })
        : t('support.events.acute_set')
    case 'note_added':
      return t('support.events.note_added', { name: str(e.actorName) })
    case 'checklist_step': {
      const step = typeof d.step === 'string' ? d.step : ''
      const label = caseType ? t(`support.playbook.${caseType}.steps.${step}`, { defaultValue: step }) : step
      return t(d.done ? 'support.events.checklist_done' : 'support.events.checklist_undone', { step: label })
    }
    case 'mail_sent': {
      // "Sent as team-x@… to support@… (like Outlook) · Answer to inquiry"
      const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').join(', ') : '')
      const to = [list(d.to), list(d.notified)].filter(Boolean).join(' · ')
      const tpl = typeof d.templateKey === 'string' && d.templateKey ? ` · ${t(`support.templates.${d.templateKey}`)}` : ''
      const status = d.status === 'manual_confirmed' ? ` · ${t('support.events.mail_status.manual_confirmed')}` : d.status === 'logged' ? ` · ${t('support.events.mail_status.logged')}` : ''
      return `${t('support.events.mail_sent_detail', { from: str(d.from), to, channel: t(`support.reply.channel.${str(d.channel) || 'outlook'}`) })}${tpl}${status}`
    }
    case 'command_executed':
      return t(d.ok === false ? 'support.events.command_failed' : d.mode === 'api' && !d.dryRun ? 'support.events.command_done_api' : 'support.events.command_done', { name: t(`support.command.name.${str(d.commandId)}`) })
    case 'commitment_set':
      return d.version ? t('support.events.commitment_set_detail', { version: str(d.version), date: d.date ? dayMonth(String(d.date)) : '–' }) : t('support.events.commitment_cleared')
    case 'commitment_communicated':
      return t('support.events.commitment_communicated_detail', { version: str(d.version) })
    case 'commitment_date_moved':
      return t('support.events.commitment_date_moved_detail', { version: str(d.version), from: d.oldDate ? dayMonth(String(d.oldDate)) : '–', to: d.date ? dayMonth(String(d.date)) : '–' })
    case 'commitment_due':
      return t(d.overdue ? 'support.events.commitment_overdue' : 'support.events.commitment_due', { version: str(d.version) })
    default:
      return t(`support.events.${e.kind}`, { defaultValue: e.kind })
  }
}

/** Feed filter groups (overview "Neu für dich") */
export type FeedFilter = 'all' | 'mails' | 'status' | 'actions'

export function feedGroup(kind: SupportEvent['kind']): Exclude<FeedFilter, 'all'> {
  if (kind === 'inbound_mail' || kind === 'mail_sent') return 'mails'
  if (kind === 'note_added' || kind === 'checklist_step' || kind === 'command_executed' || kind === 'meeting_note') return 'actions'
  return 'status'
}
