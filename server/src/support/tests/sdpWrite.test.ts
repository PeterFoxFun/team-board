// SDP adapter writes (Phase 4.1) against recorded example responses – the HTTP layer is replaced,
// so no real ServiceDesk Plus is ever called. Also checks that the authtoken never leaks into errors.
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { AxiosError, AxiosHeaders, type AxiosResponse, type InternalAxiosRequestConfig } from 'axios'
import { AdapterError } from '../adapters/adapter'
import { SdpAdapter } from '../adapters/sdp/sdpAdapter'
import { toAdapterError } from '../adapters/sdp/sdpClient'
import recorded from './fixtures/sdp-write-responses.json'

type Recorded = { status: number; body: unknown }
const TOKEN = 'tok-3f9a1c77-SECRET-ab12'

interface Call { method: string; url: string; authtoken?: string; contentType?: string; inputData?: unknown }

/** Fake transport: answers with the given recorded responses in order and remembers every call */
function fakeSdp(...responses: Recorded[]) {
  const calls: Call[] = []
  const transport = async (config: InternalAxiosRequestConfig): Promise<AxiosResponse> => {
    const headers = AxiosHeaders.from(config.headers)
    const body = typeof config.data === 'string' ? new URLSearchParams(config.data).get('input_data') : null
    calls.push({
      method: String(config.method).toUpperCase(),
      url: `${config.baseURL ?? ''}${config.url ?? ''}`,
      authtoken: headers.get('authtoken') as string | undefined,
      contentType: headers.get('Content-Type') as string | undefined,
      inputData: body ? JSON.parse(body) : config.params?.input_data ? JSON.parse(config.params.input_data) : undefined,
    })
    const r = responses.shift()
    if (!r) throw new Error('unexpected call')
    const response: AxiosResponse = { data: r.body, status: r.status, statusText: String(r.status), headers: {}, config }
    if (r.status >= 400) throw new AxiosError(`Request failed with status code ${r.status}`, AxiosError.ERR_BAD_REQUEST, config, {}, response)
    return response
  }
  const adapter = new SdpAdapter({
    baseUrl: 'https://servicedesk.example.invalid', apiPath: '/api/v3', token: TOKEN, timeoutMs: 1000,
    maxRequestsPerSecond: 1000, requestUrlPattern: '{baseUrl}/WorkOrder.do?woMode=viewWO&woID={id}', transport,
  })
  return { adapter, calls }
}

const r = recorded as unknown as Record<string, Recorded>

/** No trace of the token in anything an error could end up in (message, JSON, stack, String) */
function assertNoToken(err: unknown) {
  const texts = [String(err), JSON.stringify(err), (err as Error).stack ?? '', (err as Error).message]
  for (const t of texts) assert.equal(t.includes(TOKEN), false, `token leaked: ${t.slice(0, 120)}`)
}

describe('SDP adapter – writes (recorded responses)', () => {
  test('capabilities: status, assign and field via API; replies stay guided', () => {
    assert.deepEqual(fakeSdp().adapter.capabilities.write, { setStatus: true, assign: true, setField: true, reply: false })
    assert.equal(typeof (fakeSdp().adapter as { sendReply?: unknown }).sendReply, 'undefined')
  })

  test('setStatus: PUT /requests/{id}, form body input_data, authtoken header', async () => {
    const { adapter, calls } = fakeSdp(r.putStatusOk)
    await adapter.setStatus('12177', 'Open')
    assert.equal(calls.length, 1)
    assert.equal(calls[0].method, 'PUT')
    assert.equal(calls[0].url, 'https://servicedesk.example.invalid/api/v3/requests/12177')
    assert.equal(calls[0].authtoken, TOKEN)
    assert.match(calls[0].contentType ?? '', /application\/x-www-form-urlencoded/)
    assert.deepEqual(calls[0].inputData, { request: { status: { name: 'Open' } } })
  })

  test('setField: udf_fields with the configured key', async () => {
    const { adapter, calls } = fakeSdp(r.putFieldOk)
    await adapter.setField('12177', 'udf_sline_1234', '12.2.6')
    assert.deepEqual(calls[0].inputData, { request: { udf_fields: { udf_sline_1234: '12.2.6' } } })
  })

  test('setField rejects a field key that is not a key (no request is sent)', async () => {
    const { adapter, calls } = fakeSdp()
    await assert.rejects(adapter.setField('12177', 'udf"}],"x":{"', '1'), AdapterError)
    assert.equal(calls.length, 0)
  })

  test('assign: PUT /requests/{id}/assign, technician by email_id, group by name', async () => {
    const { adapter, calls } = fakeSdp(r.assignOk, r.assignOk)
    await adapter.assign('12177', { groupName: '1st Level Support', technician: { name: 'Nina Weber', email: 'nina.weber@firma.example' } })
    assert.equal(calls[0].url, 'https://servicedesk.example.invalid/api/v3/requests/12177/assign')
    assert.deepEqual(calls[0].inputData, { request: { group: { name: '1st Level Support' }, technician: { email_id: 'nina.weber@firma.example' } } })
    await adapter.assign('12177', { technician: { name: 'Team Phoenix' } })
    assert.deepEqual(calls[1].inputData, { request: { technician: { name: 'Team Phoenix' } } })
  })

  test('assign without target is refused locally', async () => {
    const { adapter, calls } = fakeSdp()
    await assert.rejects(adapter.assign('12177', {}), AdapterError)
    assert.equal(calls.length, 0)
  })

  test('HTTP 400 with response_status → AdapterError with the SDP message, no token', async () => {
    const { adapter } = fakeSdp(r.invalidStatus)
    const err = await adapter.setStatus('12177', 'Gibt es nicht').catch((e: unknown) => e)
    assert.ok(err instanceof AdapterError)
    assert.equal(err.code, 'error')
    assert.equal(err.status, 400)
    assert.equal(err.message, 'Invalid value provided for status')
    assertNoToken(err)
  })

  test('HTTP 200 with status_code ≠ 2000 counts as failure', async () => {
    const { adapter } = fakeSdp(r.http200Failure)
    const err = await adapter.setStatus('12102', 'Open').catch((e: unknown) => e)
    assert.ok(err instanceof AdapterError)
    assert.equal(err.message, 'Request is closed and cannot be edited')
  })

  test('401 → unauthorized; the message never contains the token', async () => {
    const { adapter } = fakeSdp(r.unauthorized)
    const err = await adapter.assign('12177', { technician: { name: 'X', email: 'x@firma.example' } }).catch((e: unknown) => e)
    assert.ok(err instanceof AdapterError)
    assert.equal(err.code, 'unauthorized')
    assertNoToken(err)
  })

  test('writes are not retried on 500 (could apply twice), but on 429', async () => {
    const a = fakeSdp(r.serverError, r.putStatusOk)
    await assert.rejects(a.adapter.setStatus('12177', 'Open'), AdapterError)
    assert.equal(a.calls.length, 1)
    const b = fakeSdp(r.rateLimited, r.putStatusOk)
    await b.adapter.setStatus('12177', 'Open')
    assert.equal(b.calls.length, 2)
  })

  test('reads are still retried on 500', async () => {
    const { adapter, calls } = fakeSdp(r.serverError, r.getAfterReturn)
    const req = await adapter.getRequest('12177')
    assert.equal(calls.length, 2)
    assert.equal(req.status, 'Open')
  })

  test('post-check data: the recorded GET after a return normalises to technician, group, field', async () => {
    const { adapter } = fakeSdp(r.getAfterReturn)
    const req = await adapter.getRequest('12177')
    assert.equal(req.technician?.email, 'nina.weber@firma.example')
    assert.equal(req.groupName, '1st Level Support')
    assert.equal(req.fields.udf_sline_1234, '12.2.6')
    assert.equal(req.updatedAt, new Date(1795771860000).toISOString())
  })

  test('toAdapterError drops the request config (headers with the token)', () => {
    const config = { headers: AxiosHeaders.from({ authtoken: TOKEN }), url: '/requests/1', method: 'put' } as InternalAxiosRequestConfig
    const e = new AxiosError('timeout of 1000ms exceeded', 'ECONNABORTED', config)
    const err = toAdapterError(e)
    assert.equal(err.code, 'timeout')
    assertNoToken(err)
  })
})
