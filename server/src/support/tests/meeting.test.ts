import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { computeMeetingWindow } from '../meeting'

// Dates are built with the local constructor, so the tests pass in any server time zone.
const d = (day: number, h: number, m = 0, month = 10) => new Date(2026, month, day, h, m)
const schedule = { weekdays: [2, 4], time: '10:00' } // Tue + Thu

describe('meeting window (table of 04_TECHNIK.md §14)', () => {
  const cases: Array<[string, Date, Date, Date, Date | undefined]> = [
    // label, now, expected current, expected windowStart, lastClosedAt
    ['Tue 24.11. 09:00', d(24, 9), d(24, 10), d(19, 10), undefined],
    ['Tue 24.11. 11:30 (running, within grace)', d(24, 11, 30), d(24, 10), d(19, 10), undefined],
    ['Tue 24.11. 12:30 (grace over)', d(24, 12, 30), d(26, 10), d(24, 10), undefined],
    ['Fri 27.11. 08:00', d(27, 8), new Date(2026, 11, 1, 10), d(26, 10), undefined],
    ['Fri 27.11. 08:00 with lastClosedAt Thu 26.11. 10:47', d(27, 8), new Date(2026, 11, 1, 10), d(26, 10, 47), d(26, 10, 47)],
  ]
  for (const [label, now, current, windowStart, lastClosed] of cases) {
    test(label, () => {
      const w = computeMeetingWindow(now, schedule, lastClosed)!
      assert.equal(w.current.getTime(), current.getTime(), 'current')
      assert.equal(w.windowStart.getTime(), windowStart.getTime(), 'windowStart')
    })
  }
})

describe('meeting window (closing and edge cases)', () => {
  test('after closing a running meeting the next period starts at the closing time', () => {
    const w = computeMeetingWindow(d(24, 11), schedule, d(24, 10, 47))!
    assert.equal(w.current.getTime(), d(26, 10).getTime())
    assert.equal(w.windowStart.getTime(), d(24, 10, 47).getTime())
  })

  test('a meeting closed long ago does not shorten the window', () => {
    const w = computeMeetingWindow(d(27, 8), schedule, d(10, 10, 30))!
    assert.equal(w.windowStart.getTime(), d(26, 10).getTime())
  })

  test('next is the meeting after current', () => {
    const w = computeMeetingWindow(d(24, 9), schedule)!
    assert.equal(w.next.getTime(), d(26, 10).getTime())
  })

  test('works with a single weekday', () => {
    const w = computeMeetingWindow(d(25, 9), { weekdays: [1], time: '09:30' })! // Mondays
    assert.equal(w.current.getTime(), new Date(2026, 10, 30, 9, 30).getTime())
    assert.equal(w.windowStart.getTime(), d(23, 9, 30).getTime())
  })

  test('returns null without weekdays', () => {
    assert.equal(computeMeetingWindow(d(24, 9), { weekdays: [], time: '10:00' }), null)
  })
})
