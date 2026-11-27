import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { computeDuty, type DutyAssignmentRow } from '../duty'

const TYPE = 'Support-Dienst'
const row = (id: string, memberId: string, startDate: string, endDate: string, extra: Partial<DutyAssignmentRow> = {}): DutyAssignmentRow =>
  ({ id, type: TYPE, memberId, startDate, endDate, isSynthetic: false, isArchived: false, ...extra })

// Like the repo seed: Anna has duty now, David had it in the sprint before
const anna = row('a1', 'anna', '2026-11-22', '2026-12-05')
const david = row('a0', 'david', '2026-11-08', '2026-11-21')

describe('duty', () => {
  test('current duty and predecessor as automatic deputy', () => {
    const r = computeDuty([anna, david], TYPE, '2026-11-27')
    assert.deepEqual(r.current, { assignmentId: 'a1', memberId: 'anna', startDate: '2026-11-22', endDate: '2026-12-05' })
    assert.deepEqual(r.deputy, { memberId: 'david', auto: true })
  })

  test('an explicit deputy overrides the predecessor', () => {
    const r = computeDuty([{ ...anna, deputyMemberId: 'max' }, david], TYPE, '2026-11-27')
    assert.deepEqual(r.deputy, { memberId: 'max', auto: false })
  })

  test('archived predecessors count, synthetic ones do not', () => {
    const r = computeDuty([anna, { ...david, isArchived: true }, row('s', 'sarah', '2026-11-15', '2026-11-21', { isSynthetic: true })], TYPE, '2026-11-27')
    assert.deepEqual(r.deputy, { memberId: 'david', auto: true })
  })

  test('the latest predecessor wins', () => {
    const r = computeDuty([anna, david, row('old', 'sarah', '2026-10-25', '2026-11-07')], TYPE, '2026-11-27')
    assert.equal(r.deputy?.memberId, 'david')
  })

  test('same person twice in a row → no deputy', () => {
    const r = computeDuty([anna, row('a0', 'anna', '2026-11-08', '2026-11-21')], TYPE, '2026-11-27')
    assert.equal(r.deputy, undefined)
  })

  test('without current duty the last holder is the deputy (receives notifications)', () => {
    const r = computeDuty([david], TYPE, '2026-11-27')
    assert.equal(r.current, undefined)
    assert.deepEqual(r.deputy, { memberId: 'david', auto: true })
  })

  test('next is the earliest upcoming assignment', () => {
    const r = computeDuty([anna, row('n2', 'max', '2026-12-20', '2027-01-02'), row('n1', 'sarah', '2026-12-06', '2026-12-19')], TYPE, '2026-11-27')
    assert.equal(r.next?.memberId, 'sarah')
  })

  test('overlapping assignments: the later start wins', () => {
    const r = computeDuty([anna, row('a2', 'max', '2026-11-25', '2026-11-28')], TYPE, '2026-11-27')
    assert.equal(r.current?.memberId, 'max')
  })

  test('other responsibility types are ignored', () => {
    const r = computeDuty([{ ...anna, type: 'Release-Manager' }], TYPE, '2026-11-27')
    assert.deepEqual(r, {})
  })
})
