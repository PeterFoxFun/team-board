// Notifications with a fixed clock (acceptance phase 2): bundling, acute, quiet hours, own actions, fallback.
// Dates are built from local components, so the tests do not depend on the machine's time zone.
import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildNotificationMail, flushDue, nextAllowedTime, notificationPriority, processNewEvents, recipientsForEvent, scheduleDue,
} from '../notifications'
import { findCaseByDisplayId, insertEvents, listNotifications } from '../repo'
import { DEFAULT_SETTINGS, deepMerge, mergeSettings } from '../settings'
import { ensureSupportSchema } from '../schema'
import { runTeam } from '../sync'
import { emailOf, setupTeam, type TestTeam } from './teamSetup'

const cfg = DEFAULT_SETTINGS
// Thursday 26.11.2026 / Friday 27.11.2026 (local time)
const at = (day: number, h: number, m = 0) => new Date(2026, 10, day, h, m)

describe('notifications – pure', () => {
  test('which events notify', () => {
    assert.equal(notificationPriority({ kind: 'acute_set', data: {} }, cfg), 'acute')
    assert.equal(notificationPriority({ kind: 'inbound_mail', data: {} }, cfg), 'normal')
    assert.equal(notificationPriority({ kind: 'mail_sent', data: {} }, cfg), null)
    assert.equal(notificationPriority({ kind: 'lane_changed', data: { to: 'us' } }, cfg), null)
    assert.equal(notificationPriority({ kind: 'lane_changed', data: { to: 'ready_to_return' } }, cfg), 'normal')
    assert.equal(notificationPriority({ kind: 'azure_state_changed', data: { to: 'Resolved' } }, cfg), 'normal')
    assert.equal(notificationPriority({ kind: 'case_created', data: { initial: 1 } }, cfg), null)
  })

  test('bundle window starts with the first event (15 min)', () => {
    assert.equal(scheduleDue(at(26, 10, 0), 'normal', cfg).getTime(), at(26, 10, 15).getTime())
  })
  test('acute → immediately', () => {
    assert.equal(scheduleDue(at(26, 21, 0), 'acute', cfg).getTime(), at(26, 21, 0).getTime())
  })
  test('event 19:30 → 07:00 on the next working day', () => {
    assert.equal(scheduleDue(at(26, 19, 30), 'normal', cfg).getTime(), at(27, 7, 0).getTime())
    // Friday evening → Monday 07:00
    assert.equal(scheduleDue(at(27, 19, 30), 'normal', cfg).getTime(), at(30, 7, 0).getTime())
  })
  test('acute on the weekend waits for Monday (acuteOnlyOnWorkingDays)', () => {
    assert.equal(scheduleDue(at(28, 11, 0), 'acute', cfg).getTime(), at(30, 7, 0).getTime())
    const always = mergeSettings(deepMerge(cfg, { notifications: { acuteOnlyOnWorkingDays: false } }))
    assert.equal(scheduleDue(at(28, 11, 0), 'acute', always).getTime(), at(28, 11, 0).getTime())
  })
  test('allowed time stays unchanged', () => {
    assert.equal(nextAllowedTime(at(26, 12, 0), cfg).getTime(), at(26, 12, 0).getTime())
  })

  const duty = {
    current: { memberId: 'a', name: 'Anna', avatarColor: '', email: 'anna@team.example', assignmentId: 'x', startDate: '', endDate: '' },
    deputy: { memberId: 'd', name: 'David', avatarColor: '', email: 'david@team.example', auto: true, mostlyAbsent: false },
    deputyActive: false,
  }
  const emails = (r: Array<{ email: string }>) => r.map((x) => x.email)
  test('duty gets it; deputy only for acute or active deputy', () => {
    assert.deepEqual(emails(recipientsForEvent({ kind: 'inbound_mail' }, 'normal', cfg, { duty, supportMembers: [] })), ['anna@team.example'])
    assert.deepEqual(emails(recipientsForEvent({ kind: 'acute_set' }, 'acute', cfg, { duty, supportMembers: [] })), ['anna@team.example', 'david@team.example'])
    assert.deepEqual(emails(recipientsForEvent({ kind: 'inbound_mail' }, 'normal', cfg, { duty: { ...duty, deputyActive: true }, supportMembers: [] })), ['anna@team.example', 'david@team.example'])
  })
  test('own actions never notify', () => {
    assert.deepEqual(recipientsForEvent({ kind: 'acute_set' }, 'normal', cfg, { duty: { ...duty, deputy: undefined }, supportMembers: [], actorEmail: 'ANNA@team.example' }), [])
  })
  test('no duty → deputy, otherwise fallback addresses', () => {
    assert.deepEqual(emails(recipientsForEvent({ kind: 'inbound_mail' }, 'normal', cfg, { duty: { ...duty, current: undefined }, supportMembers: [] })), ['david@team.example'])
    const fb = mergeSettings(deepMerge(cfg, { notifications: { fallbackEmails: ['support-lead@firma.example'] } }))
    assert.deepEqual(emails(recipientsForEvent({ kind: 'inbound_mail' }, 'normal', fb, { duty: { deputyActive: false }, supportMembers: [] })), ['support-lead@firma.example'])
  })
  test('supporters of the case get events of their cases', () => {
    assert.deepEqual(emails(recipientsForEvent({ kind: 'inbound_mail' }, 'normal', cfg, { duty, supportMembers: [{ email: 'max@team.example' }] })), ['anna@team.example', 'max@team.example'])
  })
  test('mail text: counts in the subject, grouped by case, no contents', () => {
    const cases = new Map([['c1', { id: 'c1', displayId: '12401', subject: 'Option X' }]])
    const m = buildNotificationMail([
      { kind: 'case_created', data: {}, caseId: 'c1' }, { kind: 'inbound_mail', data: {}, caseId: 'c1' }, { kind: 'case_created', data: {}, caseId: null },
    ], cases, cfg, 'https://board.example')
    assert.equal(m.subject, '[Team Board] Support-Dienst: 2 neue Fälle, 1 Antwort')
    assert.match(m.text, /#12401 · Option X · Neuer Fall, Neue Antwort\nhttps:\/\/board\.example\/support\/cases\/c1/)
  })
})

describe('notifications – queue with a fixed clock (mock)', () => {
  let team: TestTeam
  before(async () => {
    ensureSupportSchema()
    team = setupTeam()
    assert.equal((await runTeam(team.teamId, { reason: 'test', now: at(26, 9, 0) })).ok, true)
    processNewEvents(team.teamId, team.cfg, at(26, 9, 0)) // first pass only sets the cursor (no backlog)
  })
  const caseId = (id: string) => findCaseByDisplayId(team.teamId, 'mock', id)!.id
  const ev = (kind: 'inbound_mail' | 'acute_set' | 'case_created', id: string, userId?: string) => insertEvents(team.teamId, caseId(id), [{ kind, actorType: userId ? 'user' : 'external', userId, data: {} }], new Date().toISOString())

  test('initial import produced no notifications', () => {
    assert.equal(listNotifications(team.teamId).length, 0)
  })

  test('3 events within 15 minutes → 1 mail', async () => {
    ev('inbound_mail', '12388'); processNewEvents(team.teamId, team.cfg, at(26, 10, 0))
    ev('inbound_mail', '12345'); processNewEvents(team.teamId, team.cfg, at(26, 10, 5))
    ev('case_created', '12401'); processNewEvents(team.teamId, team.cfg, at(26, 10, 10))
    const queued = listNotifications(team.teamId).filter((n) => n.status === 'queued')
    const anna = queued.filter((n) => n.recipientEmail === emailOf('Anna Müller'))
    assert.equal(anna.length, 1)
    assert.equal(anna[0].eventIds.length, 3)
    // Max supports #12345 (demo seed) and gets only that event
    assert.deepEqual(queued.filter((n) => n !== anna[0]).map((n) => [n.recipientEmail, n.eventIds.length]), [[emailOf('Max Berger'), 1]])
    assert.equal(await flushDue(team.teamId, team.cfg, at(26, 10, 14)), 0, 'not due before the window ends')
    assert.equal(await flushDue(team.teamId, team.cfg, at(26, 10, 15)), 1, 'Anna: window of the first event')
    assert.equal(await flushDue(team.teamId, team.cfg, at(26, 10, 20)), 1, 'Max: own window started 10:05')
  })

  test('acute → sent immediately (duty + deputy)', async () => {
    ev('acute_set', '12388')
    processNewEvents(team.teamId, team.cfg, at(26, 11, 0))
    assert.equal(await flushDue(team.teamId, team.cfg, at(26, 11, 0)), 2)
  })

  test('own actions create no mail', () => {
    const before = listNotifications(team.teamId).length
    ev('acute_set', '12388', team.users['Anna Müller'])
    processNewEvents(team.teamId, team.cfg, at(26, 12, 0))
    // Anna caused it → only the deputy David gets the acute mail
    const added = listNotifications(team.teamId).slice(before)
    assert.deepEqual(added.map((n) => n.recipientEmail), [emailOf('David Fischer')])
  })

  test('event at 19:30 is due at 07:00 on the next working day', () => {
    ev('inbound_mail', '12401')
    processNewEvents(team.teamId, team.cfg, at(26, 19, 30))
    const open = listNotifications(team.teamId).filter((n) => n.status === 'queued' && n.priority === 'normal')
    assert.equal(open.length, 1)
    assert.equal(open[0].dueAt, at(27, 7, 0).toISOString())
  })
})

describe('notifications – without duty', () => {
  test('no duty → mail to the deputy', async () => {
    ensureSupportSchema()
    const team = setupTeam({ duty: false })
    assert.equal((await runTeam(team.teamId, { reason: 'test', now: at(26, 9, 0) })).ok, true)
    processNewEvents(team.teamId, team.cfg, at(26, 9, 0))
    const c = findCaseByDisplayId(team.teamId, 'mock', '12388')!
    insertEvents(team.teamId, c.id, [{ kind: 'inbound_mail', actorType: 'external', data: {} }], new Date().toISOString())
    processNewEvents(team.teamId, team.cfg, at(26, 10, 0))
    assert.deepEqual(listNotifications(team.teamId).map((n) => n.recipientEmail), [emailOf('David Fischer')])
  })
})
