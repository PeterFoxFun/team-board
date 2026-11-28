// Phase 3: meeting status and handover (pure grouping/marks + integration with the mock adapter).
import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { computeDuty, type DutyAssignmentRow } from '../duty'
import { buildHandoverReport, buildMeetingReport, caseMarks, isSameLocalDay, type ReportCase } from '../report'
import { handover, handoverMailOptions, meetingStatus, sendHandoverMail } from '../reportService'
import { parseMailRequest, type MailRequest } from '../mailService'
import { findCaseByDisplayId, insertEvents, listCases, setDutyState, updateCase } from '../repo'
import { ensureSupportSchema } from '../schema'
import { runTeam } from '../sync'
import type { SupportEvent } from '../types'
import { setupTeam, type TestTeam } from './teamSetup'

const T0 = '2026-11-26T09:00:00.000Z' // window start ("last meeting")
const BEFORE = '2026-11-20T08:00:00.000Z'
const AFTER = '2026-11-26T12:00:00.000Z'
const IMPORT = '2026-11-27T10:00:00.000Z' // first sync of the board

let n = 0
const mk = (p: Partial<ReportCase>): ReportCase => ({
  id: `c${++n}`, system: 'mock', externalId: String(n), displayId: String(12000 + n), subject: `Case ${n}`,
  hasAttachments: false, conversationCount: 0, type: 'bug', lane: 'us', laneChangedAt: BEFORE, isAcute: false,
  isPrivateHotfix: false, isViewerTopic: false, needsCustomerDocument: false, nextStep: '', supportMemberIds: [],
  skillIds: [], returnTarget: 'first_level', checklist: {}, source: 'queue', inTeamQueue: true,
  externalCreatedAt: BEFORE, createdAt: BEFORE, updatedAt: BEFORE, ...p,
})
const ev = (caseId: string, kind: SupportEvent['kind'], createdAt: string, data: Record<string, unknown> = {}): SupportEvent =>
  ({ id: `e${++n}`, caseId, kind, actorType: 'system', data, createdAt })

describe('report – marks since the last meeting', () => {
  test('new: created in the board within the period, or imported ticket created within the period', () => {
    const a = mk({}) // old, untouched
    const b = mk({ externalCreatedAt: BEFORE, createdAt: AFTER }) // inquiry scan found an old ticket today
    const c = mk({ externalCreatedAt: AFTER, createdAt: AFTER }) // first import, ticket is new
    const d = mk({ externalCreatedAt: BEFORE, createdAt: IMPORT }) // first import, old ticket updated recently
    const marks = caseMarks([a, b, c, d], [
      ev(b.id, 'case_created', AFTER),
      ev(c.id, 'case_created', AFTER, { initial: 1 }),
      ev(d.id, 'case_created', AFTER, { initial: 1 }), // dated back to the ticket's last change
    ], T0)
    assert.equal(marks.get(a.id), undefined)
    assert.equal(marks.get(b.id), 'new')
    assert.equal(marks.get(c.id), 'new')
    assert.equal(marks.get(d.id), 'changed')
  })

  test('what the first import produces at the moment of import is no change', () => {
    const c = mk({ externalCreatedAt: BEFORE, createdAt: IMPORT })
    const marks = caseMarks([c], [ev(c.id, 'azure_linked', IMPORT, { initial: 1 }), ev(c.id, 'lane_changed', IMPORT, { initial: 1 })], T0)
    assert.equal(marks.get(c.id), undefined)
  })

  test('changed: status-relevant events only, within the period', () => {
    const a = mk({}); const b = mk({}); const c = mk({})
    const marks = caseMarks([a, b, c], [
      ev(a.id, 'inbound_mail', AFTER),
      ev(b.id, 'note_added', AFTER), ev(b.id, 'checklist_step', AFTER), ev(b.id, 'commitment_due', AFTER),
      ev(c.id, 'lane_changed', BEFORE),
    ], T0)
    assert.equal(marks.get(a.id), 'changed')
    assert.equal(marks.get(b.id), undefined, 'internal bookkeeping is no change')
    assert.equal(marks.get(c.id), undefined, 'before the period')
  })
})

describe('report – meeting sections (02_FACHKONZEPT.md §12)', () => {
  test('order, empty sections left out, acute only once, done only within the period', () => {
    const acute = mk({ lane: 'us', isAcute: true })
    const neu = mk({ lane: 'new' })
    const us = mk({ lane: 'us', laneChangedAt: '2026-11-10T08:00:00.000Z' })
    const wait = mk({ lane: 'waiting_external' })
    const dev = mk({ lane: 'in_development', commitment: { version: '12.3', date: '2026-12-15', dateMoved: false } })
    const rel = mk({ lane: 'waiting_release' })
    const doneNow = mk({ lane: 'done', laneChangedAt: AFTER, closedAt: AFTER })
    const doneOld = mk({ lane: 'done', laneChangedAt: BEFORE, closedAt: BEFORE })
    const r = buildMeetingReport([acute, neu, us, wait, dev, rel, doneNow, doneOld], [ev(wait.id, 'inbound_mail', AFTER)], T0)
    assert.deepEqual(r.sections.map((s) => s.key), ['acute', 'us', 'waiting_external', 'development', 'done'])
    assert.deepEqual(r.sections[0].items.map((i) => i.id), [acute.id])
    assert.deepEqual(r.sections[1].items.map((i) => i.id), [us.id, neu.id], 'new counts as "with us", oldest first')
    assert.deepEqual(r.sections[3].items.map((i) => i.id), [dev.id, rel.id])
    assert.equal(r.sections[3].items[0].commitment?.version, '12.3')
    assert.deepEqual(r.sections[4].items.map((i) => i.id), [doneNow.id])
    assert.equal(r.sections[2].items[0].mark, 'changed')
    assert.equal(r.changedCount, 1)
  })

  test('nothing in the board → no sections', () => {
    assert.deepEqual(buildMeetingReport([], [], T0), { sections: [], changedCount: 0 })
  })
})

describe('report – handover (UX spec §13)', () => {
  test('watch = acute + private hotfix (only there); commitments grouped by version, earliest first', () => {
    const acute = mk({ lane: 'in_development', isAcute: true })
    const hotfix = mk({ lane: 'waiting_release', isPrivateHotfix: true, commitment: { version: '12.2.6', date: '2026-12-02', dateMoved: false } })
    const a = mk({ lane: 'in_development', commitment: { version: '12.3', date: '2026-12-15', dateMoved: false, communicatedAt: AFTER } })
    const b = mk({ lane: 'ready_to_return', commitment: { version: '12.3', date: '2026-12-10', dateMoved: true } })
    const c = mk({ lane: 'us', commitment: { version: 'next', dateMoved: false } })
    const done = mk({ lane: 'done', commitment: { version: '12.1', dateMoved: false } })
    const r = buildHandoverReport([acute, hotfix, a, b, c, done])
    assert.deepEqual(r.sections.map((s) => s.key), ['watch', 'us', 'development', 'ready_to_return'])
    assert.deepEqual(r.sections[0].items.map((i) => i.id).sort(), [acute.id, hotfix.id].sort())
    assert.equal(r.openCount, 5)
    assert.deepEqual(r.commitments.map((x) => x.version), ['12.2.6', '12.3', 'next'], 'done cases do not count')
    const v123 = r.commitments[1]
    assert.equal(v123.date, '2026-12-10')
    assert.equal(v123.communicated, false, 'only one of two communicated')
    assert.equal(v123.dateMoved, true)
    assert.equal(v123.cases.length, 2)
  })

  test('previous duty holder is known even when the deputy is overridden', () => {
    const row = (id: string, memberId: string, startDate: string, endDate: string, extra: Partial<DutyAssignmentRow> = {}): DutyAssignmentRow =>
      ({ id, type: 'Support-Dienst', memberId, startDate, endDate, isSynthetic: false, isArchived: false, ...extra })
    const r = computeDuty([row('a1', 'anna', '2026-11-22', '2026-12-05', { deputyMemberId: 'max' }), row('a0', 'david', '2026-11-08', '2026-11-21')], 'Support-Dienst', '2026-11-27')
    assert.deepEqual(r.previous, { assignmentId: 'a0', memberId: 'david', endDate: '2026-11-21' })
    assert.deepEqual(r.deputy, { memberId: 'max', auto: false })
  })

  test('same local day', () => {
    assert.equal(isSameLocalDay(new Date(2026, 11, 1, 10), new Date(2026, 11, 1, 23, 59)), true)
    assert.equal(isSameLocalDay(new Date(2026, 11, 1, 10), new Date(2026, 11, 2, 0, 1)), false)
  })
})

describe('report – acceptance phase 3 (mock)', () => {
  let team: TestTeam
  const anna = () => ({ userId: team.users['Anna Müller'], name: 'Anna Müller' })
  const req = (r: Record<string, unknown>) => parseMailRequest({ channel: 'internal', ...r }) as MailRequest

  before(async () => {
    ensureSupportSchema()
    team = setupTeam({ settings: { mail: { supportTeamAddress: 'support@firma.example', internalDomains: ['firma.example'] } } })
    const r = await runTeam(team.teamId, { reason: 'test' })
    assert.equal(r.ok, true, r.error)
  })

  test('meeting status: only cases in the board (no #12415/#12416), marks after a new event', () => {
    const s = meetingStatus(team.teamId, team.cfg, team.users['Anna Müller'])!
    assert.ok(s, 'meeting schedule configured')
    assert.ok(s.windowStart < s.meetingAt)
    const ids = s.sections.flatMap((x) => x.items.map((i) => i.displayId))
    assert.ok(ids.length > 0)
    assert.ok(!ids.includes('12415') && !ids.includes('12416'), 'tickets that are not with us never appear')
    const inBoard = new Set(listCases(team.teamId, 'mock').map((c) => c.displayId))
    assert.ok(ids.every((id) => inBoard.has(id)))

    // A reply arriving now marks the case as changed (unless it is new anyway)
    const c = findCaseByDisplayId(team.teamId, 'mock', ids[0])!
    insertEvents(team.teamId, c.id, [{ kind: 'inbound_mail', actorType: 'external', data: {} }], new Date().toISOString())
    const again = meetingStatus(team.teamId, team.cfg, team.users['Anna Müller'])!
    const item = again.sections.flatMap((x) => x.items).find((i) => i.id === c.id)!
    assert.ok(item.mark === 'changed' || item.mark === 'new')
    assert.ok(again.changedCount >= 1)
  })

  test('handover: all open cases grouped; only Anna (on duty) can take over; acknowledgement shown', () => {
    const open = listCases(team.teamId, 'mock').filter((c) => c.lane !== 'done').length
    const asMax = handover(team.teamId, team.cfg, { id: team.users['Max Berger'], memberId: team.members['Max Berger'] })
    assert.equal(asMax.openCount, open)
    assert.equal(asMax.sections.reduce((k, s) => k + s.items.length, 0), open, 'every open case exactly once')
    assert.equal(asMax.canAck, false)
    assert.equal(asMax.duty.previous?.name, 'David Fischer', 'handover from the previous duty')
    const asAnna = handover(team.teamId, team.cfg, { id: team.users['Anna Müller'], memberId: team.members['Anna Müller'] })
    assert.equal(asAnna.canAck, true)
    setDutyState(team.teamId, { handoverAckAt: new Date().toISOString(), handoverAckBy: 'Anna Müller', handoverAssignmentId: asAnna.duty.current!.assignmentId })
    const after = handover(team.teamId, team.cfg, { id: team.users['Anna Müller'], memberId: team.members['Anna Müller'] })
    assert.equal(after.duty.handoverAcked, true)
    assert.equal(after.duty.handoverAckBy, 'Anna Müller')
    assert.equal(after.canAck, false, 'only once per assignment')
  })

  test('handover: acute case is listed under "watch"', () => {
    const c = listCases(team.teamId, 'mock').find((x) => x.lane === 'waiting_external')!
    updateCase(team.teamId, c.id, { isAcute: true }, new Date().toISOString())
    const h = handover(team.teamId, team.cfg, { id: team.users['Anna Müller'] })
    assert.equal(h.sections[0].key, 'watch')
    assert.ok(h.sections[0].items.some((i) => i.id === c.id))
    assert.ok(!h.sections.slice(1).some((s) => s.items.some((i) => i.id === c.id)))
  })

  test('duty change mail: internal only, support team preselected, rendered with duty and deputy', async () => {
    const o = await handoverMailOptions(team.teamId, team.cfg, anna())
    assert.deepEqual(o.channels.map((c) => c.channel), ['internal'])
    assert.ok(o.recipients.every((r) => r.kind === 'supportTeam' || r.kind === 'member'))
    assert.deepEqual(o.recipients.filter((r) => r.preselected).map((r) => r.id), ['supportTeam'])
    assert.match(o.template!.body, /Anna Müller|Support-Dienst von Team Phoenix/)
    assert.match(o.template!.body, /David Fischer/)
    assert.match(o.template!.subject ?? '', /Team Phoenix: Anna Müller/)
  })

  test('duty change mail: external address needs confirmExternal; channel cannot be switched', async () => {
    const blocked = await sendHandoverMail(team.teamId, team.cfg, anna(), req({ recipients: ['supportTeam'], extraAddresses: ['kunde@extern.example'] }))
    assert.equal(blocked.ok, false)
    assert.equal('blocker' in blocked && blocked.blocker, 'confirm_external')
    const sent = await sendHandoverMail(team.teamId, team.cfg, anna(), req({ channel: 'outlook', recipients: ['supportTeam'] }))
    assert.equal(sent.ok, true)
    assert.equal(sent.ok && sent.status, 'logged', 'dev transport: logged, not sent')
  })
})
