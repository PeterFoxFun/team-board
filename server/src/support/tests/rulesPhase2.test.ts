// Rules of phase 2: R2 (known ticket), R4 (mail sent), R10 (private hotfix), commitments.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  applyCommitmentInput, applyInquirySignal, applyMailSent, applyPrivateHotfixReady, markCommitmentCommunicated,
} from '../rules'
import { DEFAULT_SETTINGS } from '../settings'
import type { ExternalRequestSummary } from '../adapters/adapter'

const now = '2026-11-27T09:00:00.000Z'
const ctx = { cfg: DEFAULT_SETTINGS, now }
const actor = { actorName: 'Anna Müller', userId: 'u1' }
const request: ExternalRequestSummary = { externalId: '12401', displayId: '12401', subject: 'Option X', hasAttachments: false, fields: {} }
const kinds = (r: { events: Array<{ kind: string }> }) => r.events.map((e) => e.kind)

describe('R2 – inquiry signal', () => {
  test('unknown ticket → new inquiry case in lane new', () => {
    const r = applyInquirySignal(null, request, ctx, { system: 'mock', source: 'marker' })
    assert.equal(r.create?.type, 'inquiry')
    assert.equal(r.create?.lane, 'new')
    assert.equal(r.create?.source, 'marker')
  })
  test('open case: duplicate signal changes nothing', () => {
    assert.deepEqual(applyInquirySignal({ lane: 'us', type: 'inquiry' }, request, ctx, { system: 'mock', source: 'marker' }), { events: [] })
  })
  test('closed inquiry is opened again in lane new', () => {
    const r = applyInquirySignal({ lane: 'done', type: 'inquiry' }, request, ctx, { system: 'mock', source: 'marker' })
    assert.equal(r.patch?.lane, 'new')
    assert.deepEqual(kinds(r), ['reopened', 'lane_changed'])
  })
  test('closed bug stays closed (not an inquiry)', () => {
    assert.deepEqual(applyInquirySignal({ lane: 'done', type: 'bug' }, request, ctx, { system: 'mock', source: 'marker' }).events, [])
  })
})

describe('R4 – mail sent through the board', () => {
  const mail = { channel: 'outlook' as const, templateKey: 'inquiry_answer', laneAfter: 'done' as const, communicatesCommitment: false, display: { to: ['Nina Weber'] } }
  test('lane from the dialog + mail_sent event with display data', () => {
    const r = applyMailSent({ lane: 'us' }, mail, actor, now)
    assert.equal(r.patch?.lane, 'done')
    assert.equal(r.patch?.closedAt, now)
    assert.deepEqual(kinds(r), ['mail_sent', 'lane_changed'])
    assert.equal(r.events[0].data.templateKey, 'inquiry_answer')
    assert.equal(r.events[1].data.rule, 'R4')
    assert.equal(r.events[1].actorType, 'user')
  })
  test('laneAfter null keeps the lane', () => {
    const r = applyMailSent({ lane: 'us' }, { ...mail, laneAfter: null }, actor, now)
    assert.equal(r.patch?.lane, undefined)
    assert.deepEqual(kinds(r), ['mail_sent'])
  })
  test('commitment template marks the commitment as communicated', () => {
    const r = applyMailSent({ lane: 'us', commitment: { version: '12.3', date: '2026-12-15', dateMoved: false } }, { ...mail, communicatesCommitment: true, laneAfter: 'in_development' }, actor, now)
    assert.equal(r.patch?.commitment?.communicatedAt, now)
    assert.ok(kinds(r).includes('commitment_communicated'))
  })
})

describe('R10 – private hotfix ready', () => {
  test('private hotfix → ready_to_return', () => {
    const r = applyPrivateHotfixReady({ lane: 'in_development', isPrivateHotfix: true }, actor, now)
    assert.equal(r.patch?.lane, 'ready_to_return')
    assert.equal(r.patch?.privateHotfixReadyAt, now)
    assert.deepEqual(kinds(r), ['private_hotfix_ready', 'lane_changed'])
  })
  test('no private hotfix → nothing', () => {
    assert.deepEqual(applyPrivateHotfixReady({ lane: 'in_development', isPrivateHotfix: false }, actor, now), { events: [] })
  })
  test('already reported → nothing', () => {
    assert.deepEqual(applyPrivateHotfixReady({ lane: 'ready_to_return', isPrivateHotfix: true, privateHotfixReadyAt: now }, actor, now).events, [])
  })
})

describe('commitments', () => {
  test('new commitment, optionally communicated right away', () => {
    const r = applyCommitmentInput({}, { version: '12.3', date: '2026-12-15', communicated: true }, actor, now)
    assert.deepEqual(r.patch?.commitment, { version: '12.3', date: '2026-12-15', communicatedAt: now, communicatedBy: 'Anna Müller', dateMoved: false })
    assert.deepEqual(kinds(r), ['commitment_set', 'commitment_communicated'])
  })
  test('changing a communicated commitment → date moved (template date_changed is proposed)', () => {
    const prev = { version: '12.3', date: '2026-12-15', communicatedAt: '2026-11-20T10:00:00Z', communicatedBy: 'Max', dateMoved: false }
    const r = applyCommitmentInput({ commitment: prev }, { version: '12.3', date: '2026-12-22' }, actor, now)
    assert.equal(r.patch?.commitment?.dateMoved, true)
    assert.equal(r.patch?.commitment?.communicatedAt, prev.communicatedAt)
    const moved = r.events.find((e) => e.kind === 'commitment_date_moved')!
    assert.deepEqual(moved.data, { version: '12.3', date: '2026-12-22', oldVersion: '12.3', oldDate: '2026-12-15' })
  })
  test('changing a commitment that was not communicated yet is no "date moved"', () => {
    const r = applyCommitmentInput({ commitment: { version: '12.3', date: '2026-12-15', dateMoved: false } }, { version: '12.4' }, actor, now)
    assert.equal(r.patch?.commitment?.dateMoved, false)
    assert.deepEqual(kinds(r), ['commitment_set'])
  })
  test('unchanged input → no events', () => {
    const cm = { version: '12.3', date: '2026-12-15', dateMoved: false }
    assert.deepEqual(applyCommitmentInput({ commitment: cm }, { version: '12.3', date: '2026-12-15' }, actor, now), { events: [] })
  })
  test('clearing', () => {
    const r = applyCommitmentInput({ commitment: { version: '12.3', dateMoved: false } }, null, actor, now)
    assert.ok('commitment' in r.patch! && r.patch!.commitment === undefined)
  })
  test('communicating again resets "date moved"', () => {
    const r = markCommitmentCommunicated({ commitment: { version: '12.3', date: '2026-12-22', communicatedAt: 'x', dateMoved: true } }, actor, now)
    assert.equal(r.patch?.commitment?.dateMoved, false)
    assert.equal(r.patch?.commitment?.communicatedAt, now)
  })
})
