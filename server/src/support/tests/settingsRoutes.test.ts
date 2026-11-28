// HTTP test of the support router without extra packages: own express app, fake auth middleware
// (never import middleware/auth.ts), app.listen(0) + fetch. Covers the admin-only settings (SEC-04).
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import express, { type Request } from 'express'
import supportRouter from '../routes'
import { loadTeamSettings } from '../repo'
import { setupTeam, type TestTeam } from './teamSetup'

describe('support settings routes (admin-only, SEC-04)', () => {
  let server: Server
  let base = ''
  let team: TestTeam

  before(async () => {
    team = setupTeam()
    const app = express()
    app.use(express.json())
    app.use((req, _res, next) => {
      const role = req.header('x-test-role') === 'admin' ? 'admin' : 'user'
      req.user = { id: 'u-test', username: 'tester', displayName: 'Tester', role, pagePermissions: { support: 'write' } } as unknown as Request['user']
      req.teamId = team.teamId
      next()
    })
    app.use('/api/support', supportRouter)
    server = app.listen(0, '127.0.0.1')
    await new Promise<void>((resolve) => server.once('listening', () => resolve()))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/support`
  })

  after(() => new Promise<void>((resolve) => server.close(() => resolve())))

  const call = (method: string, path: string, role: 'admin' | 'user', body?: unknown) =>
    fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-test-role': role },
      body: body === undefined ? undefined : JSON.stringify(body),
    })

  test('GET /settings reports the team-editable paths (none)', async () => {
    const res = await call('GET', '/settings', 'user')
    assert.equal(res.status, 200)
    const body = await res.json() as { teamEditablePaths: string[]; isAdmin: boolean }
    assert.deepEqual(body.teamEditablePaths, [])
    assert.equal(body.isAdmin, false)
  })

  test('a non-admin with support:write gets 403 with the changed paths, nothing is stored', async () => {
    const draft = {
      mail: { fromAddress: 'ceo@evil.example', internalDomains: ['evil.example'], signature: 'X' },
      queue: { groupNames: ['HR'] },
      sync: { intervalMinutes: 0 },
      meeting: { time: '09:00' },
    }
    const res = await call('PUT', '/settings', 'user', { config: draft })
    assert.equal(res.status, 403)
    const body = await res.json() as { code: string; paths: string[] }
    assert.equal(body.code, 'admin_only')
    assert.deepEqual(body.paths, ['mail.fromAddress', 'mail.internalDomains', 'mail.signature', 'meeting.time', 'queue.groupNames', 'sync.intervalMinutes'])
    assert.notEqual(loadTeamSettings(team.teamId).config.mail.fromAddress, 'ceo@evil.example')
  })

  test('an unchanged draft from a non-admin is no error', async () => {
    const res = await call('PUT', '/settings', 'user', { config: loadTeamSettings(team.teamId).config })
    assert.equal(res.status, 200)
  })

  test('an admin can change the settings; values are clamped and unsafe patterns dropped', async () => {
    const res = await call('PUT', '/settings', 'admin', { config: { sync: { intervalMinutes: 0 }, mail: { idPatterns: ['^(a+)+$', 'TKT-(\\d+)'] } } })
    assert.equal(res.status, 200)
    const cfg = loadTeamSettings(team.teamId).config
    assert.equal(cfg.sync.intervalMinutes, 1)
    assert.deepEqual(cfg.mail.idPatterns, ['TKT-(\\d+)'])
  })

  test('templates: only admins can change or reset them', async () => {
    assert.equal((await call('PUT', '/templates/takeover', 'user', { body: 'Hi' })).status, 403)
    assert.equal((await call('DELETE', '/templates/takeover', 'user')).status, 403)
    assert.equal((await call('GET', '/templates', 'user')).status, 200)
    assert.equal((await call('PUT', '/templates/takeover', 'admin', { body: 'Hi' })).status, 200)
    assert.equal(loadTeamSettings(team.teamId).config.templates.takeover?.body, 'Hi')
    assert.equal((await call('DELETE', '/templates/takeover', 'admin')).status, 200)
  })
})
