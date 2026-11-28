// SEC-15: daily retention of done cases – deletes expired done cases with all dependent rows, keeps
// everything else, runs once per day, respects the sync lease; doneCaseDays is clamped to 30–3650.
import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'crypto'
import { dbGet, dbRun } from '../../db'
import {
  acquireLease, insertEvents, insertNote, insertNotification, insertOutbox, listNotifications, markRead, recordSignal, releaseLease, saveTeamSettings,
} from '../repo'
import { lastRetentionRun, runRetention } from '../retention'
import { ensureSupportSchema } from '../schema'
import { mergeSettings } from '../settings'

const DAY = 24 * 60 * 60 * 1000
const NOW = new Date('2026-11-28T10:00:00.000Z')
const daysAgo = (n: number, from = NOW) => new Date(from.getTime() - n * DAY).toISOString()

function setupTeam(teamId: string, doneCaseDays = 365) {
  saveTeamSettings(teamId, mergeSettings({ connection: { kind: 'mock' }, retention: { doneCaseDays } }), 'test')
}

function addCase(teamId: string, lane: string, ended: string, opts: { closed?: boolean } = {}): string {
  const id = crypto.randomUUID()
  dbRun(
    `INSERT INTO support_cases (id, teamId, system, externalId, displayId, lane, laneChangedAt, closedAt, source, createdAt, updatedAt)
     VALUES (?, ?, 'mock', ?, ?, ?, ?, ?, 'queue', ?, ?)`,
    [id, teamId, id, `#${id.slice(0, 5)}`, lane, ended, opts.closed === false ? null : lane === 'done' ? ended : null, ended, ended],
  )
  return id
}

/** Fills every dependent table for a case; returns the event id */
function addDependents(teamId: string, caseId: string): string {
  const at = daysAgo(400)
  const [ev] = insertEvents(teamId, caseId, [{ kind: 'note_added', actorType: 'user', data: {} }], at)
  insertNote(teamId, caseId, 'Customer called back', 'Anna', 'u1', at)
  dbRun("INSERT INTO support_case_links (id, caseId, kind, ref, createdAt) VALUES (?, ?, 'url', ?, ?)", [crypto.randomUUID(), caseId, `https://x.example/${caseId}`, at])
  markRead('u1', caseId, at)
  insertOutbox(teamId, { caseId, kind: 'mail_outlook', status: 'logged', payload: { subject: 'Re: ticket', body: 'Hello' } }, at)
  recordSignal(teamId, 'conversation', `conv-${caseId}`, caseId, at)
  return ev.id
}

const count = (table: string, caseId: string) =>
  Number(dbGet<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE caseId = ?`, [caseId])?.n ?? 0)
const DEPENDENT_TABLES = ['support_case_events', 'support_case_notes', 'support_case_links', 'support_case_reads', 'support_outbox', 'support_signals']
const caseExists = (id: string) => !!dbGet('SELECT 1 FROM support_cases WHERE id = ?', [id])
/** The newest event row must not belong to a case under test (rowid guard, see repo.expiredDoneCaseIds) */
const touchNewestEvent = (teamId: string) => insertEvents(teamId, null, [{ kind: 'sync_failed', actorType: 'system', data: {} }], NOW.toISOString())

describe('retention of done cases (SEC-15)', () => {
  before(() => ensureSupportSchema())

  test('deletes an expired done case with all dependent rows and keeps everything else', () => {
    const team = 't-ret-main'
    const other = 't-ret-other'
    setupTeam(team)
    setupTeam(other)
    const expired = addCase(team, 'done', daysAgo(366))
    const recent = addCase(team, 'done', daysAgo(364))
    const open = addCase(team, 'us', daysAgo(500))
    const byLaneChange = addCase(team, 'done', daysAgo(400), { closed: false })
    const foreign = addCase(other, 'done', daysAgo(366))
    const expiredEvent = addDependents(team, expired)
    const recentEvent = addDependents(team, recent)
    addDependents(team, open)
    addDependents(other, foreign)
    // Bundle with an event of the expired and of a kept case → shrinks; bundle with only the expired one → gone
    const mixed = insertNotification({ teamId: team, recipientEmail: 'anna@firma.example', priority: 'normal', eventIds: [expiredEvent, recentEvent], dueAt: NOW.toISOString(), createdAt: daysAgo(366) })
    const only = insertNotification({ teamId: team, recipientEmail: 'anna@firma.example', priority: 'normal', eventIds: [expiredEvent], dueAt: NOW.toISOString(), createdAt: daysAgo(366) })
    touchNewestEvent(team)

    const r = runRetention(team, NOW)
    assert.deepEqual(r, { ran: true, ok: true, deleted: 2 })

    for (const id of [expired, byLaneChange]) assert.equal(caseExists(id), false, 'expired case deleted')
    for (const table of DEPENDENT_TABLES) assert.equal(count(table, expired), 0, `${table} of the expired case is empty`)
    const bundles = listNotifications(team)
    assert.deepEqual(bundles.find((b) => b.id === mixed.id)?.eventIds, [recentEvent])
    assert.equal(bundles.some((b) => b.id === only.id), false)

    for (const id of [recent, open, foreign]) {
      assert.equal(caseExists(id), true, 'kept')
      for (const table of DEPENDENT_TABLES) assert.equal(count(table, id), 1, `${table} of a kept case untouched`)
    }
    const run = lastRetentionRun(team)
    assert.equal(run?.lastRunAt, NOW.toISOString())
    assert.equal(run?.deleted, 2, 'count in support_sync_state (source retention)')
    assert.equal(lastRetentionRun(other), null, 'the other team did not run')
  })

  test('runs only once per day', () => {
    const team = 't-ret-daily'
    setupTeam(team)
    assert.equal(runRetention(team, NOW).ran, true)
    const late = addCase(team, 'done', daysAgo(400))
    touchNewestEvent(team)
    assert.equal(runRetention(team, new Date(NOW.getTime() + 60_000)).ran, false, 'second run on the same day')
    assert.equal(caseExists(late), true)
    const tomorrow = new Date(NOW.getTime() + DAY)
    assert.deepEqual(runRetention(team, tomorrow), { ran: true, ok: true, deleted: 1 })
    assert.equal(caseExists(late), false)
  })

  test('waits while a sync holds the lease and does not mark the day as done', () => {
    const team = 't-ret-lease'
    setupTeam(team)
    const c = addCase(team, 'done', daysAgo(400))
    touchNewestEvent(team)
    assert.equal(acquireLease(team, 'sync-owner', NOW, 120_000), true)
    try {
      assert.deepEqual(runRetention(team, NOW), { ran: false, ok: true, deleted: 0 })
      assert.equal(caseExists(c), true)
      assert.equal(lastRetentionRun(team), null)
    } finally {
      releaseLease(team, 'sync-owner')
    }
    assert.equal(runRetention(team, NOW).deleted, 1)
  })

  test('a case holding the newest event row waits for the next run (rowid reuse)', () => {
    const team = 't-ret-rowid'
    setupTeam(team)
    const c = addCase(team, 'done', daysAgo(400))
    insertEvents(team, c, [{ kind: 'note_added', actorType: 'user', data: {} }], daysAgo(400))
    assert.equal(runRetention(team, NOW).deleted, 0)
    assert.equal(caseExists(c), true)
    touchNewestEvent(team)
    assert.equal(runRetention(team, new Date(NOW.getTime() + DAY)).deleted, 1)
  })

  test('uses the team setting and clamps doneCaseDays to 30–3650', () => {
    assert.equal(mergeSettings({ retention: { doneCaseDays: 5 } }).retention.doneCaseDays, 30)
    assert.equal(mergeSettings({ retention: { doneCaseDays: 99_999 } }).retention.doneCaseDays, 3650)
    assert.equal(mergeSettings({}).retention.doneCaseDays, 365)
    const team = 't-ret-short'
    setupTeam(team, 5) // clamped to 30
    const c31 = addCase(team, 'done', daysAgo(31))
    const c29 = addCase(team, 'done', daysAgo(29))
    touchNewestEvent(team)
    assert.equal(runRetention(team, NOW).deleted, 1)
    assert.equal(caseExists(c31), false)
    assert.equal(caseExists(c29), true)
  })
})
