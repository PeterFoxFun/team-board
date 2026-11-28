// Read-only access to Azure DevOps for the support cockpit.
// Separate from the ranking client on purpose: that one stays GET-only and unchanged.
// WIQL is a POST, but it only reads ("which work items have support ID X?").
import axios, { type AxiosError } from 'axios'
import { getMockState, type MockAzureWorkItem } from '../adapters/mock/mockAdapter'
import { readSecret } from '../repo'
import { workItemUrl } from './prefill'
import type { SupportTeamSettings } from '../types'

/**
 * The ranking configuration is read lazily: importing the ranking service loads its data files,
 * which neither tests nor the demo mode need. It is only read, never changed.
 */
function rankingConfig(): { organization: string; project: string; pat: string } {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { rankingService } = require('../../azureRanking/service') as typeof import('../../azureRanking/service')
  return rankingService.config
}

export interface AzureWorkItem {
  id: string
  title: string
  state: string
  type: string
  assignedTo?: string
  iterationPath?: string
  supportId?: string
  url: string
}

export interface AzureProvider {
  readonly kind: 'mock' | 'azure'
  readonly organization: string
  readonly project: string
  /** Work items whose support-ID field contains one of the given numbers */
  findBySupportIds(ids: string[]): Promise<AzureWorkItem[]>
  getWorkItems(ids: string[]): Promise<AzureWorkItem[]>
}

type Fields = Record<string, unknown>

function toWorkItem(raw: { id: number | string; fields: Fields }, supportIdField: string, url: (id: string) => string): AzureWorkItem {
  const f = raw.fields
  const assigned = f['System.AssignedTo']
  const id = String(raw.id)
  return {
    id,
    title: String(f['System.Title'] ?? ''),
    state: String(f['System.State'] ?? ''),
    type: String(f['System.WorkItemType'] ?? ''),
    assignedTo: typeof assigned === 'object' && assigned ? String((assigned as Fields).displayName ?? '') || undefined : typeof assigned === 'string' ? assigned : undefined,
    iterationPath: typeof f['System.IterationPath'] === 'string' ? f['System.IterationPath'] as string : undefined,
    supportId: f[supportIdField] !== undefined && f[supportIdField] !== null ? String(f[supportIdField]).trim() : undefined,
    url: url(id),
  }
}

// ─── Mock (demo mode): fixtures/azure-workitems*.json in the mock state ──────

class MockAzureProvider implements AzureProvider {
  readonly kind = 'mock'
  constructor(private readonly items: MockAzureWorkItem[], private readonly cfg: SupportTeamSettings, readonly organization: string, readonly project: string) {}

  private all(): AzureWorkItem[] {
    // The fixtures use Custom.SupportTicketId; in demo mode that is the configured field
    return this.items.map((w) => toWorkItem(w, 'Custom.SupportTicketId', (id) => workItemUrl(this.cfg.azure, this.organization, this.project, id)))
  }

  async findBySupportIds(ids: string[]) {
    const set = new Set(ids)
    return this.all().filter((w) => w.supportId && set.has(w.supportId))
  }

  async getWorkItems(ids: string[]) {
    const set = new Set(ids)
    return this.all().filter((w) => set.has(w.id))
  }
}

// ─── Real Azure DevOps ────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

class AzureRestProvider implements AzureProvider {
  readonly kind = 'azure'
  // No redirects (SEC-08): the PAT must only go to the configured host. A 3xx is an error, not retried.
  private http = axios.create({ timeout: 20_000, maxRedirects: 0 })

  constructor(private readonly cfg: SupportTeamSettings, readonly organization: string, readonly project: string, private readonly pat: string) {}

  private get auth() {
    return `Basic ${Buffer.from(`:${this.pat}`).toString('base64')}`
  }

  private get base() {
    // TODO(verify): Azure DevOps Server (on-prem) uses another base URL – configurable via azure.baseUrl
    return this.cfg.azure.baseUrl.replace('{organization}', encodeURIComponent(this.organization)).replace(/\/+$/, '')
  }

  private async request<T>(method: 'get' | 'post', url: string, data?: unknown): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        const res = await this.http.request<T>({ method, url, data, headers: { Authorization: this.auth, Accept: 'application/json' } })
        if (res.status === 203 || typeof res.data === 'string') throw Object.assign(new Error('Azure DevOps authentication failed'), { response: { status: 401 } })
        return res.data
      } catch (err) {
        const status = (err as AxiosError).response?.status
        if (status && status >= 300 && status < 400) throw new Error(`Azure DevOps unexpected redirect (HTTP ${status})`)
        const retryable = !status || status === 429 || status >= 500
        // Never pass the axios error on: its config contains the Authorization header
        if (!retryable || attempt >= 3) throw new Error(status ? `Azure DevOps HTTP ${status}` : 'Azure DevOps not reachable')
        await sleep(500 * 2 ** attempt)
      }
    }
  }

  async findBySupportIds(ids: string[]): Promise<AzureWorkItem[]> {
    if (ids.length === 0) return []
    const field = this.cfg.azure.supportIdField
    // Only digits are allowed into the query (IDs come from the support system, still: no injection)
    const safe = ids.filter((id) => /^\d+$/.test(id))
    if (safe.length === 0 || !/^[A-Za-z0-9_.]+$/.test(field)) return []
    const list = this.cfg.azure.supportIdFieldType === 'integer' ? safe.join(',') : safe.map((id) => `'${id}'`).join(',')
    const query = `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [${field}] IN (${list})`
    const res = await this.request<{ workItems?: Array<{ id: number }> }>('post', `${this.base}/${encodeURIComponent(this.project)}/_apis/wit/wiql?api-version=7.1`, { query })
    return this.getWorkItems((res.workItems ?? []).map((w) => String(w.id)))
  }

  async getWorkItems(ids: string[]): Promise<AzureWorkItem[]> {
    const out: AzureWorkItem[] = []
    const field = this.cfg.azure.supportIdField
    const fields = ['System.Id', 'System.Title', 'System.State', 'System.WorkItemType', 'System.AssignedTo', 'System.IterationPath', field].filter(Boolean).join(',')
    for (let i = 0; i < ids.length; i += 200) {
      const chunk = ids.slice(i, i + 200)
      const res = await this.request<{ value?: Array<{ id: number; fields: Fields }> }>(
        'get', `${this.base}/${encodeURIComponent(this.project)}/_apis/wit/workitems?ids=${chunk.join(',')}&fields=${encodeURIComponent(fields)}&api-version=7.1`,
      )
      for (const w of res.value ?? []) out.push(toWorkItem(w, field, (id) => workItemUrl(this.cfg.azure, this.organization, this.project, id)))
    }
    return out
  }
}

/**
 * Azure connection of a team: demo fixtures, the existing ranking configuration (read only, not changed)
 * or an own organisation/project with its own encrypted PAT. null = not configured.
 */
export function azureProviderFor(teamId: string, cfg: SupportTeamSettings): AzureProvider | null {
  if (cfg.azure.mock) {
    return new MockAzureProvider(getMockState(teamId, cfg.connection.mockDataset).azureWorkItems, cfg, cfg.azure.organization || 'firma', cfg.azure.project || 'Phoenix')
  }
  if (cfg.azure.useRankingConfig) {
    const rc = rankingConfig()
    return rc.organization && rc.project && rc.pat ? new AzureRestProvider(cfg, rc.organization, rc.project, rc.pat) : null
  }
  const pat = readSecret(teamId, 'azurePat')
  return cfg.azure.organization && cfg.azure.project && pat ? new AzureRestProvider(cfg, cfg.azure.organization, cfg.azure.project, pat) : null
}

/** Organisation/project for links even when no PAT is available (prefill works without access) */
export function azureLinkTarget(cfg: SupportTeamSettings): { organization: string; project: string } | null {
  if (cfg.azure.mock) return { organization: cfg.azure.organization || 'firma', project: cfg.azure.project || 'Phoenix' }
  if (cfg.azure.useRankingConfig) {
    const rc = rankingConfig()
    return rc.organization && rc.project ? { organization: rc.organization, project: rc.project } : null
  }
  return cfg.azure.organization && cfg.azure.project ? { organization: cfg.azure.organization, project: cfg.azure.project } : null
}
