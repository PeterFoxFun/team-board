// Who is on support duty, who is the deputy, who comes next (pure).
// The DB wrapper loads the rows; this function only decides. The frontend mirrors the
// deputy rule in src/utils/rotation.ts (deputyFor), so rotation UI and server agree.

export interface DutyAssignmentRow {
  id: string
  type: string
  memberId: string
  startDate: string        // yyyy-MM-dd
  endDate: string          // yyyy-MM-dd
  isSynthetic: boolean
  isArchived: boolean
  deputyMemberId?: string | null
}

export interface DutyResult {
  current?: { assignmentId: string; memberId: string; startDate: string; endDate: string }
  /** auto = predecessor rule, false = set explicitly on the assignment */
  deputy?: { memberId: string; auto: boolean }
  next?: { assignmentId: string; memberId: string; startDate: string }
  /** Holder of the last assignment that ended before the current one (handover "from"), also when the deputy is overridden */
  previous?: { assignmentId: string; memberId: string; endDate: string }
}

const byEndDesc = (a: DutyAssignmentRow, b: DutyAssignmentRow) =>
  b.endDate.localeCompare(a.endDate) || b.startDate.localeCompare(a.startDate)

/**
 * - current: assignment of the duty type with startDate ≤ today ≤ endDate (latest start wins)
 * - deputy:  current.deputyMemberId if set, otherwise the member of the last assignment of the type
 *            that ended before the current one started (archived ones count). Same person → none.
 *            Without current duty: the member of the last assignment that already ended.
 * - next:    earliest assignment starting after today
 * Synthetic (placeholder) assignments never count.
 */
export function computeDuty(rows: DutyAssignmentRow[], typeName: string, today: string): DutyResult {
  const own = rows.filter((r) => r.type === typeName && !r.isSynthetic)
  const result: DutyResult = {}

  const active = own
    .filter((r) => r.startDate <= today && today <= r.endDate)
    .sort((a, b) => b.startDate.localeCompare(a.startDate))
  const current = active[0]

  if (current) {
    result.current = { assignmentId: current.id, memberId: current.memberId, startDate: current.startDate, endDate: current.endDate }
    const predecessor = own.filter((r) => r.endDate < current.startDate).sort(byEndDesc)[0]
    if (predecessor) result.previous = { assignmentId: predecessor.id, memberId: predecessor.memberId, endDate: predecessor.endDate }
    if (current.deputyMemberId) {
      if (current.deputyMemberId !== current.memberId) result.deputy = { memberId: current.deputyMemberId, auto: false }
    } else if (predecessor && predecessor.memberId !== current.memberId) {
      result.deputy = { memberId: predecessor.memberId, auto: true }
    }
  } else {
    const last = own.filter((r) => r.endDate < today).sort(byEndDesc)[0]
    if (last) result.deputy = { memberId: last.memberId, auto: true }
  }

  const upcoming = own
    .filter((r) => r.startDate > today)
    .sort((a, b) => a.startDate.localeCompare(b.startDate))[0]
  if (upcoming) result.next = { assignmentId: upcoming.id, memberId: upcoming.memberId, startDate: upcoming.startDate }

  return result
}
