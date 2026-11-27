import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { MockAdapter, getMockState, resetMockState } from '../adapters/mock/mockAdapter'
import { DEFAULT_SETTINGS, DEMO_PRESET, deepMerge } from '../settings'

const cfg = deepMerge(DEFAULT_SETTINGS, DEMO_PRESET)
const queue = {
  groupNames: cfg.queue.groupNames,
  teamAccount: cfg.queue.teamAccount,
  closedStatuses: cfg.queue.closedStatuses,
}
const ANCHOR = Date.parse('2026-11-27T08:00:00+01:00')

function adapter(dataset: 'spec' | 'extended', team = `t-${dataset}`, now = ANCHOR) {
  resetMockState(team)
  return new MockAdapter(getMockState(team, dataset, now))
}

describe('mock adapter', () => {
  test('test connection counts the 7 requests of the team group (spec data)', async () => {
    const r = await adapter('spec').testConnection(queue)
    assert.equal(r.ok, true)
    assert.equal(r.code, 'connected')
    assert.equal(r.details?.count, 7)
    assert.equal(r.details?.sample?.[0].displayId, '12388') // most recently updated first
  })

  test('queue (open only) contains the team requests but not the 1st-level ones', async () => {
    const ids = (await adapter('spec').listQueue(queue)).map((r) => r.displayId).sort()
    assert.deepEqual(ids, ['12177', '12290', '12345', '12355', '12388', '12410'])
  })

  test('queue with includeClosed also returns #12102', async () => {
    const ids = (await adapter('spec').listQueue({ ...queue, includeClosed: true })).map((r) => r.displayId)
    assert.ok(ids.includes('12102'))
    assert.ok(!ids.includes('12415') && !ids.includes('12416') && !ids.includes('12401'))
  })

  test('the extended data set adds the demo tickets, incl. one found via the team account', async () => {
    const ids = (await adapter('extended').listQueue({ ...queue, includeClosed: true })).map((r) => r.displayId)
    assert.ok(ids.includes('12233') && ids.includes('12302') && ids.includes('12422'))
    assert.equal(ids.length, 7 + 8)
  })

  test('times are shifted by (now − anchor)', async () => {
    const shifted = adapter('spec', 'shift', ANCHOR + 3 * 86_400_000)
    const r = await shifted.getRequest('12388')
    assert.equal(r.createdAt, new Date(Date.parse('2026-11-27T04:30:00.000Z') + 3 * 86_400_000).toISOString())
  })

  test('updatedSince filters', async () => {
    const list = await adapter('spec').listQueue({ ...queue, updatedSince: '2026-11-26T00:00:00.000Z' })
    assert.deepEqual(list.map((r) => r.displayId).sort(), ['12355', '12388'])
  })

  test('getRequest, findByDisplayId and conversations', async () => {
    const a = adapter('spec')
    assert.equal((await a.getRequest('12401')).conversationCount, 1)
    assert.equal((await a.findByDisplayId('12410'))?.subject, 'Volltextsuche findet Begriffe mit Umlauten nicht')
    assert.equal(await a.findByDisplayId('99999'), null)
    await assert.rejects(a.getRequest('99999'), { code: 'not_found' })
    const convs = await a.getConversations('12410', { metadataOnly: true })
    assert.equal(convs.length, 2)
    assert.equal(convs[1].from?.email, 'team-phoenix@firma.ch')
    assert.equal(convs[1].bodyText, undefined)
  })

  test('meeting report: created in the period, filtered by status and excluded groups', async () => {
    const a = adapter('spec')
    const filter = { statuses: ['Open', 'In Bearbeitung'], excludedGroups: [], excludedFieldValues: [] }
    const ids = (await a.listCreatedBetween({ from: '2026-11-26T09:47:00.000Z', to: '2026-11-27T07:00:00.000Z', filter })).map((r) => r.displayId).sort()
    assert.deepEqual(ids, ['12388', '12401', '12415', '12416'])
    const noFirst = await a.listCreatedBetween({ from: '2026-11-26T09:47:00.000Z', to: '2026-11-27T07:00:00.000Z', filter: { ...filter, excludedGroups: ['1st Level Support'] } })
    assert.deepEqual(noFirst.map((r) => r.displayId), ['12388'])
  })

  test('a simulated outage makes every call fail like a network error', async () => {
    const team = 'fail'
    resetMockState(team)
    const state = getMockState(team, 'spec', ANCHOR)
    state.failing = true
    const a = new MockAdapter(state)
    await assert.rejects(a.listQueue(queue), { code: 'unreachable' })
    assert.equal((await a.testConnection(queue)).ok, false)
  })

  test('deep links point to a non-resolving demo host', () => {
    assert.match(adapter('spec').requestUrl('12388'), /^https:\/\/servicedesk\.example\.invalid\//)
  })
})
