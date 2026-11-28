// Regression tests for E6 of the security fixes:
// SEC-21 (no full requester address / SDP message text in DB fields and logs), SEC-11 cockpit part
// (demo endpoints only with SUPPORT_DEV_ENDPOINTS=true) and SEC-12 cockpit part (deputyMemberId of
// a support duty assignment must belong to the team). HTTP pattern as in supportAccess.test.ts:
// own express app, fake auth middleware (never import middleware/auth.ts), app.listen(0) + fetch.
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import express, { type Request } from 'express'
import { dbGet } from '../../db'
import { sendMail } from '../../email'
import assignmentsRouter from '../../routes/assignments'
import { getMockState } from '../adapters/mock/mockAdapter'
import supportRouter from '../routes'
import { applyInboundMail, senderLabel } from '../rules'
import { DEFAULT_SETTINGS, devEndpointsEnabled } from '../settings'
import { runTeam } from '../sync'
import { setupTeam, type TestTeam } from './teamSetup'

/** Runs fn with process.env changed, restores afterwards */
async function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T | Promise<T>): Promise<T> {
  const old: Record<string, string | undefined> = {}
  for (const [k, v] of Object.entries(vars)) {
    old[k] = process.env[k]
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
  try {
    return await fn()
  } finally {
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
}

/** Collects console output of one kind while fn runs */
async function captureConsole(kind: 'log' | 'error', fn: () => Promise<unknown>): Promise<string> {
  const original = console[kind]
  const lines: string[] = []
  console[kind] = (...args: unknown[]) => { lines.push(args.map(String).join(' ')) }
  try {
    await fn()
  } finally {
    console[kind] = original
  }
  return lines.join('\n')
}

const mockCfg = { connection: { ...DEFAULT_SETTINGS.connection, kind: 'mock' as const } }

describe('SEC-21: no full requester address, no message texts in logs', () => {
  test('senderLabel: name if present, otherwise masked local part, otherwise nothing', () => {
    assert.equal(senderLabel({ name: 'Paula Meier', email: 'paula.meier@kunde.example' }), 'Paula Meier')
    assert.equal(senderLabel({ name: '', email: 'paula.meier@kunde.example' }), 'p…@kunde.example')
    assert.equal(senderLabel({ name: '  ', email: 'paula.meier@kunde.example' }), 'p…@kunde.example')
    assert.equal(senderLabel({ name: '', email: 'not-an-address' }), undefined)
    assert.equal(senderLabel({ name: '', email: '@kunde.example' }), undefined)
    assert.equal(senderLabel(undefined), undefined)
  })

  test('inbound mail without display name: lastInboundFrom and event hold no full address', () => {
    const ctx = { cfg: DEFAULT_SETTINGS, now: new Date().toISOString() }
    const res = applyInboundMail({ lane: 'in_development' }, { from: { name: '', email: 'paula.meier@kunde.example' }, role: 'customer', at: ctx.now, conversationId: 'c1' }, ctx)
    assert.equal(res.patch?.lastInboundFrom, 'p…@kunde.example')
    const stored = JSON.stringify({ patch: res.patch, events: res.events })
    assert.ok(!stored.includes('paula.meier'), stored)
    assert.ok(!stored.includes('paula.meier@kunde.example'), stored)
  })

  test('dev mail log (json transport) names only the number of recipients', async () => {
    const out = await withEnv({ SUPPORT_MAIL_LOG: undefined, SMTP_HOST: undefined, NODE_ENV: undefined }, () =>
      captureConsole('log', () => sendMail({ to: ['kunde@kunde.example'], cc: ['dev@firma.example'], subject: 'Ticket #12345 Invoice question', text: 'body' })))
    assert.match(out, /\[email\] \(dev, not sent\) recipients=2/)
    for (const secret of ['kunde@kunde.example', 'dev@firma.example', '12345', 'Invoice']) assert.ok(!out.includes(secret), out)
  })

  test('failed sync logs team id and error code only, not the message text', async () => {
    const team = setupTeam()
    getMockState(team.teamId, 'spec').failing = true
    const out = await captureConsole('error', async () => {
      const r = await runTeam(team.teamId)
      assert.equal(r.ok, false)
    })
    assert.match(out, new RegExp(`sync of team ${team.teamId} failed: unreachable$`, 'm'))
    assert.ok(!out.includes('simulated'), out)
  })
})

describe('SEC-11: demo endpoints need SUPPORT_DEV_ENDPOINTS=true', () => {
  test('devEndpointsEnabled', async () => {
    await withEnv({ SUPPORT_DEV_ENDPOINTS: undefined, NODE_ENV: undefined }, () => assert.equal(devEndpointsEnabled(mockCfg), false))
    await withEnv({ SUPPORT_DEV_ENDPOINTS: '1', NODE_ENV: undefined }, () => assert.equal(devEndpointsEnabled(mockCfg), false))
    await withEnv({ SUPPORT_DEV_ENDPOINTS: 'true', NODE_ENV: undefined }, () => assert.equal(devEndpointsEnabled(mockCfg), true))
    await withEnv({ SUPPORT_DEV_ENDPOINTS: 'true', NODE_ENV: 'production' }, () => assert.equal(devEndpointsEnabled(mockCfg), false))
    await withEnv({ SUPPORT_DEV_ENDPOINTS: 'true', NODE_ENV: undefined }, () =>
      assert.equal(devEndpointsEnabled({ connection: { ...DEFAULT_SETTINGS.connection, kind: 'servicedeskplus' } }), false))
  })

  describe('HTTP', () => {
    let server: Server
    let origin = ''
    let team: TestTeam

    before(async () => {
      team = setupTeam()
      const app = express()
      app.use(express.json())
      app.use((req, _res, next) => {
        const admin = req.header('x-test-who') === 'admin'
        req.user = {
          id: 'u-test', username: 'tester', displayName: 'Tester', role: admin ? 'admin' : 'user', pagePermissions: admin ? {} : { support: 'write' },
        } as unknown as Request['user']
        req.teamId = team.teamId
        next()
      })
      app.use('/api/support', supportRouter)
      server = app.listen(0, '127.0.0.1')
      await new Promise<void>((resolve) => server.once('listening', () => resolve()))
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    })

    after(() => new Promise<void>((resolve) => server.close(() => resolve())))

    const call = async (method: string, path: string, who: 'admin' | 'write', body?: unknown) => {
      const res = await fetch(`${origin}/api/support${path}`, {
        method, headers: { 'content-type': 'application/json', 'x-test-who': who }, body: body === undefined ? undefined : JSON.stringify(body),
      })
      return { status: res.status, body: (await res.json()) as Record<string, unknown> }
    }

    test('without the variable: 404 for everyone (admins included), settings report devEndpoints false', async () => {
      await withEnv({ SUPPORT_DEV_ENDPOINTS: undefined, NODE_ENV: undefined }, async () => {
        for (const who of ['admin', 'write'] as const) {
          assert.equal((await call('POST', '/dev/simulate', who, { scenario: 'sync_error_off' })).status, 404)
        }
        assert.equal((await call('POST', '/dev/reset-demo', 'admin', {})).status, 404)
        assert.equal((await call('GET', '/settings', 'write')).body.devEndpoints, false)
        assert.equal((await call('GET', '/summary', 'write')).body.simulationAvailable, false)
      })
    })

    test('with the variable: simulate for support write, reset only for admins', async () => {
      await withEnv({ SUPPORT_DEV_ENDPOINTS: 'true', NODE_ENV: undefined }, async () => {
        assert.equal((await call('GET', '/settings', 'write')).body.devEndpoints, true)
        assert.equal((await call('POST', '/dev/simulate', 'write', { scenario: 'sync_error_off' })).status, 200)
        const reset = await call('POST', '/dev/reset-demo', 'write', {})
        assert.equal(reset.status, 403)
        assert.equal(reset.body.code, 'admin_only')
      })
    })
  })
})

describe('SEC-12 (cockpit part): deputyMemberId must be a member of the team', () => {
  let server: Server
  let origin = ''
  let team: TestTeam
  let other: TestTeam

  before(async () => {
    team = setupTeam()
    other = setupTeam()
    const app = express()
    app.use(express.json())
    app.use((req, _res, next) => { req.teamId = team.teamId; next() })
    app.use('/api/assignments', assignmentsRouter)
    server = app.listen(0, '127.0.0.1')
    await new Promise<void>((resolve) => server.once('listening', () => resolve()))
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  after(() => new Promise<void>((resolve) => server.close(() => resolve())))

  const send = async (method: string, path: string, body: unknown) => {
    const res = await fetch(`${origin}/api/assignments${path}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    return { status: res.status, body: (await res.json()) as Record<string, unknown> }
  }
  const base = () => ({ type: 'Support-Dienst', memberId: team.members['Anna Müller'], startDate: '2026-12-01', endDate: '2026-12-14' })

  test('POST: foreign or unknown deputy → 400, nothing stored; own member or null → 201', async () => {
    for (const deputyMemberId of [other.members['Max Berger'], 'no-such-member', 42]) {
      const r = await send('POST', '', { ...base(), deputyMemberId })
      assert.equal(r.status, 400, String(deputyMemberId))
      assert.equal(r.body.code, 'invalid_deputy')
    }
    assert.ok(!dbGet('SELECT id FROM assignments WHERE teamId = ? AND startDate = ?', [team.teamId, '2026-12-01']))

    const ok = await send('POST', '', { ...base(), deputyMemberId: team.members['Max Berger'] })
    assert.equal(ok.status, 201)
    assert.equal(ok.body.deputyMemberId, team.members['Max Berger'])
    const auto = await send('POST', '', { ...base(), deputyMemberId: null })
    assert.equal(auto.status, 201)
    assert.equal(auto.body.deputyMemberId, null)
  })

  test('PATCH: foreign deputy → 400 and unchanged; own member, null and empty string work', async () => {
    const created = await send('POST', '', { ...base(), deputyMemberId: team.members['Max Berger'] })
    const id = String(created.body.id)
    const bad = await send('PATCH', `/${id}`, { deputyMemberId: other.members['Sarah Koch'], notes: 'x' })
    assert.equal(bad.status, 400)
    const row = dbGet<{ deputyMemberId: string | null; notes: string }>('SELECT deputyMemberId, notes FROM assignments WHERE id = ?', [id])
    assert.equal(row?.deputyMemberId, team.members['Max Berger'])
    assert.equal(row?.notes, '')

    assert.equal((await send('PATCH', `/${id}`, { deputyMemberId: team.members['Sarah Koch'] })).body.deputyMemberId, team.members['Sarah Koch'])
    assert.equal((await send('PATCH', `/${id}`, { deputyMemberId: null })).body.deputyMemberId, null)
    assert.equal((await send('PATCH', `/${id}`, { deputyMemberId: '' })).body.deputyMemberId, null)
    assert.equal((await send('PATCH', `/${id}`, { notes: 'only notes' })).status, 200)
  })
})
