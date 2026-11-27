// Markdown of the status reports (UX spec §12/§13): "status for the meeting" and the handover export.
// One formatter for both, so the meeting list and the handover read the same. The server only
// returns the structure (report.ts); texts come from i18n here.
import type { TFunction } from 'i18next'
import type {
  SupportHandover, SupportHandoverCommitment, SupportMeetingStatus, SupportReportItem, SupportReportSection,
} from '@/types'
import { LANE_META } from './supportMeta'
import { dayMonth, since, weekdayDate, weekdayDateTime } from './supportFormat'

/** Same rule as useNextStepText (CaseBits): own entry first, otherwise the checklist suggestion */
export function reportNextStep(t: TFunction, i: Pick<SupportReportItem, 'nextStep' | 'nextStepSuggestion' | 'type'>): string {
  if (i.nextStep) return i.nextStep
  if (i.nextStepSuggestion) return t(`support.playbook.${i.type}.steps.${i.nextStepSuggestion}`, { defaultValue: '' })
  return ''
}

/** One line of plain text without line breaks (subjects and free-text steps) */
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

/** "Zusage 12.3 (15.12.)" */
export function commitmentText(t: TFunction, c: SupportReportItem['commitment']): string {
  if (!c) return ''
  return c.date ? t('support.report.commitmentWithDate', { version: c.version, date: dayMonth(c.date) }) : t('support.report.commitment', { version: c.version })
}

/** `- **neu** #12388 Export bricht ab – Bei uns seit 2 Std. · nächster Schritt: Bug anlegen · Zusage 12.3 (15.12.)` */
export function reportLine(t: TFunction, i: SupportReportItem, now = Date.now()): string {
  const state = i.lane === 'done'
    ? t('support.report.doneOn', { date: weekdayDate(i.since) })
    : `${t(LANE_META[i.lane].labelKey)} ${since(t, i.since, now)}`
  const parts = [state]
  const step = i.lane === 'done' ? '' : reportNextStep(t, i)
  if (step) parts.push(t('support.report.nextStep', { step: oneLine(step) }))
  if (i.commitment) parts.push(commitmentText(t, i.commitment))
  const mark = i.mark ? `**${t(`support.report.mark.${i.mark}`)}** ` : ''
  return `- ${mark}#${i.displayId} ${oneLine(i.subject)} – ${parts.join(' · ')}`
}

function sectionsMarkdown(t: TFunction, prefix: 'meeting' | 'handover', sections: SupportReportSection[], now: number): string[] {
  const out: string[] = []
  for (const s of sections) {
    out.push('', `### ${t(`support.report.${prefix}Section.${s.key}`)} (${s.items.length})`)
    for (const i of s.items) out.push(reportLine(t, i, now))
  }
  return out
}

/** Markdown for "copy status for the meeting" */
export function meetingMarkdown(t: TFunction, m: SupportMeetingStatus, teamName: string, now = Date.now()): string {
  const lines = [
    `## ${t('support.report.meetingTitle', { team: teamName, date: weekdayDateTime(m.meetingAt) })}`,
    `_${t('support.report.meetingWindow', { date: weekdayDateTime(m.windowStart) })}_`,
  ]
  if (m.sections.length === 0) lines.push('', t('support.report.noCases'))
  lines.push(...sectionsMarkdown(t, 'meeting', m.sections, now))
  return `${lines.join('\n')}\n`
}

function commitmentLine(t: TFunction, c: SupportHandoverCommitment): string {
  const head = c.date ? `${c.version} (${dayMonth(c.date)})` : c.version
  const state = [c.communicated ? t('support.report.communicated') : t('support.report.notCommunicated')]
  if (c.dateMoved) state.push(t('support.report.dateMoved'))
  return `- ${head} · ${c.cases.map((x) => `#${x.displayId}`).join(', ')} · ${state.join(' · ')}`
}

/** "Übergabe von Max Berger an Anna Müller · Sprintwechsel 23.11." */
export function handoverTitle(t: TFunction, h: SupportHandover): string {
  const cur = h.duty.current
  if (!cur) return t('support.handover.titleNoDuty')
  return h.duty.previous
    ? t('support.handover.title', { from: h.duty.previous.name, to: cur.name, date: dayMonth(cur.startDate) })
    : t('support.handover.titleNoPrevious', { to: cur.name, date: dayMonth(cur.startDate) })
}

/** Markdown export of the handover tab (for the status meeting) */
export function handoverMarkdown(t: TFunction, h: SupportHandover, teamName: string, now = Date.now()): string {
  const lines = [`## ${handoverTitle(t, h)}`, `_${t('support.report.handoverMeta', { team: teamName, date: weekdayDateTime(h.generatedAt) })}_`]
  if (h.sections.length === 0) lines.push('', t('support.report.noOpenCases'))
  lines.push(...sectionsMarkdown(t, 'handover', h.sections, now))
  if (h.commitments.length > 0) {
    lines.push('', `### ${t('support.report.handoverSection.commitments')} (${h.commitments.length})`)
    for (const c of h.commitments) lines.push(commitmentLine(t, c))
  }
  return `${lines.join('\n')}\n`
}

/** Copies text to the clipboard; false when the browser refuses (no permission, insecure context) */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
