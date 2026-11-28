// HTTP role matrix for the support router (SEC-01, cockpit part). The test app has NO requirePageAccess:
// it shows that the router alone enforces the value of the 'support' permission, also for paths in
// a different letter case (/API/SUPPORT/...), which requirePageAccess does not match.
// Pattern: own express app, fake auth middleware (never import middleware/auth.ts), app.listen(0) + fetch.
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import express, { type Request } from 'express'
import supportRouter from '../routes'
import { loadTeamSettings } from '../repo'
import { setupTeam, type TestTeam } from './teamSetup'

type Who = 'admin' | 'missing' | 'none' | 'read' | 'write'

describe('support router enforces the support permission value (SEC-01)', () => {
  let server: Server
  let origin = ''
  let team: TestTeam

  before(async () => {
    team = setupTeam()
    const app = express()
    app.use(express.json())
    app.use((req, _res, next) => {
      const who = (req.header('x-test-who') ?? 'none') as Who
      const pagePermissions = who === 'missing' || who === 'admin' ? {} : { support: who }
      req.user = {
        id: 'u-test', username: 'tester', displayName: 'Tester', role: who === 'admin' ? 'admin' : 'user', pagePermissions,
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

  const call = async (method: string, url: string, who: Who, body?: unknown) => {
    const res = await fetch(`${origin}${url}`, {
      method,
      headers: { 'content-type': 'application/json', 'x-test-who': who },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const text = await res.text()
    let code: string | undefined
    try { code = (JSON.parse(text) as { code?: string }).code } catch { /* not JSON (e.g. express 404 page) */ }
    return { status: res.status, code }
  }

  /** An unchanged draft: allowed for support:write (settings changes themselves are admin-only, SEC-04) */
  const unchangedDraft = () => ({ config: loadTeamSettings(team.teamId).config })

  for (const prefix of ['/api/support', '/API/SUPPORT', '/Api/Support']) {
    describe(`under ${prefix}`, () => {
      test('none → 403 for GET and PUT', async () => {
        for (const path of ['/settings', '/overview']) {
          assert.deepEqual(await call('GET', `${prefix}${path}`, 'none'), { status: 403, code: 'no_access' }, `GET ${path}`)
          assert.deepEqual(await call('PUT', `${prefix}${path}`, 'none', unchangedDraft()), { status: 403, code: 'no_access' }, `PUT ${path}`)
        }
      })

      test('missing key (old token) → 403', async () => {
        assert.deepEqual(await call('GET', `${prefix}/overview`, 'missing'), { status: 403, code: 'no_access' })
      })

      test('read → GET allowed, PUT/POST 403', async () => {
        for (const path of ['/settings', '/overview']) {
          assert.equal((await call('GET', `${prefix}${path}`, 'read')).status, 200, `GET ${path}`)
          assert.deepEqual(await call('PUT', `${prefix}${path}`, 'read', unchangedDraft()), { status: 403, code: 'read_only' }, `PUT ${path}`)
        }
        assert.deepEqual(await call('POST', `${prefix}/handover/ack`, 'read', {}), { status: 403, code: 'read_only' })
      })

      test('write → GET and PUT pass the guard', async () => {
        for (const path of ['/settings', '/overview']) {
          assert.equal((await call('GET', `${prefix}${path}`, 'write')).status, 200, `GET ${path}`)
        }
        assert.equal((await call('PUT', `${prefix}/settings`, 'write', unchangedDraft())).status, 200)
        // there is no PUT /overview: the guard lets it through, express answers 404
        assert.equal((await call('PUT', `${prefix}/overview`, 'write', {})).status, 404)
      })

      test('admin → passes without a support key', async () => {
        assert.equal((await call('GET', `${prefix}/overview`, 'admin')).status, 200)
        assert.equal((await call('PUT', `${prefix}/settings`, 'admin', unchangedDraft())).status, 200)
      })
    })
  }
})
