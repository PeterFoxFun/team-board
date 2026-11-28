import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { evaluateChecklist, missingPrerequisites } from '../playbooks'
import { DEFAULT_SETTINGS } from '../settings'
import type { SupportCase } from '../types'

type C = Parameters<typeof evaluateChecklist>[0]
const base: C = {
  type: 'bug', lane: 'us', externalStatus: 'Open', commitment: undefined, privateHotfixReadyAt: undefined, checklist: {},
  isAcute: false, isViewerTopic: false, needsCustomerDocument: false, isPrivateHotfix: false,
}
const ctx = { cfg: DEFAULT_SETTINGS, events: [], links: [] }

describe('playbook evaluation', () => {
  test('bug without anything: first step is current, conditional steps are hidden', () => {
    const r = evaluateChecklist(base, ctx)
    assert.equal(r.currentStepKey, 'read')
    assert.ok(!r.steps.some((s) => s.key === 'acute_escalation' || s.key === 'viewer_consent'))
    assert.equal(r.progress.total, 8) // without optional/info/conditional steps
  })

  test('acute adds the SM/PO step (9 steps as in the mockup)', () => {
    assert.equal(evaluateChecklist({ ...base, isAcute: true }, ctx).progress.total, 9)
  })

  test('manual ticks count and move the current step', () => {
    const r = evaluateChecklist({ ...base, checklist: { read: { done: true, by: 'Anna', at: '2026-11-26T09:00:00Z' } } }, ctx)
    assert.equal(r.progress.done, 1)
    assert.equal(r.currentStepKey, 'prerequisites')
    assert.equal(r.steps[0].by, 'Anna')
  })

  test('all sub-checks ticked → prerequisites done', () => {
    const checks = { version_known: true, current_version_tested: true, reproduced_by_support: true }
    const r = evaluateChecklist({ ...base, checklist: { read: { done: true }, prerequisites: { done: false, checks } } }, ctx)
    assert.equal(r.steps.find((s) => s.key === 'prerequisites')?.done, true)
  })

  test('linked Azure bug completes "create bug" automatically, with source', () => {
    const r = evaluateChecklist(base, { ...ctx, links: [{ kind: 'azure_workitem', ref: '4711', state: 'Active' }] })
    const step = r.steps.find((s) => s.key === 'azure_bug')!
    assert.equal(step.done, true)
    assert.equal(step.auto, true)
    assert.deepEqual(step.source, { kind: 'azure_linked', ref: '4711' })
  })

  test('status "waiting for development" in SDP completes the status step', () => {
    const r = evaluateChecklist({ ...base, externalStatus: 'Warten auf Entwicklung' }, ctx)
    assert.equal(r.steps.find((s) => s.key === 'sdp_status_waiting')?.done, true)
  })

  test('commitment communicated completes "inform support"', () => {
    const c = { ...base, commitment: { version: '12.3', communicatedAt: '2026-11-21T08:00:00Z', dateMoved: false } as SupportCase['commitment'] }
    assert.equal(evaluateChecklist(c, ctx).steps.find((s) => s.key === 'inform_support')?.done, true)
  })

  test('inquiry: answer via sent mail; info step has no checkbox', () => {
    const inq = { ...base, type: 'inquiry' as const }
    const r = evaluateChecklist(inq, { ...ctx, events: [{ kind: 'mail_sent', data: { templateKey: 'inquiry_answer' } }] })
    assert.equal(r.steps.find((s) => s.key === 'answer')?.done, true)
    assert.equal(r.steps.find((s) => s.key === 'keep_owner')?.done, false)
    assert.equal(r.steps.find((s) => s.key === 'keep_owner')?.kind, 'info')
    assert.equal(r.readyForDone, true)
  })

  test('missing prerequisites list the unticked checks', () => {
    assert.equal(missingPrerequisites({ ...base, checklist: { prerequisites: { done: false, checks: { version_known: true } } } }).length, 2)
  })
})
