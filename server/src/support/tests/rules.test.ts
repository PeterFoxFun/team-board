import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyAzureState, applyExternalUpdate, applyInboundMail, caseFromInquiry, caseFromQueueItem, classifyConversation,
  isTeamOwned, laneForAzureState, type RuleContext,
} from '../rules'
import { DEFAULT_SETTINGS, DEMO_PRESET, deepMerge } from '../settings'
import type { ExternalRequestSummary } from '../adapters/adapter'
import type { SupportCase } from '../types'

const cfg = deepMerge(DEFAULT_SETTINGS, DEMO_PRESET)
const ctx: RuleContext = { cfg, now: '2026-11-27T08:00:00.000Z' }
const TEAM = { name: 'Team Phoenix', email: 'team-phoenix@firma.ch' }
const NINA = { name: 'Nina Weber', email: 'nina.weber@firma.ch' }

const req = (over: Partial<ExternalRequestSummary> = {}): ExternalRequestSummary => ({
  externalId: '1', displayId: '1', subject: 'Test', status: 'Open', priority: 'Normal', groupName: 'Entwicklung Team Phoenix',
  technician: TEAM, requester: { name: 'Kunde', org: 'Firma AG' }, createdAt: '2026-11-27T06:00:00.000Z', updatedAt: '2026-11-27T07:00:00.000Z',
  hasAttachments: false, fields: { udf_sline_1201: '12.2.4' }, ...over,
})

function asCase(r: ExternalRequestSummary, over: Partial<SupportCase> = {}): SupportCase {
  const draft = caseFromQueueItem(r, ctx, { system: 'mock' }).create!
  return { ...draft, id: 'c1', createdAt: ctx.now, updatedAt: ctx.now, ...over }
}

describe('R1 – new request in the team queue', () => {
  test('creates a bug in lane new with mirrored fields', () => {
    const res = caseFromQueueItem(req(), ctx, { system: 'mock', firstTechnician: NINA })
    assert.equal(res.create?.type, 'bug')
    assert.equal(res.create?.lane, 'new')
    assert.equal(res.create?.softwareVersion, '12.2.4')
    assert.equal(res.create?.accountName, 'Firma AG')
    assert.equal(res.create?.firstTechnicianName, 'Nina Weber')
    assert.equal(res.create?.inTeamQueue, true)
    assert.deepEqual(res.events.map((e) => e.kind), ['case_created'])
  })

  test('"waiting for feature" → feature monitoring in lane in_development', () => {
    const res = caseFromQueueItem(req({ status: 'Warten auf Feature' }), ctx, { system: 'mock' })
    assert.equal(res.create?.type, 'feature')
    assert.equal(res.create?.lane, 'in_development')
  })

  test('acute priority is suggested (with event), normal priority is not', () => {
    const acute = caseFromQueueItem(req({ priority: 'Hoch' }), ctx, { system: 'mock' })
    assert.equal(acute.create?.isAcute, true)
    assert.ok(acute.events.some((e) => e.kind === 'acute_set'))
    assert.equal(caseFromQueueItem(req(), ctx, { system: 'mock' }).create?.isAcute, false)
  })

  test('already closed requests start as done (history import)', () => {
    assert.equal(caseFromQueueItem(req({ status: 'Geschlossen' }), ctx, { system: 'mock' }).create?.lane, 'done')
  })

  test('team ownership: group or team account', () => {
    assert.equal(isTeamOwned({ groupName: 'Entwicklung Team Phoenix' }, cfg), true)
    assert.equal(isTeamOwned({ groupName: 'Entwicklung', technician: TEAM }, cfg), true)
    assert.equal(isTeamOwned({ groupName: '1st Level Support', technician: NINA }, cfg), false)
  })
})

describe('R2 – inquiry', () => {
  test('creates an inquiry in lane new that is not in the team queue', () => {
    const res = caseFromInquiry(req({ groupName: '1st Level Support', technician: NINA }), ctx, { system: 'mock', source: 'inquiry_scan', signal: 'c-1' })
    assert.equal(res.create?.type, 'inquiry')
    assert.equal(res.create?.lane, 'new')
    assert.equal(res.create?.inTeamQueue, false)
    assert.equal(res.events[0].data.source, 'inquiry_scan')
  })
})

describe('R3 – inbound mail', () => {
  test('waiting_external → us with "reopened"', () => {
    const res = applyInboundMail({ lane: 'waiting_external' }, { from: NINA, role: 'support', at: ctx.now, conversationId: 'x' }, ctx)
    assert.equal(res.patch?.lane, 'us')
    assert.deepEqual(res.events.map((e) => e.kind), ['inbound_mail', 'reopened', 'lane_changed'])
  })

  test('done → us as well', () => {
    assert.equal(applyInboundMail({ lane: 'done' }, { from: NINA, role: 'customer', at: ctx.now, conversationId: 'x' }, ctx).patch?.lane, 'us')
  })

  test('in development: only the "new reply" marker, no lane change', () => {
    const res = applyInboundMail({ lane: 'in_development' }, { from: NINA, role: 'support', at: ctx.now, conversationId: 'x' }, ctx)
    assert.equal(res.patch?.lane, undefined)
    assert.equal(res.patch?.lastInboundFrom, 'Nina Weber')
    assert.deepEqual(res.events.map((e) => e.kind), ['inbound_mail'])
  })

  test('our own mails and notifications are no answers', () => {
    assert.equal(classifyConversation({ direction: 'in', from: { name: 'Team', email: 'team-phoenix@firma.ch' } }, cfg), 'own')
    assert.equal(classifyConversation({ direction: 'system', from: { name: 'SD', email: 'support@firma.ch' } }, cfg), 'system')
    assert.equal(classifyConversation({ direction: 'in', from: NINA }, cfg), 'support')
    assert.equal(classifyConversation({ direction: 'in', from: { name: 'K', email: 'k@kunde.ch' } }, cfg), 'customer')
  })
})

describe('R8 – request leaves the team', () => {
  test('bug: hint event, lane stays', () => {
    const c = asCase(req())
    const res = applyExternalUpdate(c, req({ groupName: '1st Level Support', technician: NINA }), ctx)
    assert.ok(res.events.some((e) => e.kind === 'left_team_queue' && e.data.now === 'Nina Weber'))
    assert.equal(res.patch?.inTeamQueue, false)
    assert.equal(res.patch?.lane, undefined)
  })

  test('returned by the board → done', () => {
    const c = asCase(req(), { returnedByBoardAt: ctx.now, lane: 'ready_to_return' })
    assert.equal(applyExternalUpdate(c, req({ groupName: '1st Level Support', technician: NINA }), ctx).patch?.lane, 'done')
  })

  test('inquiries never trigger R8', () => {
    const c = asCase(req(), { type: 'inquiry' })
    assert.ok(!applyExternalUpdate(c, req({ groupName: '1st Level Support', technician: NINA }), ctx).events.some((e) => e.kind === 'left_team_queue'))
  })

  test('unchanged request → no events', () => {
    const c = asCase(req())
    assert.deepEqual(applyExternalUpdate(c, req(), ctx).events, [])
  })
})

describe('R9 – closed in the support system', () => {
  test('closed → done', () => {
    const res = applyExternalUpdate(asCase(req(), { lane: 'us' }), req({ status: 'Closed' }), ctx)
    assert.equal(res.patch?.lane, 'done')
    assert.ok(res.events.some((e) => e.kind === 'external_status_changed'))
  })

  test('other status change → no lane change', () => {
    assert.equal(applyExternalUpdate(asCase(req(), { lane: 'us' }), req({ status: 'Warten auf Entwicklung' }), ctx).patch?.lane, undefined)
  })
})

describe('R5 – Azure state', () => {
  const released = new Set(['12.2.5'])
  test('state mapping', () => {
    assert.equal(laneForAzureState('Active', cfg), 'in_development')
    assert.equal(laneForAzureState('resolved', cfg), 'waiting_release')
    assert.equal(laneForAzureState('Removed', cfg), null)
  })

  test('Resolved → waiting_release, with state-changed event', () => {
    const res = applyAzureState({ lane: 'in_development' }, { id: '4711', from: 'Active', to: 'Resolved' }, ctx, released)
    assert.equal(res.patch?.lane, 'waiting_release')
    assert.deepEqual(res.events.map((e) => e.kind), ['azure_state_changed', 'lane_changed'])
  })

  test('resolved and the committed version is already released → ready_to_return', () => {
    const res = applyAzureState({ lane: 'in_development', commitment: { version: '12.2.5', dateMoved: false } }, { id: '1', to: 'Resolved' }, ctx, released)
    assert.equal(res.patch?.lane, 'ready_to_return')
  })

  test('done and ready_to_return are never moved back', () => {
    assert.equal(applyAzureState({ lane: 'done' }, { id: '1', to: 'Active' }, ctx, released).patch, undefined)
    assert.equal(applyAzureState({ lane: 'ready_to_return' }, { id: '1', to: 'Active' }, ctx, released).patch, undefined)
  })

  test('linking an active bug to a new case → in_development', () => {
    assert.equal(applyAzureState({ lane: 'new' }, { id: '1', to: 'New' }, ctx, released).patch?.lane, 'in_development')
  })
})
