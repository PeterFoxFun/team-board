// Integration test: synchronisation against the mock adapter with a temporary database.
// Checks the acceptance list of phase 1 (07_UMSETZUNGSPLAN.md) automatically.
import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import crypto from 'crypto'
import { dbRun } from '../../db'
import { ensureSupportSchema } from '../schema'
import { getMockState, resetMockState, simulate } from '../adapters/mock/mockAdapter'
import {
  findCaseByDisplayId, getSyncState, linksForTeam, listCaseEvents, listCases, listLinks, listReleases, markRead,
  saveTeamSettings, unreadByCase,
} from '../repo'
import { detectForCase, runTeam } from '../sync'
import { evaluateChecklist } from '../playbooks'
import { getDutyInfo } from '../dutyService'
import { DEFAULT_SETTINGS, DEMO_PRESET, deepMerge, mergeSettings } from '../settings'
import { addDaysISO, localDateISO } from '../time'
import type { Lane } from '../types'

const uid = () => crypto.randomUUID()

function setupTeam(dataset: 'spec' | 'extended') {
  const teamId = uid()
  dbRun('INSERT INTO teams (id, name, description, createdAt) VALUES (?, ?, ?, ?)', [teamId, `T-${dataset}`, '', new Date().toISOString()])
  const members: Record<string, string> = {}
  for (const name of ['Anna Müller', 'Max Berger', 'Sarah Koch', 'David Fischer']) {
    const id = uid()
    members[name] = id
    dbRun('INSERT INTO members (id, name, email, role, avatarColor, joinedAt, isActive, teamId) VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
      [id, name, `${name.split(' ')[0].toLowerCase()}@team.de`, '["Developer"]', '#6366f1', '2023-01-01', teamId])
  }
  const today = localDateISO()
  const add = (memberId: string, start: string, end: string) => dbRun(
    'INSERT INTO assignments (id, type, memberId, sprintId, startDate, endDate, notes, isAutoSuggested, teamId) VALUES (?, ?, ?, NULL, ?, ?, ?, 0, ?)',
    [uid(), 'Support-Dienst', memberId, start, end, '', teamId])
  add(members['Anna Müller'], addDaysISO(today, -5), addDaysISO(today, 8))
  add(members['David Fischer'], addDaysISO(today, -19), addDaysISO(today, -6))
  const cfg = mergeSettings(deepMerge(deepMerge(DEFAULT_SETTINGS, DEMO_PRESET), { connection: { mockDataset: dataset } }))
  saveTeamSettings(teamId, cfg, 'test')
  resetMockState(teamId)
  return { teamId, cfg, members }
}

const lanes = (teamId: string) => {
  const counts: Partial<Record<Lane, number>> = {}
  for (const c of listCases(teamId, 'mock', { doneDays: null })) counts[c.lane] = (counts[c.lane] ?? 0) + 1
  return counts
}
const lane = (teamId: string, id: string) => findCaseByDisplayId(teamId, 'mock', id)?.lane

before(() => ensureSupportSchema())

describe('sync – acceptance phase 1 (spec data set)', () => {
  let team: ReturnType<typeof setupTeam>

  before(async () => {
    team = setupTeam('spec')
    const r = await runTeam(team.teamId, { reason: 'test' })
    assert.equal(r.ok, true, r.error)
  })

  test('exactly the expected cases, in the expected lanes', () => {
    const t = team.teamId
    const ids = listCases(t, 'mock', { doneDays: null }).map((c) => c.displayId).sort()
    assert.deepEqual(ids, ['12102', '12177', '12290', '12345', '12355', '12388', '12401', '12410'])
    const c12388 = findCaseByDisplayId(t, 'mock', '12388')!
    assert.deepEqual([c12388.lane, c12388.type, c12388.isAcute], ['new', 'bug', true])
    assert.deepEqual([lane(t, '12401'), findCaseByDisplayId(t, 'mock', '12401')?.type], ['new', 'inquiry'])
    assert.deepEqual([lane(t, '12355'), findCaseByDisplayId(t, 'mock', '12355')?.isViewerTopic], ['us', true])
    assert.equal(lane(t, '12410'), 'waiting_external')
    assert.deepEqual([lane(t, '12345'), findCaseByDisplayId(t, 'mock', '12345')?.commitment?.version], ['in_development', '12.3'])
    assert.deepEqual([lane(t, '12290'), findCaseByDisplayId(t, 'mock', '12290')?.type], ['in_development', 'feature'])
    assert.deepEqual([lane(t, '12177'), findCaseByDisplayId(t, 'mock', '12177')?.commitment?.version], ['waiting_release', '12.2.6'])
    assert.equal(lane(t, '12102'), 'done')
  })

  test('lane strip: new 2 · us 1 · waiting 1 · in development 2 · waiting for release 1 · ready 0', () => {
    const c = lanes(team.teamId)
    assert.deepEqual([c.new, c.us, c.waiting_external, c.in_development, c.waiting_release, c.ready_to_return ?? 0], [2, 1, 1, 2, 1, 0])
  })

  test('demo seed: releases, commitment date from the calendar, support member mapped by name', () => {
    assert.deepEqual(listReleases(team.teamId).map((r) => r.version), ['12.2.5', '12.2.6', '12.3', '12.4'])
    const c = findCaseByDisplayId(team.teamId, 'mock', '12345')!
    assert.ok(c.commitment?.date)
    assert.deepEqual(c.supportMemberIds, [team.members['Max Berger']])
    assert.equal(c.checklist.azure_bug?.done, true)
  })

  test('Azure bugs of the fixtures are linked automatically', () => {
    const refs = linksForTeam(team.teamId, 'azure_workitem').map((l) => l.ref).sort()
    assert.deepEqual(refs, ['4650', '4711', '4802'])
  })

  test('"new for you": only the two new cases; imported history does not count', () => {
    const unread = unreadByCase(team.teamId, 'user-1')
    const ids = [...unread.keys()].map((id) => listCases(team.teamId, 'mock', { doneDays: null }).find((c) => c.id === id)?.displayId).sort()
    assert.deepEqual(ids, ['12388', '12401'])
  })

  test('inbound_reply:12410 → us, unread with a new answer; our earlier mail did not count', async () => {
    simulate(getMockState(team.teamId, 'spec'), 'inbound_reply:12410')
    assert.equal((await runTeam(team.teamId)).ok, true)
    const c = findCaseByDisplayId(team.teamId, 'mock', '12410')!
    assert.equal(c.lane, 'us')
    assert.equal(c.lastInboundFrom, 'Lukas Brunner')
    const inbound = listCaseEvents(team.teamId, c.id).filter((e) => e.kind === 'inbound_mail')
    assert.equal(inbound.length, 1)
    assert.equal(inbound[0].data.fromRole, 'support')
    assert.equal(unreadByCase(team.teamId, 'user-1').get(c.id)?.inbound, 1)
  })

  test('opening the case marks it read for this user only', () => {
    const c = findCaseByDisplayId(team.teamId, 'mock', '12410')!
    markRead('user-1', c.id, new Date(Date.now() + 1000).toISOString())
    assert.equal(unreadByCase(team.teamId, 'user-1').has(c.id), false)
    assert.equal(unreadByCase(team.teamId, 'user-2').has(c.id), true)
  })

  test('azure_create:12388 + "search now" → linked, checklist step done automatically (with source)', async () => {
    simulate(getMockState(team.teamId, 'spec'), 'azure_create:12388')
    const c = findCaseByDisplayId(team.teamId, 'mock', '12388')!
    assert.equal(await detectForCase(team.teamId, c, team.cfg), 1)
    const links = listLinks(c.id)
    assert.equal(links.length, 1)
    const checklist = evaluateChecklist(findCaseByDisplayId(team.teamId, 'mock', '12388')!, { cfg: team.cfg, events: listCaseEvents(team.teamId, c.id), links })
    const step = checklist.steps.find((s) => s.key === 'azure_bug')!
    assert.equal(step.done && step.auto, true)
    assert.equal(step.source?.ref, links[0].ref)
  })

  test('azure_resolved:4711 → #12345 waits for release', async () => {
    simulate(getMockState(team.teamId, 'spec'), 'azure_resolved:4711')
    assert.equal((await runTeam(team.teamId, { forceAzure: true })).ok, true)
    assert.equal(lane(team.teamId, '12345'), 'waiting_release')
  })

  test('reassign_away:12355 → "no longer with us (now: Nina Weber)"', async () => {
    simulate(getMockState(team.teamId, 'spec'), 'reassign_away:12355')
    assert.equal((await runTeam(team.teamId, { reconcile: true })).ok, true)
    const c = findCaseByDisplayId(team.teamId, 'mock', '12355')!
    assert.equal(c.inTeamQueue, false)
    assert.equal(c.technicianName, 'Nina Weber')
    assert.ok(listCaseEvents(team.teamId, c.id).some((e) => e.kind === 'left_team_queue' && e.data.now === 'Nina Weber'))
    assert.equal(c.lane, 'us') // only a hint – the board did not return it itself
  })

  test('new_queue_request → #12420 appears as a new case', async () => {
    simulate(getMockState(team.teamId, 'spec'), 'new_queue_request')
    assert.equal((await runTeam(team.teamId)).ok, true)
    assert.equal(lane(team.teamId, '12420'), 'new')
  })

  test('sync error: run fails, state shows the error, cases stay', async () => {
    const before = listCases(team.teamId, 'mock', { doneDays: null }).length
    simulate(getMockState(team.teamId, 'spec'), 'sync_error_on')
    const r = await runTeam(team.teamId)
    assert.equal(r.ok, false)
    assert.match(getSyncState(team.teamId, 'all')?.error ?? '', /unreachable/)
    assert.equal(listCases(team.teamId, 'mock', { doneDays: null }).length, before)
    simulate(getMockState(team.teamId, 'spec'), 'sync_error_off')
    assert.equal((await runTeam(team.teamId)).ok, true)
    assert.equal(getSyncState(team.teamId, 'all')?.error, undefined)
  })

  test('duty: Anna on duty, David as automatic deputy', () => {
    const d = getDutyInfo(team.teamId, team.cfg)
    assert.equal(d.current?.name, 'Anna Müller')
    assert.deepEqual([d.deputy?.name, d.deputy?.auto], ['David Fischer', true])
  })
})

describe('sync – extended demo data set', () => {
  test('all columns are filled, including "ready to return"', async () => {
    const team = setupTeam('extended')
    assert.equal((await runTeam(team.teamId)).ok, true)
    const c = lanes(team.teamId)
    assert.deepEqual(
      [c.new, c.us, c.waiting_external, c.in_development, c.waiting_release, c.ready_to_return, c.done],
      [4, 2, 2, 3, 3, 1, 3],
    )
    assert.equal(lane(team.teamId, '12233'), 'ready_to_return')
    assert.equal(lane(team.teamId, '12422'), 'new') // found through the team account
  })
})
