// Commands in API mode (acceptance phase 4) on the mock adapter: mode choice, dry run, writes with
// post-check, conflict (409), partial failure, "accepted but not applied", permission, rate limit.
import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { getMockState, MockAdapter, resetMockState, simulate } from '../adapters/mock/mockAdapter'
import { getCommand, rateWindow, sameInstant, verifyWrite, writeTarget, API_COMMAND_LIMIT } from '../commands'
import { executeCommand, previewCommand, resetCommandRateLimit, type ExecuteBody } from '../commandService'
import { findCaseByDisplayId, listCaseEvents, listOutbox, takeRateSlot } from '../repo'
import { DEFAULT_SETTINGS, DEMO_PRESET, deepMerge, mergeSettings } from '../settings'
import { ensureSupportSchema } from '../schema'
import { runTeam } from '../sync'
import type { SupportCase, SupportTeamSettings } from '../types'
import { setupTeam, type TestTeam } from './teamSetup'

// setupTeam spreads settings over its own, so the data set has to be repeated here
const write = { connection: { writeEnabled: true, dryRun: false, mockDataset: 'spec' } }
const cfgWith = (base: SupportTeamSettings, patch: object) => mergeSettings(deepMerge(base, patch))

describe('commands – API mode, pure parts', () => {
  const cfg = mergeSettings(deepMerge(DEFAULT_SETTINGS, DEMO_PRESET))
  const c = { firstTechnicianName: 'Nina Weber', firstTechnicianEmail: 'nina.weber@firma.example' } as SupportCase

  test('write targets come from the settings; missing configuration → null', () => {
    assert.deepEqual(writeTarget({ kind: 'setStatus', status: 'open' }, c, cfg, ''), { kind: 'setStatus', status: 'Open' })
    assert.deepEqual(writeTarget({ kind: 'setField', field: 'fixedInVersion' }, c, cfg, '12.3'), { kind: 'setField', fieldKey: 'udf_sline_1234', value: '12.3' })
    assert.equal(writeTarget({ kind: 'setField', field: 'fixedInVersion' }, c, cfg, ''), null, 'no version')
    assert.equal(writeTarget({ kind: 'setField', field: 'fixedInVersion' }, c, cfgWith(cfg, { fields: { fixedInVersion: '' } }), '12.3'), null, 'no field key')
    assert.deepEqual(writeTarget({ kind: 'assign', to: 'firstTechnician' }, c, cfg, ''),
      { kind: 'assign', groupName: '1st Level Support', technician: { name: 'Nina Weber', email: 'nina.weber@firma.example' } })
    assert.equal(writeTarget({ kind: 'assign', to: 'firstTechnician' }, {} as SupportCase, cfg, ''), null)
    assert.deepEqual(writeTarget({ kind: 'assign', to: 'teamAccount' }, c, cfg, ''),
      { kind: 'assign', groupName: 'Entwicklung Team Phoenix', technician: { name: 'Team Phoenix', email: 'team-phoenix@firma.example' } })
    assert.deepEqual(writeTarget({ kind: 'assign', to: 'releaseNotes' }, c, cfg, ''), { kind: 'assign', groupName: 'Release Notes' })
  })

  test('post-check compares case-insensitively; assign checks group and technician', () => {
    const r = { status: 'open', groupName: '1st level support', technician: { name: 'Nina', email: 'NINA.WEBER@firma.example' }, fields: { udf_sline_1234: '12.3 ' } }
    assert.equal(verifyWrite({ kind: 'setStatus', status: 'Open' }, r), true)
    assert.equal(verifyWrite({ kind: 'setField', fieldKey: 'udf_sline_1234', value: '12.3' }, r), true)
    assert.equal(verifyWrite({ kind: 'assign', groupName: '1st Level Support', technician: { name: 'Nina Weber', email: 'nina.weber@firma.example' } }, r), true)
    assert.equal(verifyWrite({ kind: 'assign', groupName: 'Release Notes' }, r), false)
    assert.equal(verifyWrite({ kind: 'setStatus', status: 'Warten auf Entwicklung' }, r), false)
  })

  test('rate window: 30 per 10 minutes, then retry-after', () => {
    let h: number[] = []
    for (let i = 0; i < API_COMMAND_LIMIT.max; i++) {
      const w = rateWindow(h, 1000 + i)
      assert.equal(w.allowed, true)
      h = w.history
    }
    const blocked = rateWindow(h, 2000)
    assert.equal(blocked.allowed, false)
    assert.equal(blocked.retryAfterSec, 599) // oldest at 1000 ms expires at 601000 ms
    assert.equal(rateWindow(h, 1000 + API_COMMAND_LIMIT.windowMs).allowed, true, 'oldest entry expired')
  })

  test('sameInstant tolerates ISO spellings and treats "both missing" as equal', () => {
    assert.equal(sameInstant('2026-11-27T09:00:00.000Z', '2026-11-27T10:00:00+01:00'), true)
    assert.equal(sameInstant(null, undefined), true)
    assert.equal(sameInstant('2026-11-27T09:00:00.000Z', null), false)
  })

  test('mock writes change the in-memory ticket and raise last_updated_time', async () => {
    resetMockState('t-mock-write')
    const state = getMockState('t-mock-write', 'spec')
    const a = new MockAdapter(state)
    const before = await a.getRequest('12177')
    await a.setStatus('12177', 'Open')
    await a.assign('12177', { groupName: '1st Level Support', technician: { name: 'Nina Weber', email: 'nina.weber@firma.example' } })
    await a.setField('12177', 'udf_sline_1234', '12.2.6')
    const after = await a.getRequest('12177')
    assert.equal(after.status, 'Open')
    assert.equal(after.groupName, '1st Level Support')
    assert.equal(after.technician?.email, 'nina.weber@firma.example')
    assert.equal(after.fields.udf_sline_1234, '12.2.6')
    assert.ok(Date.parse(after.updatedAt!) > Date.parse(before.updatedAt!))
    assert.equal(simulate(state, 'write_fault:setStatus:fail').ok, true)
    await assert.rejects(a.setStatus('12177', 'Closed'))
    assert.equal(simulate(state, 'write_fault:setStatus:ignore').ok, true)
    await a.setStatus('12177', 'Closed')
    assert.equal((await a.getRequest('12177')).status, 'Open', 'ignored write leaves the ticket unchanged')
    assert.equal(simulate(state, 'write_fault:setStatus:off').ok, true)
    assert.equal(simulate(state, 'write_fault:nope:fail').ok, false)
  })
})

describe('commands – API mode (mock, acceptance phase 4)', () => {
  let team: TestTeam
  let cfg: SupportTeamSettings
  const user = (name: 'Anna Müller' | 'Max Berger' = 'Anna Müller') => ({ userId: team.users[name], name })
  const caseOf = (id: string) => findCaseByDisplayId(team.teamId, 'mock', id)!
  const raw = (id: string) => getMockState(team.teamId, 'spec').requests.find((r) => String(r.display_id ?? r.id) === id)!
  const allowed = { canWrite: true }

  before(async () => {
    ensureSupportSchema()
    resetCommandRateLimit()
    team = setupTeam({ settings: write })
    cfg = team.cfg
    assert.equal((await runTeam(team.teamId, { reason: 'test' })).ok, true)
  })

  async function run(id: string, commandId: string, body: Partial<ExecuteBody>, opts: { cfg?: SupportTeamSettings; canWrite?: boolean; who?: 'Anna Müller' | 'Max Berger' } = {}) {
    const def = getCommand(commandId)!
    const usedCfg = opts.cfg ?? cfg
    const env = { canWrite: opts.canWrite ?? true }
    const p = await previewCommand(team.teamId, caseOf(id), usedCfg, user(opts.who), def, body.overrides ?? {}, env, body.mode)
    const r = () => executeCommand(team.teamId, caseOf(id), usedCfg, user(opts.who), def, {
      mode: p.mode, expectedExternalUpdatedAt: p.expectedExternalUpdatedAt, confirmedSteps: [], overrides: {}, confirmPlaceholders: true, ...body,
    }, env)
    return { p, r }
  }

  test('switch off → every command guided ("write disabled")', async () => {
    const { p } = await run('12177', 'return_to_first_level', {}, { cfg: cfgWith(cfg, { connection: { writeEnabled: false } }) })
    assert.equal(p.mode, 'manual')
    assert.equal(p.reasonIfManual, 'write_disabled')
    assert.equal(p.apiAvailable, false)
    assert.ok(p.steps.filter((s) => s.kind !== 'mail' && s.kind !== 'local').every((s) => s.mode === 'manual'))
  })

  test('user without support-sdp-write → guided with reason "no permission"; API execute refused', async () => {
    const { p } = await run('12177', 'return_to_first_level', {}, { canWrite: false })
    assert.equal(p.mode, 'manual')
    assert.equal(p.reasonIfManual, 'no_permission')
    const forced = await executeCommand(team.teamId, caseOf('12177'), cfg, user(), getCommand('return_to_first_level')!, {
      mode: 'api', expectedExternalUpdatedAt: p.expectedExternalUpdatedAt, confirmedSteps: ['mail'], overrides: {}, confirmPlaceholders: true,
    }, { canWrite: false })
    assert.equal(!forced.ok && forced.code, 'mode_unavailable')
  })

  test('preview in API mode: write steps automatic, the mail "from the system" stays guided', async () => {
    const { p } = await run('12177', 'return_to_first_level', {})
    assert.equal(p.mode, 'api')
    assert.equal(p.apiAvailable, true)
    assert.equal(p.dryRun, false)
    assert.equal(p.reasonIfManual, undefined)
    assert.deepEqual(p.steps.map((s) => `${s.key}:${s.mode}`), ['field:api', 'assign:api', 'status:api', 'mail:manual', 'local:local'])
    assert.equal(p.steps.find((s) => s.key === 'assign')!.after, 'Nina Weber · 1st Level Support')
    assert.ok(sameInstant(p.expectedExternalUpdatedAt, caseOf('12177').externalUpdatedAt))
    const manual = await run('12177', 'return_to_first_level', { mode: 'manual' })
    assert.equal(manual.p.mode, 'manual')
    assert.equal(manual.p.reasonIfManual, undefined, 'chosen by the user – no reason')
    assert.equal(manual.p.apiAvailable, true)
  })

  test('a step whose target is not configured stays manual inside the API command', async () => {
    const { p } = await run('12177', 'return_to_first_level', {}, { cfg: cfgWith(cfg, { fields: { fixedInVersion: '' } }) })
    const field = p.steps.find((s) => s.key === 'field')!
    assert.equal(p.mode, 'api')
    assert.equal(field.mode, 'manual')
    assert.equal(field.manualReason, 'not_configured')
  })

  test('status_change:12177:Open between preview and execution → conflict, nothing written', async () => {
    const { p, r } = await run('12177', 'return_to_first_level', { confirmedSteps: ['mail'] })
    const outboxBefore = listOutbox(team.teamId, caseOf('12177').id).length
    const laneBefore = caseOf('12177').lane
    assert.equal(simulate(getMockState(team.teamId, 'spec'), 'status_change:12177:Open').ok, true)
    const out = await r()
    assert.equal(out.ok, false)
    assert.equal(!out.ok && out.code, 'conflict')
    if (!out.ok && out.code === 'conflict') {
      assert.equal(out.conflict.status, 'Open')
      assert.ok(!sameInstant(out.conflict.updatedAt, p.expectedExternalUpdatedAt))
      assert.equal(out.case.externalStatus, 'Open', 'the board shows the fresh state')
    }
    assert.equal(listOutbox(team.teamId, caseOf('12177').id).length, outboxBefore)
    assert.equal(raw('12177').group && (raw('12177').group as { name: string }).name, 'Entwicklung Team Phoenix', 'not assigned')
    assert.equal(caseOf('12177').lane, laneBefore)
  })

  test('switch on + dry run → outbox dry_run, ticket unchanged, local effects applied', async () => {
    const dry = cfgWith(cfg, { connection: { dryRun: true } })
    const before = JSON.stringify(raw('12388'))
    const { p, r } = await run('12388', 'mark_waiting_for_dev', { confirmedSteps: ['mail'], overrides: { commitment: { version: '12.3', date: '2026-12-15' } } }, { cfg: dry })
    assert.equal(p.mode, 'api')
    assert.equal(p.dryRun, true)
    const out = await r()
    assert.equal(out.ok, true, JSON.stringify(out))
    assert.equal(JSON.stringify(raw('12388')), before, 'mock ticket untouched')
    const rows = listOutbox(team.teamId, caseOf('12388').id)
    assert.ok(rows.some((o) => o.stepKey === 'status' && o.status === 'dry_run'))
    assert.equal(caseOf('12388').lane, 'in_development')
    const ev = listCaseEvents(team.teamId, caseOf('12388').id).find((e) => e.kind === 'command_executed')!
    assert.deepEqual({ mode: ev.data.mode, dryRun: ev.data.dryRun, ok: ev.data.ok }, { mode: 'api', dryRun: true, ok: true })
  })

  test('switch on without dry run → mock ticket changed, post-check ok, lane done', async () => {
    const { r } = await run('12177', 'return_to_first_level', { confirmedSteps: ['mail'] })
    const out = await r()
    assert.equal(out.ok, true, JSON.stringify(out))
    if (!out.ok) return
    assert.equal(out.verified, true)
    assert.deepEqual(out.results.map((x) => `${x.key}:${x.status ?? ''}`), ['field:sent', 'assign:sent', 'status:sent', 'mail:manual_confirmed', 'local:'])
    const t = await new MockAdapter(getMockState(team.teamId, 'spec')).getRequest('12177')
    assert.equal(t.status, 'Open')
    assert.equal(t.groupName, '1st Level Support')
    assert.equal(t.technician?.email, 'nina.weber@firma.example')
    assert.equal(t.fields.udf_sline_1234, '12.2.6')
    const c = caseOf('12177')
    assert.equal(c.lane, 'done')
    assert.ok(c.returnedByBoardAt)
    assert.equal(c.technicianName, 'Nina Weber', 'post-check stored the fresh state')
    const events = listCaseEvents(team.teamId, c.id)
    const assignee = events.find((e) => e.kind === 'external_assignee_changed' && e.data.commandId === 'return_to_first_level')
    assert.equal(assignee?.actorType, 'user', 'own change, not "external"')
    assert.equal(events.some((e) => e.kind === 'left_team_queue'), false, 'no "left the team" for our own return')
    const rows = listOutbox(team.teamId, c.id).filter((o) => o.status === 'sent' && o.kind === 'command_step')
    assert.equal(rows.length, 3)
    assert.equal(JSON.stringify(rows).includes('authtoken'), false)
  })

  test('partial failure: assign rejected → stop, field written, status/mail/lane not', async () => {
    const state = getMockState(team.teamId, 'spec')
    simulate(state, 'write_fault:assign:fail')
    try {
      const laneBefore = caseOf('12345').lane
      const { r } = await run('12345', 'return_to_first_level', { confirmedSteps: ['mail'] })
      const out = await r()
      assert.equal(!out.ok && out.code, 'step_failed')
      if (out.ok || out.code !== 'step_failed') return
      assert.deepEqual(out.results.map((x) => `${x.key}:${x.ok}:${x.status ?? ''}`), ['field:true:sent', 'assign:false:failed'])
      assert.equal(raw('12345').status && (raw('12345').status as { name: string }).name, 'Warten auf Entwicklung')
      assert.equal((raw('12345').udf_fields as Record<string, string>).udf_sline_1234, '12.3')
      const c = caseOf('12345')
      assert.equal(c.lane, laneBefore)
      assert.equal(listOutbox(team.teamId, c.id).find((o) => o.stepKey === 'assign')?.status, 'failed')
      assert.equal(listCaseEvents(team.teamId, c.id).find((e) => e.kind === 'command_executed')?.data.ok, false)
    } finally {
      simulate(state, 'write_fault:assign:off')
    }
  })

  test('accepted but not applied → post-check "unclear", nothing told, no local effects', async () => {
    const state = getMockState(team.teamId, 'spec')
    simulate(state, 'write_fault:setStatus:ignore')
    try {
      const { r } = await run('12355', 'mark_waiting_for_dev', { confirmedSteps: ['mail'], overrides: { commitment: { version: '12.3' } } })
      const out = await r()
      assert.equal(!out.ok && out.code, 'step_failed')
      if (out.ok || out.code !== 'step_failed') return
      assert.deepEqual(out.results.map((x) => `${x.key}:${x.status}:${x.error ?? ''}`), ['status:unclear:verify_mismatch'])
      const c = caseOf('12355')
      assert.equal(c.lane, 'us')
      assert.equal(listOutbox(team.teamId, c.id).find((o) => o.stepKey === 'status')?.error, 'verify_mismatch')
      assert.equal(listOutbox(team.teamId, c.id).some((o) => o.kind === 'mail_system'), false, 'the mail was not recorded')
    } finally {
      simulate(state, 'write_fault:setStatus:off')
    }
  })

  test('support system unreachable at execution → 502-type outcome, nothing written', async () => {
    const state = getMockState(team.teamId, 'spec')
    const { r } = await run('12410', 'mark_waiting_for_dev', { confirmedSteps: ['mail'], overrides: { commitment: { version: '12.3' } } })
    simulate(state, 'sync_error_on')
    try {
      const out = await r()
      assert.equal(!out.ok && out.code, 'support_unreachable')
    } finally {
      simulate(state, 'sync_error_off')
    }
  })

  test('rate limit: the 31st API command within 10 minutes is refused', async () => {
    resetCommandRateLimit()
    const def = getCommand('mark_waiting_for_dev')!
    const body: ExecuteBody = { mode: 'api', expectedExternalUpdatedAt: '2000-01-01T00:00:00.000Z', confirmedSteps: [], overrides: {} }
    for (let i = 0; i < API_COMMAND_LIMIT.max; i++) {
      const out = await executeCommand(team.teamId, caseOf('12410'), cfg, user('Max Berger'), def, body, allowed)
      assert.equal(!out.ok && out.code, 'conflict')
    }
    const out = await executeCommand(team.teamId, caseOf('12410'), cfg, user('Max Berger'), def, body, allowed)
    assert.equal(!out.ok && out.code, 'rate_limited')
    const other = await executeCommand(team.teamId, caseOf('12410'), cfg, user('Anna Müller'), def, body, allowed)
    assert.equal(!other.ok && other.code, 'conflict', 'the limit is per user')
    resetCommandRateLimit()
  })

  test('SEC-22: the history lives in SQLite – after a "restart" (no process state) the 31st attempt is refused', async () => {
    resetCommandRateLimit()
    // 30 attempts of an earlier process, 5 minutes ago; this process has no state of its own
    const fiveMinAgo = Date.now() - 5 * 60_000
    for (let i = 0; i < API_COMMAND_LIMIT.max; i++) assert.equal(takeRateSlot(team.users['Max Berger'], 'api_command', fiveMinAgo + i, API_COMMAND_LIMIT).allowed, true)
    const body: ExecuteBody = { mode: 'api', expectedExternalUpdatedAt: '2000-01-01T00:00:00.000Z', confirmedSteps: [], overrides: {} }
    const out = await executeCommand(team.teamId, caseOf('12410'), cfg, user('Max Berger'), getCommand('mark_waiting_for_dev')!, body, allowed)
    assert.equal(!out.ok && out.code, 'rate_limited')
    if (!out.ok && out.code === 'rate_limited') assert.ok(out.retryAfterSec > 290 && out.retryAfterSec <= 300, String(out.retryAfterSec))
    // Entries outside the window no longer count
    assert.equal(takeRateSlot(team.users['Max Berger'], 'api_command', fiveMinAgo + API_COMMAND_LIMIT.windowMs, API_COMMAND_LIMIT).allowed, true)
    resetCommandRateLimit()
  })

  test('SEC-29: fresh ticket without last_updated_time → guided in the preview, API execute refused, nothing written', async () => {
    resetCommandRateLimit()
    const r12410 = raw('12410')
    const stamp = r12410.last_updated_time
    delete r12410.last_updated_time
    try {
      const overrides = { commitment: { version: '12.3' } }
      const { p } = await run('12410', 'mark_waiting_for_dev', { overrides })
      assert.equal(p.mode, 'manual')
      assert.equal(p.apiAvailable, false)
      assert.equal(p.reasonIfManual, 'no_timestamp')
      const before = JSON.stringify(r12410)
      const outboxBefore = listOutbox(team.teamId, caseOf('12410').id).length
      const laneBefore = caseOf('12410').lane
      for (const expected of [null, '2026-11-27T09:00:00.000Z']) {
        const out = await executeCommand(team.teamId, caseOf('12410'), cfg, user(), getCommand('mark_waiting_for_dev')!, {
          mode: 'api', expectedExternalUpdatedAt: expected, confirmedSteps: ['mail'], overrides, confirmPlaceholders: true,
        }, allowed)
        assert.deepEqual(!out.ok && out.code === 'mode_unavailable' ? out.reason : out, 'no_timestamp', `expected=${expected}`)
      }
      assert.equal(JSON.stringify(r12410), before, 'mock ticket untouched')
      assert.equal(listOutbox(team.teamId, caseOf('12410').id).length, outboxBefore, 'no outbox row')
      assert.equal(caseOf('12410').lane, laneBefore)
    } finally {
      r12410.last_updated_time = stamp
      resetCommandRateLimit()
    }
  })
})
