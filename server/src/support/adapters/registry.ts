// Picks the adapter for a team's connection settings.
// A successor of ServiceDesk Plus only needs a new adapter + a new connection.kind here.
import { AdapterError, type SupportSystemAdapter } from './adapter'
import { MockAdapter, getMockState } from './mock/mockAdapter'
import { SdpAdapter } from './sdp/sdpAdapter'
import { validateBaseUrl } from '../settings'
import type { SupportTeamSettings } from '../types'

export function createAdapter(teamId: string, cfg: SupportTeamSettings, secrets: { sdpToken?: string }): SupportSystemAdapter {
  const c = cfg.connection
  if (c.kind === 'mock') return new MockAdapter(getMockState(teamId, c.mockDataset))
  if (!c.baseUrl) throw new AdapterError('missing_base_url', 'No base URL configured')
  // Also for addresses stored before the https rule (SEC-08): the token is never sent there
  if (!validateBaseUrl(c.baseUrl)) throw new AdapterError('error', 'Base URL not allowed (https only)')
  if (!secrets.sdpToken) throw new AdapterError('missing_token', 'No authtoken stored')
  return new SdpAdapter({
    baseUrl: c.baseUrl,
    apiPath: c.apiPath,
    token: secrets.sdpToken,
    timeoutMs: c.timeoutMs,
    maxRequestsPerSecond: c.maxRequestsPerSecond,
    requestUrlPattern: c.requestUrlPattern,
  })
}
