// Duty, deputy and next holder for a team: loads the rows and members, decides with computeDuty().
import { computeDuty } from './duty'
import { dutyAssignmentRows, getDutyState, listTeamMembers, memberAbsence, setDutyState, type TeamMemberRow } from './repo'
import { localDateISO } from './time'
import type { DutyInfo, DutyPerson, SupportTeamSettings } from './types'

const person = (m: TeamMemberRow | undefined, id: string): DutyPerson =>
  ({ memberId: id, name: m?.name ?? '—', avatarColor: m?.avatarColor ?? '#94a3b8', email: m?.email || undefined })

export function getDutyInfo(teamId: string, cfg: SupportTeamSettings, now = new Date()): DutyInfo {
  const today = localDateISO(now)
  const typeName = cfg.dutyResponsibilityTypeName
  const members = new Map(listTeamMembers(teamId).map((m) => [m.id, m]))
  const d = computeDuty(dutyAssignmentRows(teamId, typeName), typeName, today)
  const state = getDutyState(teamId)

  // "Deputy active" ends automatically at the end of the day it was switched on
  let deputyActive = state.deputyActive
  if (deputyActive && state.deputyActiveUntil && state.deputyActiveUntil < now.toISOString()) {
    deputyActive = false
    setDutyState(teamId, { deputyActive: false, deputyActiveUntil: undefined })
  }

  const info: DutyInfo = { typeName, deputyActive, deputyActiveUntil: deputyActive ? state.deputyActiveUntil : undefined, handoverAcked: false }
  if (d.current) {
    info.current = { ...person(members.get(d.current.memberId), d.current.memberId), assignmentId: d.current.assignmentId, startDate: d.current.startDate, endDate: d.current.endDate }
    info.handoverAcked = state.handoverAssignmentId === d.current.assignmentId && !!state.handoverAckAt
    if (info.handoverAcked) { info.handoverAckAt = state.handoverAckAt; info.handoverAckBy = state.handoverAckBy }
  }
  if (d.deputy) {
    // Hint when the deputy is mostly absent in the running sprint (capacity planning)
    const absence = memberAbsence(teamId, d.deputy.memberId, today)
    const mostlyAbsent = !!absence && absence.workingDays > 0 && absence.daysOff >= absence.workingDays / 2
    info.deputy = { ...person(members.get(d.deputy.memberId), d.deputy.memberId), auto: d.deputy.auto, mostlyAbsent }
  }
  if (d.previous) info.previous = { ...person(members.get(d.previous.memberId), d.previous.memberId), endDate: d.previous.endDate }
  if (d.next) info.next = { ...person(members.get(d.next.memberId), d.next.memberId), startDate: d.next.startDate }
  return info
}

/** End of the local day as ISO timestamp (default expiry of "deputy active") */
export function endOfLocalDay(now = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59)
  return d.toISOString()
}
