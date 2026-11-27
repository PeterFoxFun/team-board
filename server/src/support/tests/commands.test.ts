// Commands in guided mode (acceptance phase 2) + diagnosis + marker source + commitment "date moved".
import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { getMockState, simulate } from '../adapters/mock/mockAdapter'
import { createAdapter } from '../adapters/registry'
import { diagnoseRaw } from '../adapters/sdp/sdpDiagnose'
import { commandApplies, getCommand } from '../commands'
import { executeCommand, previewCommand } from '../commandService'
import { findCaseByDisplayId, listCaseEvents, listOutbox, saveTeamSettings, updateCase } from '../repo'
import { applyCommitmentInput } from '../rules'
import { deepMerge, mergeSettings } from '../settings'
import { ensureSupportSchema } from '../schema'
import { runTeam } from '../sync'
import { setupTeam, type TestTeam } from './teamSetup'

const env = { writeEnabled: false, canWrite: true }

describe('commands – guided mode (mock)', () => {
  let team: TestTeam
  const user = () => ({ userId: team.users['Anna Müller'], name: 'Anna Müller' })
  const caseOf = (id: string) => findCaseByDisplayId(team.teamId, 'mock', id)!

  before(async () => {
    ensureSupportSchema()
    team = setupTeam()
    assert.equal((await runTeam(team.teamId, { reason: 'test' })).ok, true)
  })

  test('#12388 "bug registered": guided steps with SDP link and copy values', async () => {
    const def = getCommand('mark_waiting_for_dev')!
    const c = caseOf('12388')
    assert.equal(commandApplies(def, c, team.cfg), true)
    const p = await previewCommand(team.teamId, c, team.cfg, user(), def, { commitment: { version: '12.3', date: '2026-12-15' } }, env)
    assert.equal(p.mode, 'manual')
    assert.equal(p.reasonIfManual, 'write_disabled')
    const status = p.steps.find((s) => s.key === 'status')!
    assert.equal(status.mode, 'manual')
    assert.equal(status.after, 'Warten auf Entwicklung')
    assert.equal(status.copyValue, 'Warten auf Entwicklung')
    assert.match(status.deepLink ?? '', /woID=12388/)
    const mail = p.steps.find((s) => s.key === 'mail')!
    assert.equal(mail.mode, 'manual') // team case → "from the support system", guided
    assert.equal(mail.mail?.channel, 'system')
    assert.ok(mail.copyValue?.includes('12.3'))
    assert.ok(mail.copyValue?.startsWith('Hallo Nina'), 'team case: the supporter is the first technician, not the team account')
    assert.deepEqual(mail.mail?.to, ['Nina Weber'])
  })

  test('without confirmed steps nothing happens', async () => {
    const r = await executeCommand(team.teamId, caseOf('12388'), team.cfg, user(), getCommand('mark_waiting_for_dev')!, { confirmedSteps: ['status'], overrides: {} }, env)
    assert.equal(r.ok, false)
    assert.equal(!r.ok && r.code, 'steps_unconfirmed')
    assert.equal(caseOf('12388').lane, 'new')
  })

  test('"all steps done" → lane in development, commitment communicated, checklist via events', async () => {
    const r = await executeCommand(team.teamId, caseOf('12388'), team.cfg, user(), getCommand('mark_waiting_for_dev')!, {
      confirmedSteps: ['status', 'mail'], overrides: { commitment: { version: '12.3', date: '2026-12-15' } }, confirmPlaceholders: true,
    }, env)
    assert.equal(r.ok, true, JSON.stringify(r))
    const c = caseOf('12388')
    assert.equal(c.lane, 'in_development')
    assert.equal(c.commitment?.version, '12.3')
    assert.ok(c.commitment?.communicatedAt)
    const kinds = listCaseEvents(team.teamId, c.id).map((e) => e.kind)
    assert.ok(kinds.includes('command_executed'))
    assert.equal(kinds.filter((k) => k === 'commitment_communicated').length, 1)
    assert.ok(listOutbox(team.teamId, c.id).some((o) => o.kind === 'command_step' && o.status === 'manual_confirmed'))
  })

  test('escalate_acute: acute flag + internal mail to Scrum Master and Product Owner', async () => {
    const def = getCommand('escalate_acute')!
    const c = caseOf('12345')
    const p = await previewCommand(team.teamId, c, team.cfg, user(), def, {}, env)
    const mail = p.steps.find((s) => s.key === 'mail')!
    assert.equal(mail.mode, 'board')
    assert.deepEqual(mail.mail?.to.sort(), ['David Fischer', 'Sarah Koch'])
    const r = await executeCommand(team.teamId, c, team.cfg, user(), def, { confirmedSteps: [], overrides: { bodies: { mail: 'Bitte einplanen' } } }, env)
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.equal(caseOf('12345').isAcute, true)
  })

  test('return_to_first_level needs a first technician', async () => {
    const c = caseOf('12345')
    const p = await previewCommand(team.teamId, { ...c, firstTechnicianEmail: undefined, firstTechnicianName: undefined }, team.cfg, user(), getCommand('return_to_first_level')!, {}, env)
    assert.ok(p.unmet.includes('hasFirstTechnician'))
  })

  test('#12345: changing the communicated commitment date → date moved', () => {
    const c = caseOf('12345')
    assert.ok(c.commitment?.communicatedAt, 'demo seed: communicated')
    const r = applyCommitmentInput(c, { version: c.commitment!.version, date: '2027-01-15' }, { actorName: 'Anna' }, new Date().toISOString())
    const updated = updateCase(team.teamId, c.id, r.patch!, new Date().toISOString())!
    assert.equal(updated.commitment?.dateMoved, true)
  })

  test('diagnosis of #12401 in the mock: recipients in conversations: yes', async () => {
    const adapter = createAdapter(team.teamId, team.cfg, {})
    const d = await adapter.diagnose!('12401')
    assert.equal(d.found, true)
    assert.equal(d.conversations?.withRecipients, true)
    assert.ok(d.fields.find((f) => f.key === 'display_id'))
    assert.equal(JSON.stringify(d).includes('Option'), false, 'no contents in the diagnosis')
    assert.deepEqual(diagnoseRaw(null, null).found, false)
  })

  test('marker source: a marked ticket of another group becomes an inquiry case (R2)', async () => {
    const cfg = mergeSettings(deepMerge(team.cfg, { inquiryDetection: { marker: { enabled: true, field: 'udf_pick_1301', value: 'Team Phoenix' } } }))
    saveTeamSettings(team.teamId, cfg, 'test')
    const state = getMockState(team.teamId, 'spec')
    const other = state.requests.find((r) => !findCaseByDisplayId(team.teamId, 'mock', String(r.display_id ?? r.id)))
    assert.ok(other, 'fixture has a request that is not on the board')
    const id = String(other!.display_id ?? other!.id)
    assert.equal(simulate(state, `marker_set:${id}:udf_pick_1301=Team Phoenix`).ok, true)
    assert.equal((await runTeam(team.teamId, { reason: 'test' })).ok, true)
    const c = findCaseByDisplayId(team.teamId, 'mock', id)
    assert.equal(c?.type, 'inquiry')
    assert.equal(c?.source, 'marker')
  })
})
