// SEC-08: the SDP token / Azure PAT never follows a redirect, https only, and a stored secret is
// removed when its address changes. Local HTTP servers on 127.0.0.1 only (a "support system" that
// redirects every request to a "foreign host" that counts what arrives).
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import http, { type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { AxiosResponse, InternalAxiosRequestConfig } from 'axios'
import express, { type Request } from 'express'
import { AdapterError } from '../adapters/adapter'
import { SdpClient } from '../adapters/sdp/sdpClient'
import { azureProviderFor } from '../azure/azureSupport'
import supportRouter from '../routes'
import { loadTeamSettings, maskedSecrets, saveTeamSettings, storeSecret } from '../repo'
import { DEFAULT_SETTINGS, mergeSettings, secretsToReset, validateBaseUrl } from '../settings'
import type { SupportTeamSettings } from '../types'
import { setupTeam, type TestTeam } from './teamSetup'

const TOKEN = 'FAKE-TEST-TOKEN-0000-REDIRECT'

const listen = async (server: Server) => {
  server.listen(0, '127.0.0.1')
  await new Promise<void>((resolve) => server.once('listening', () => resolve()))
  return (server.address() as AddressInfo).port
}
const close = (server: Server) => new Promise<void>((resolve) => server.close(() => resolve()))

/** :foreign counts every request (and whether a token arrived), :redirector answers 302 → foreign */
async function redirectPair() {
  const foreign = { hits: 0, withToken: 0 }
  const foreignServer = http.createServer((req, res) => {
    foreign.hits++
    if (req.headers.authtoken || req.headers.authorization) foreign.withToken++
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ response_status: [{ status_code: 2000 }], requests: [], list_info: { has_more_rows: false }, value: [] }))
  })
  const foreignPort = await listen(foreignServer)
  let redirects = 0
  const redirector = http.createServer((req, res) => {
    redirects++
    res.writeHead(302, { Location: `http://127.0.0.1:${foreignPort}${req.url}` })
    res.end()
  })
  const port = await listen(redirector)
  return {
    url: `http://127.0.0.1:${port}`,
    foreign,
    redirects: () => redirects,
    close: async () => { await close(redirector); await close(foreignServer) },
  }
}

describe('SdpClient never follows redirects (SEC-08)', () => {
  test('a recorded 302 is an AdapterError after exactly one request (read and write)', async () => {
    for (const method of ['get', 'put'] as const) {
      let calls = 0
      const transport = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
        calls++
        return { data: '', status: 302, statusText: 'Found', headers: { location: 'https://evil.example.invalid/' }, config }
      }
      const client = new SdpClient({ baseUrl: 'https://servicedesk.example.invalid', apiPath: '/api/v3', token: TOKEN, timeoutMs: 1000, maxRequestsPerSecond: 1000, transport })
      const err = await (method === 'get' ? client.get('/requests') : client.put('/requests/1', {})).then(() => null, (e) => e)
      assert.ok(err instanceof AdapterError, method)
      assert.equal(err.code, 'error')
      assert.match(err.message, /Unexpected redirect \(HTTP 302\)/)
      assert.equal(err.message.includes(TOKEN), false)
      assert.equal(calls, 1, `${method}: not retried`)
    }
  })

  test('over real HTTP: the foreign host gets no request', async () => {
    const pair = await redirectPair()
    try {
      const client = new SdpClient({ baseUrl: pair.url, apiPath: '/api/v3', token: TOKEN, timeoutMs: 2000, maxRequestsPerSecond: 1000 })
      const err = await client.get('/requests', { list_info: { row_count: 1 } }).then(() => null, (e) => e)
      assert.ok(err instanceof AdapterError)
      assert.match(err.message, /redirect/)
      assert.equal(pair.redirects(), 1)
      assert.equal(pair.foreign.hits, 0)
    } finally {
      await pair.close()
    }
  })
})

describe('validateBaseUrl: https only (SEC-08)', () => {
  test('https yes, http only for loopback outside production', () => {
    const env = process.env.NODE_ENV
    try {
      delete process.env.NODE_ENV
      assert.equal(validateBaseUrl('https://servicedesk.firma.example'), true)
      assert.equal(validateBaseUrl('http://sdp.firma.local'), false)
      assert.equal(validateBaseUrl('http://10.0.0.5:8080'), false)
      assert.equal(validateBaseUrl('http://127.0.0.1:3098'), true)
      assert.equal(validateBaseUrl('http://localhost:3098'), true)
      assert.equal(validateBaseUrl('http://[::1]:3098'), true)
      assert.equal(validateBaseUrl('https://user:pw@servicedesk.firma.example'), false)
      assert.equal(validateBaseUrl('ftp://servicedesk.firma.example'), false)
      assert.equal(validateBaseUrl(''), true) // not configured yet
      process.env.NODE_ENV = 'production'
      assert.equal(validateBaseUrl('http://127.0.0.1:3098'), false)
      assert.equal(validateBaseUrl('https://servicedesk.firma.example'), true)
    } finally {
      if (env === undefined) delete process.env.NODE_ENV
      else process.env.NODE_ENV = env
    }
  })

  test('secretsToReset: only when a set address changes', () => {
    const cfg = (kind: 'servicedeskplus' | 'mock', baseUrl: string, azureUrl = DEFAULT_SETTINGS.azure.baseUrl): SupportTeamSettings =>
      mergeSettings({ connection: { kind, baseUrl }, azure: { mock: false, baseUrl: azureUrl } })
    const a = cfg('servicedeskplus', 'https://a.example')
    assert.deepEqual(secretsToReset(cfg('servicedeskplus', ''), a), []) // first address (setup)
    assert.deepEqual(secretsToReset(a, cfg('servicedeskplus', 'https://a.example/')), []) // trailing slash only
    assert.deepEqual(secretsToReset(a, cfg('servicedeskplus', 'https://b.example')), ['sdpToken'])
    assert.deepEqual(secretsToReset(a, cfg('servicedeskplus', '')), ['sdpToken']) // clearing counts too
    assert.deepEqual(secretsToReset(a, cfg('mock', 'https://a.example')), ['sdpToken'])
    assert.deepEqual(secretsToReset(a, cfg('servicedeskplus', 'https://a.example', 'https://evil.example/{organization}')), ['azurePat'])
  })
})

describe('settings routes: token bound to its address (SEC-08)', () => {
  let server: Server
  let base = ''
  let team: TestTeam
  let pair: Awaited<ReturnType<typeof redirectPair>>

  before(async () => {
    team = setupTeam()
    pair = await redirectPair()
    const app = express()
    app.use(express.json())
    app.use((req, _res, next) => {
      req.user = { id: 'u-admin', username: 'admin', displayName: 'Admin', role: 'admin', pagePermissions: { support: 'write' } } as unknown as Request['user']
      req.teamId = team.teamId
      next()
    })
    app.use('/api/support', supportRouter)
    server = http.createServer(app)
    base = `http://127.0.0.1:${await listen(server)}/api/support`
  })

  after(async () => { await close(server); await pair.close() })

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`${base}${path}`, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: res.status, body: await res.json() as Record<string, unknown> }
  }
  const tokenSet = () => maskedSecrets(team.teamId).sdpToken.set
  const useSdp = (baseUrl: string) => {
    const cur = loadTeamSettings(team.teamId).config
    saveTeamSettings(team.teamId, { ...cur, connection: { ...cur.connection, kind: 'servicedeskplus', baseUrl } }, 'test')
  }

  test('http:// to a non-loopback host is rejected', async () => {
    const res = await call('PUT', '/settings', { config: { connection: { kind: 'servicedeskplus', baseUrl: 'http://sdp.firma.local' } } })
    assert.equal(res.status, 422)
    assert.equal(res.body.code, 'invalid_base_url')
    const az = await call('PUT', '/settings', { config: { azure: { baseUrl: 'http://devops.firma.local/{organization}' } } })
    assert.equal(az.status, 422)
  })

  test('first address keeps the token (setup: token stored before the URL is saved)', async () => {
    useSdp('')
    storeSecret(team.teamId, 'sdpToken', TOKEN, 'test')
    const res = await call('PUT', '/settings', { config: { connection: { baseUrl: pair.url } } })
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.secretsCleared, [])
    assert.equal(tokenSet(), true)
  })

  test('connection test against a redirecting system: no request reaches the foreign host', async () => {
    const res = await call('POST', '/settings/test', {})
    assert.equal(res.status, 200)
    assert.equal(res.body.ok, false)
    assert.equal(pair.foreign.hits, 0)
    assert.ok(pair.redirects() >= 1)
  })

  test('testing a draft with another address does not send the stored token', async () => {
    const before = pair.redirects()
    const res = await call('POST', '/settings/test', { config: { connection: { baseUrl: 'https://other.example.invalid' } } })
    assert.equal(res.body.ok, false)
    assert.equal(res.body.code, 'token_reentry')
    assert.equal(pair.redirects(), before)
    assert.equal(tokenSet(), true) // only a test, nothing stored or removed
  })

  test('changing the base URL removes the stored token', async () => {
    const res = await call('PUT', '/settings', { config: { connection: { baseUrl: 'https://other.example.invalid' } } })
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.secretsCleared, ['sdpToken'])
    assert.equal((res.body.secrets as { sdpToken: { set: boolean } }).sdpToken.set, false)
    assert.equal(tokenSet(), false)
  })

  test('switching the system to demo data removes the token too', async () => {
    useSdp('https://sdp.example.invalid')
    storeSecret(team.teamId, 'sdpToken', TOKEN, 'test')
    const res = await call('POST', '/settings/apply-demo')
    assert.equal(res.status, 200)
    assert.deepEqual(res.body.secretsCleared, ['sdpToken'])
    assert.equal(tokenSet(), false)
  })

  test('Azure client: no redirect is followed, the PAT stays on the configured host', async () => {
    const cur = loadTeamSettings(team.teamId).config
    const cfg: SupportTeamSettings = { ...cur, azure: { ...cur.azure, mock: false, useRankingConfig: false, baseUrl: `${pair.url}/{organization}`, organization: 'org', project: 'proj' } }
    storeSecret(team.teamId, 'azurePat', 'FAKE-TEST-PAT-0000', 'test')
    const provider = azureProviderFor(team.teamId, cfg)
    assert.ok(provider)
    const before = pair.redirects()
    const err = await provider.getWorkItems(['1']).then(() => null, (e) => e as Error)
    assert.ok(err)
    assert.match(err.message, /redirect \(HTTP 302\)/)
    assert.equal(pair.redirects(), before + 1) // not retried
    assert.equal(pair.foreign.hits, 0)
    storeSecret(team.teamId, 'azurePat', '', 'test')
  })
})
