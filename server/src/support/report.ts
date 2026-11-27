// Status reports built from the cases in the board (pure): "status for the meeting" and the handover.
// Only cases in the board count – tickets that are not with us never appear (02_FACHKONZEPT.md §12).
// The server returns the structure; the frontend renders it and builds the Markdown with i18n texts,
// so step labels and lane names stay in one place (de.json/en.json).
import type { CaseType, Commitment, Lane, SupportCase, SupportEvent } from './types'

export type ReportMark = 'new' | 'changed'

export interface ReportItem {
  id: string
  displayId: string
  subject: string
  type: CaseType
  lane: Lane
  /** Ball in this lane since (age) */
  since: string
  isAcute: boolean
  isPrivateHotfix: boolean
  newReply: boolean
  /** Manual next step (free text); empty = use the checklist suggestion */
  nextStep: string
  nextStepSuggestion?: string
  commitment?: Commitment
  /** New or changed since the last scheduled meeting (meeting report only) */
  mark?: ReportMark
}

export type MeetingSectionKey = 'acute' | 'us' | 'waiting_external' | 'development' | 'ready_to_return' | 'done'
export type HandoverSectionKey = 'watch' | 'us' | 'waiting_external' | 'development' | 'ready_to_return'

export interface ReportSection<K extends string> { key: K; items: ReportItem[] }

/** What the report needs from a case (CaseListItem satisfies it) */
export type ReportCase = SupportCase & { newReply?: boolean; nextStepSuggestion?: string }

/** Internal bookkeeping that does not change the status of a case */
const NOT_A_CHANGE = new Set<SupportEvent['kind']>(['note_added', 'checklist_step', 'commitment_due', 'sync_failed'])

const isOpen = (c: Pick<SupportCase, 'lane'>) => c.lane !== 'done'

/**
 * Marks per case relative to the start of the reporting period (`windowStart`, ISO):
 * - new:     the case came into the board within the period (non-imported `case_created`), or – for
 *            cases from the first import – the ticket itself was created within the period
 * - changed: any status-relevant event within the period. Imported history only counts when it is
 *            dated back to real activity in the support system (before the case came into the board);
 *            what the import itself produced at that moment (Azure links, seed lanes) is no change.
 * `events` may contain more than the period; older ones are ignored.
 */
export function caseMarks(cases: ReportCase[], events: SupportEvent[], windowStart: string): Map<string, ReportMark> {
  const byId = new Map(cases.map((c) => [c.id, c]))
  const inWindow = new Map<string, SupportEvent[]>()
  for (const e of events) {
    if (!e.caseId || e.createdAt < windowStart || NOT_A_CHANGE.has(e.kind)) continue
    const c = byId.get(e.caseId)
    if (!c || (e.data.initial && e.createdAt >= c.createdAt)) continue
    const list = inWindow.get(e.caseId) ?? []
    list.push(e)
    inWindow.set(e.caseId, list)
  }
  const marks = new Map<string, ReportMark>()
  for (const c of cases) {
    const list = inWindow.get(c.id) ?? []
    const createdNow = list.some((e) => e.kind === 'case_created' && !e.data.initial)
    const firstSeen = c.externalCreatedAt ?? c.createdAt
    if (createdNow || firstSeen >= windowStart) marks.set(c.id, 'new')
    else if (list.length > 0) marks.set(c.id, 'changed')
  }
  return marks
}

function toItem(c: ReportCase, mark?: ReportMark): ReportItem {
  return {
    id: c.id,
    displayId: c.displayId,
    subject: c.subject,
    type: c.type,
    lane: c.lane,
    since: c.laneChangedAt,
    isAcute: c.isAcute,
    isPrivateHotfix: c.isPrivateHotfix,
    newReply: !!c.newReply,
    nextStep: c.nextStep,
    ...(c.nextStepSuggestion ? { nextStepSuggestion: c.nextStepSuggestion } : {}),
    ...(c.commitment ? { commitment: c.commitment } : {}),
    ...(mark ? { mark } : {}),
  }
}

const oldestFirst = (a: ReportCase, b: ReportCase) => a.laneChangedAt.localeCompare(b.laneChangedAt) || a.displayId.localeCompare(b.displayId)
const newestFirst = (a: ReportCase, b: ReportCase) => -oldestFirst(a, b)

type LaneSectionKey = 'us' | 'waiting_external' | 'development' | 'ready_to_return'

/** Lane sections shared by both reports (the caller has already taken out acute / watched cases). "New" counts as "with us". */
function laneSections(cases: ReportCase[]): Array<{ key: LaneSectionKey; cases: ReportCase[] }> {
  const of = (lanes: Lane[]) => cases.filter((c) => lanes.includes(c.lane)).sort(oldestFirst)
  return [
    { key: 'us', cases: of(['new', 'us']) },
    { key: 'waiting_external', cases: of(['waiting_external']) },
    { key: 'development', cases: of(['in_development', 'waiting_release']) },
    { key: 'ready_to_return', cases: of(['ready_to_return']) },
  ]
}

export interface MeetingReport {
  sections: Array<ReportSection<MeetingSectionKey>>
  /** Cases marked new or changed (incl. done since the last meeting) */
  changedCount: number
}

/**
 * Sections of 02_FACHKONZEPT.md §12 in this order, empty ones left out. Every case appears once:
 * acute cases only under "acute". "Done" lists cases closed within the period.
 */
export function buildMeetingReport(cases: ReportCase[], events: SupportEvent[], windowStart: string): MeetingReport {
  const marks = caseMarks(cases, events, windowStart)
  const item = (c: ReportCase) => toItem(c, marks.get(c.id))
  const open = cases.filter(isOpen)
  const acute = open.filter((c) => c.isAcute).sort(oldestFirst)
  const rest = open.filter((c) => !c.isAcute)
  const done = cases.filter((c) => c.lane === 'done' && (c.closedAt ?? c.laneChangedAt) >= windowStart).sort(newestFirst)

  const sections: Array<ReportSection<MeetingSectionKey>> = [
    { key: 'acute' as const, items: acute.map(item) },
    ...laneSections(rest).map((s) => ({ key: s.key, items: s.cases.map(item) })),
    { key: 'done' as const, items: done.map(item) },
  ].filter((s) => s.items.length > 0)

  const changedCount = sections.reduce((n, s) => n + s.items.filter((i) => i.mark).length, 0)
  return { sections, changedCount }
}

export interface HandoverCommitment {
  version: string
  /** Earliest date of the cases with this version */
  date?: string
  /** All cases of this version have been told the commitment */
  communicated: boolean
  dateMoved: boolean
  cases: Array<{ id: string; displayId: string; subject: string; lane: Lane }>
}

export interface HandoverReport {
  sections: Array<ReportSection<HandoverSectionKey>>
  commitments: HandoverCommitment[]
  openCount: number
}

/**
 * All open cases grouped (UX spec §13): acute and private hotfix under "watch" (only there), then the
 * lanes. Commitments grouped by version (free text), earliest date first, without date last.
 */
export function buildHandoverReport(cases: ReportCase[]): HandoverReport {
  const open = cases.filter(isOpen)
  const watch = open.filter((c) => c.isAcute || c.isPrivateHotfix).sort(oldestFirst)
  const rest = open.filter((c) => !c.isAcute && !c.isPrivateHotfix)
  const sections: Array<ReportSection<HandoverSectionKey>> = [
    { key: 'watch' as const, items: watch.map((c) => toItem(c)) },
    ...laneSections(rest).map((s) => ({ key: s.key, items: s.cases.map((c) => toItem(c)) })),
  ].filter((s) => s.items.length > 0)

  const byVersion = new Map<string, ReportCase[]>()
  for (const c of open) {
    if (!c.commitment?.version) continue
    const list = byVersion.get(c.commitment.version) ?? []
    list.push(c)
    byVersion.set(c.commitment.version, list)
  }
  const commitments = [...byVersion.entries()]
    .map(([version, list]): HandoverCommitment => ({
      version,
      date: list.map((c) => c.commitment?.date).filter((x): x is string => !!x).sort()[0],
      communicated: list.every((c) => !!c.commitment?.communicatedAt),
      dateMoved: list.some((c) => !!c.commitment?.dateMoved),
      cases: list.sort(oldestFirst).map((c) => ({ id: c.id, displayId: c.displayId, subject: c.subject, lane: c.lane })),
    }))
    .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || a.version.localeCompare(b.version))

  return { sections, commitments, openCount: open.length }
}

/** Whether a scheduled meeting falls on the local calendar day of `now` */
export function isSameLocalDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}
