// Support meeting time window (pure). "Since the last meeting" is computed, never entered by hand.
import { parseTimeOfDay } from './time'

export interface MeetingSchedule {
  /** 0 = Sunday … 6 = Saturday (Date#getDay) */
  weekdays: number[]
  /** 'HH:mm', server-local time */
  time: string
}

export interface MeetingWindow {
  /** The meeting being prepared or currently running */
  current: Date
  /** Start of the reporting period ("since the last meeting") */
  windowStart: Date
  /** The meeting after `current` */
  next: Date
}

const HOUR = 3_600_000
const LOOK_DAYS = 28

/** All scheduled meetings within ±LOOK_DAYS around `around`, ascending */
function occurrences(around: Date, schedule: MeetingSchedule): Date[] {
  const minutes = parseTimeOfDay(schedule.time) ?? 0
  const days = new Set(schedule.weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))
  const result: Date[] = []
  for (let offset = -LOOK_DAYS; offset <= LOOK_DAYS; offset++) {
    // Local constructor keeps the wall-clock time stable across DST changes
    const d = new Date(around.getFullYear(), around.getMonth(), around.getDate() + offset, Math.floor(minutes / 60), minutes % 60)
    if (days.has(d.getDay())) result.push(d)
  }
  return result
}

/**
 * - `current` = next scheduled meeting from `now − graceHours` on (a meeting counts as running
 *   until `graceHours` after its start). If that meeting was already closed, the one after it.
 * - `windowStart` = `lastClosedAt` when it lies after the previous scheduled meeting,
 *   otherwise the scheduled meeting before `current`.
 * Returns null when no weekday is configured.
 */
export function computeMeetingWindow(
  now: Date,
  schedule: MeetingSchedule,
  lastClosedAt?: string | Date | null,
  graceHours = 2,
): MeetingWindow | null {
  const list = occurrences(now, schedule)
  if (list.length === 0) return null

  const graceStart = now.getTime() - graceHours * HOUR
  let i = list.findIndex((d) => d.getTime() >= graceStart)
  if (i <= 0) return null // cannot happen with a ±4-week range and at least one weekday

  const closed = lastClosedAt ? new Date(lastClosedAt) : null
  const closedMs = closed && !Number.isNaN(closed.getTime()) ? closed.getTime() : null

  // Closing a meeting (even shortly before it starts) means it took place → move on to the next one
  if (closedMs !== null && closedMs >= list[i].getTime() - graceHours * HOUR && i + 1 < list.length) i++

  const current = list[i]
  const previous = list[i - 1]
  const next = list[i + 1] ?? new Date(current.getTime() + 7 * 24 * HOUR)
  const windowStart = closedMs !== null && closedMs > previous.getTime() ? new Date(closedMs) : previous
  return { current, windowStart, next }
}
