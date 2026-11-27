// Minimal ServiceDesk Plus v3 REST client.
// - Read-only in this phase (GET). Write methods follow in Phase 4 behind writeEnabled/dryRun.
// - Throttled (maxRequestsPerSecond), timeout, retry with backoff on 429/5xx/network (pattern of azureClient.ts).
// - Errors are converted into AdapterError with a safe message: axios errors carry the request config
//   including the authtoken header, so they are never logged or passed on as they are.
import axios, { type AxiosError, type AxiosInstance } from 'axios'
import { AdapterError } from '../adapter'

export interface SdpClientOptions {
  baseUrl: string
  apiPath: string
  token: string
  timeoutMs: number
  maxRequestsPerSecond: number
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))
const MAX_ATTEMPTS = 4
const TRANSIENT_CODES = new Set(['ECONNRESET', 'ECONNREFUSED', 'ETIMEDOUT', 'ECONNABORTED', 'EPIPE', 'EAI_AGAIN', 'ERR_NETWORK'])

type Raw = Record<string, unknown>

/** First message of SDP's response_status (array or object) */
function responseMessage(data: unknown): { statusCode?: number; message?: string } {
  if (typeof data !== 'object' || data === null) return {}
  const rs = (data as Raw).response_status
  const first = (Array.isArray(rs) ? rs[0] : rs) as Raw | undefined
  if (!first || typeof first !== 'object') return {}
  const messages = Array.isArray(first.messages) ? (first.messages as Raw[]) : []
  const msg = messages[0]
  return {
    statusCode: typeof first.status_code === 'number' ? first.status_code : undefined,
    message: typeof msg?.message === 'string' ? msg.message.slice(0, 200) : undefined,
  }
}

export class SdpClient {
  private http: AxiosInstance
  private nextSlot = 0
  requests = 0

  constructor(private readonly opts: SdpClientOptions) {
    // Never disable TLS verification; an internal CA is configured via NODE_EXTRA_CA_CERTS
    this.http = axios.create({
      baseURL: opts.baseUrl.replace(/\/+$/, '') + opts.apiPath,
      timeout: opts.timeoutMs,
      headers: {
        authtoken: opts.token,
        Accept: 'application/vnd.manageengine.sdp.v3+json',
      },
    })
  }

  /** Simple rate limiter: request starts are spaced by 1000/maxRequestsPerSecond ms */
  private async throttle(): Promise<void> {
    const interval = 1000 / Math.max(0.1, this.opts.maxRequestsPerSecond)
    const now = Date.now()
    const slot = Math.max(now, this.nextSlot)
    this.nextSlot = slot + interval
    if (slot > now) await sleep(slot - now)
  }

  /** GET with optional input_data (URL-encoded JSON, as SDP v3 expects) */
  async get<T = Raw>(path: string, inputData?: unknown): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      await this.throttle()
      try {
        this.requests++
        const res = await this.http.get<T>(path, {
          params: inputData !== undefined ? { input_data: JSON.stringify(inputData) } : undefined,
        })
        // TODO(verify): some builds answer HTTP 200 with status_code ≠ 2000 in response_status
        const { statusCode, message } = responseMessage(res.data)
        if (statusCode !== undefined && statusCode !== 2000) {
          throw new AdapterError('error', message ?? `ServiceDesk Plus status ${statusCode}`, res.status)
        }
        return res.data
      } catch (err) {
        if (err instanceof AdapterError) throw err
        const e = err as AxiosError
        const status = e.response?.status
        // Network errors are retried only when they can be transient (not DNS or certificate problems)
        const retryable = status ? status === 429 || status >= 500 : TRANSIENT_CODES.has(e.code ?? '')
        if (!retryable || attempt >= MAX_ATTEMPTS) throw toAdapterError(e)
        const retryAfter = Number(e.response?.headers?.['retry-after'])
        await sleep(Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : Math.min(10_000, 500 * 2 ** attempt))
      }
    }
  }
}

/** Translates an axios error into a safe AdapterError (no headers, no URLs with tokens, no bodies) */
export function toAdapterError(e: AxiosError): AdapterError {
  const status = e.response?.status
  const sdpMessage = responseMessage(e.response?.data).message
  if (status === 401 || status === 403) return new AdapterError('unauthorized', sdpMessage ?? 'Authtoken rejected', status)
  if (status === 404) return new AdapterError('not_found', sdpMessage ?? 'Not found', status)
  if (status) return new AdapterError('error', sdpMessage ?? `HTTP ${status}`, status)
  const code = e.code ?? ''
  if (code === 'ECONNABORTED' || code === 'ETIMEDOUT') return new AdapterError('timeout', 'Request timed out')
  if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(code)) return new AdapterError('tls', `TLS error (${code})`)
  return new AdapterError('unreachable', code ? `Not reachable (${code})` : 'Not reachable')
}
