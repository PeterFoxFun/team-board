// Read models for the cockpit: decorated case lists, summary (badge, dashboard card) and overview tab.
// Everything here only reads; the "new for you" state is always computed for the requesting user.
import { computeMeetingWindow } from './meeting'
import { evaluateChecklist } from './playbooks'
import { buildMeetingReport, isSameLocalDay } from './report'
import {
  getSyncState, linksForTeam, listCases, teamEventsByKinds, teamEventsSince, unreadByCase, unreadEvents,
} from './repo'
import { isTeamOwned } from './rules'
import { devEndpointsEnabled } from './settings'
import { getDutyInfo } from './dutyService'
import { isRunning } from './sync'
import { addDaysISO, localDateISO } from './time'
import type { DutyInfo, Lane, SupportCase, SupportEvent, SupportTeamSettings } from './types'
import { LANE_ORDER } from './types'

export const systemOf = (cfg: SupportTeamSettings) => (cfg.connection.kind === 'mock' ? 'mock' : 'sdp')

/** Case as the UI needs it: plus unread state, ownership, suggested next step and Azure summary */
export interface CaseListItem extends SupportCase {
  unreadCount: number
  /** Unread inbound mail ("new reply") */
  newReply: boolean
  ownership: 'team' | 'supporter'
  nextStepSuggestion?: string
  /** Bug/feature/inquiry that is no longer assigned to the team (R8 hint) */
  leftTeam: boolean
  azure: Array<{ ref: string; state?: string; type?: string; title?: string }>
}

export function decorateCases(teamId: string, cfg: SupportTeamSettings, userId: string, cases: SupportCase[]): CaseListItem[] {
  const unread = unreadByCase(teamId, userId)
  const links = linksForTeam(teamId, 'azure_workitem')
  const events = teamEventsByKinds(teamId, ['mail_sent', 'command_executed'])
  return cases.map((c) => {
    const caseLinks = links.filter((l) => l.caseId === c.id)
    const checklist = evaluateChecklist(c, { cfg, events: events.get(c.id) ?? [], links: caseLinks })
    const u = unread.get(c.id)
    return {
      ...c,
      unreadCount: u?.count ?? 0,
      newReply: (u?.inbound ?? 0) > 0,
      ownership: isTeamOwned(c, cfg) ? 'team' : 'supporter',
      nextStepSuggestion: checklist.currentStepKey,
      leftTeam: !c.inTeamQueue && (c.type === 'bug' || c.type === 'feature') && c.lane !== 'done',
      azure: caseLinks.map((l) => ({ ref: l.ref, state: l.state, type: l.workItemType, title: l.title })),
    }
  })
}

/** Commitment chip state: planned, due within 7 days, overdue (not returned yet) */
export function commitmentState(c: Pick<SupportCase, 'commitment' | 'lane'>, today: string): 'none' | 'planned' | 'due' | 'overdue' {
  const date = c.commitment?.date
  if (!c.commitment || !date || c.lane === 'done') return c.commitment ? 'planned' : 'none'
  if (date < today) return 'overdue'
  if (date <= addDaysISO(today, 7)) return 'due'
  return 'planned'
}

export interface SupportSummary {
  configured: true
  system: 'mock' | 'sdp'
  simulationAvailable: boolean
  dutyTypeName: string
  duty: DutyInfo
  counts: { open: number; newForMe: number; acute: number; us: number; readyToReturn: number; commitmentsDue: number; commitmentsOverdue: number }
  sync: { lastSuccessAt?: string; lastRunAt?: string; error?: string; errorSince?: string; running: boolean }
  /** Next (or running) support meeting; today = it takes place on the local day of the request */
  meeting: { at: string; today: boolean } | null
}

export function buildSummary(teamId: string, cfg: SupportTeamSettings, userId: string, cases: CaseListItem[], now = new Date()): SupportSummary {
  const today = localDateISO(now)
  const open = cases.filter((c) => c.lane !== 'done')
  const st = getSyncState(teamId, 'all')
  const window = computeMeetingWindow(now, cfg.meeting, cfg.meeting.graceHours)
  return {
    configured: true,
    system: systemOf(cfg),
    simulationAvailable: devEndpointsEnabled(cfg),
    dutyTypeName: cfg.dutyResponsibilityTypeName,
    duty: getDutyInfo(teamId, cfg, now),
    counts: {
      open: open.length,
      newForMe: cases.filter((c) => c.unreadCount > 0).length,
      acute: open.filter((c) => c.isAcute).length,
      us: open.filter((c) => c.lane === 'us').length,
      readyToReturn: open.filter((c) => c.lane === 'ready_to_return').length,
      commitmentsDue: open.filter((c) => commitmentState(c, today) === 'due').length,
      commitmentsOverdue: open.filter((c) => commitmentState(c, today) === 'overdue').length,
    },
    sync: { lastSuccessAt: st?.lastSuccessAt, lastRunAt: st?.lastRunAt, error: st?.error, errorSince: st?.errorSince, running: isRunning(teamId) },
    meeting: window ? { at: window.current.toISOString(), today: isSameLocalDay(window.current, now) } : null,
  }
}

export function loadDecorated(teamId: string, cfg: SupportTeamSettings, userId: string, doneDays: number | null = 14): CaseListItem[] {
  return decorateCases(teamId, cfg, userId, listCases(teamId, systemOf(cfg), { doneDays }))
}

/** Order of "action needed": acute → ready to return → new reply → new → with us; oldest first within a group */
function actionRank(c: CaseListItem): number {
  if (c.isAcute) return 0
  if (c.lane === 'ready_to_return') return 1
  if (c.newReply) return 2
  if (c.lane === 'new') return 3
  return 4
}

export function buildOverview(teamId: string, cfg: SupportTeamSettings, userId: string, now = new Date()) {
  const cases = loadDecorated(teamId, cfg, userId)
  const summary = buildSummary(teamId, cfg, userId, cases, now)
  const open = cases.filter((c) => c.lane !== 'done')
  const today = localDateISO(now)

  const laneCounts = Object.fromEntries(LANE_ORDER.map((lane) => {
    const inLane = cases.filter((c) => c.lane === lane)
    const oldest = inLane.reduce<string | undefined>((m, c) => (!m || c.laneChangedAt < m ? c.laneChangedAt : m), undefined)
    return [lane, { count: inLane.length, oldestSince: oldest }]
  })) as Record<Lane, { count: number; oldestSince?: string }>

  const action = open
    .filter((c) => c.lane === 'new' || c.lane === 'us' || c.lane === 'ready_to_return' || c.newReply || (c.isAcute && c.lane !== 'waiting_release'))
    .sort((a, b) => actionRank(a) - actionRank(b) || a.laneChangedAt.localeCompare(b.laneChangedAt))

  // "New for you": unread events grouped by case, newest case first
  const byId = new Map(cases.map((c) => [c.id, c]))
  const groups = new Map<string, SupportEvent[]>()
  for (const e of unreadEvents(teamId, userId)) {
    if (!e.caseId || !byId.has(e.caseId)) continue
    const list = groups.get(e.caseId) ?? []
    list.push(e)
    groups.set(e.caseId, list)
  }
  const feed = [...groups.entries()].slice(0, 10).map(([caseId, events]) => {
    const c = byId.get(caseId)!
    return { case: { id: c.id, displayId: c.displayId, subject: c.subject, type: c.type, lane: c.lane, isAcute: c.isAcute }, events: events.slice(0, 5) }
  })

  const window = computeMeetingWindow(now, cfg.meeting, cfg.meeting.graceHours)

  // Commitments: grouped by version (free text, no release calendar), next dates first
  const byVersion = new Map<string, CaseListItem[]>()
  for (const c of open) {
    if (!c.commitment) continue
    const list = byVersion.get(c.commitment.version) ?? []
    list.push(c)
    byVersion.set(c.commitment.version, list)
  }
  const commitments = [...byVersion.entries()]
    .map(([version, list]) => {
      const date = list.map((c) => c.commitment?.date).filter((x): x is string => !!x).sort()[0]
      return {
        version, date,
        state: commitmentState({ commitment: { version, date, dateMoved: false }, lane: 'us' }, today),
        cases: list.map((c) => ({ id: c.id, displayId: c.displayId, subject: c.subject, lane: c.lane })),
      }
    })
    .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999'))
    .slice(0, 5)

  const oldestUs = open.filter((c) => c.lane === 'us').sort((a, b) => a.laneChangedAt.localeCompare(b.laneChangedAt))[0]

  return {
    summary,
    laneCounts,
    actionNeeded: { items: action.slice(0, 8), total: action.length },
    feed,
    meeting: window
      ? {
        current: window.current.toISOString(),
        windowStart: window.windowStart.toISOString(),
        next: window.next.toISOString(),
        today: isSameLocalDay(window.current, now),
        // Cases in the board that are new or changed since the last scheduled meeting
        changedCount: buildMeetingReport(cases, teamEventsSince(teamId, window.windowStart.toISOString()), window.windowStart.toISOString()).changedCount,
      }
      : null,
    commitments,
    oldestUs: oldestUs ? { id: oldestUs.id, displayId: oldestUs.displayId, subject: oldestUs.subject, since: oldestUs.laneChangedAt, isViewerTopic: oldestUs.isViewerTopic } : null,
    acuteCases: open.filter((c) => c.isAcute).map((c) => ({ id: c.id, displayId: c.displayId, since: c.laneChangedAt })),
  }
}
