// Demo/test adapter on fictional fixtures in raw SDP v3 form.
// It runs the same sdpNormalize logic as the real adapter, so normalisation is tested along the way.
// Fixture times are anchored at _meta.anchor and shifted by (now − anchor) once per state,
// so "2 hours ago" looks realistic on any day.
import {
  AdapterError, type AdapterCapabilities, type ConnectionTestResult, type ExternalConversation, type ExternalPerson,
  type ExternalRequestDetail, type ExternalRequestSummary, type QueueQuery, type SupportSystemAdapter,
} from '../adapter'
import { normalizeConversation, normalizeRequest } from '../sdp/sdpNormalize'
import { diagnoseRaw, type RequestDiagnosis } from '../sdp/sdpDiagnose'
import type { MockDataset } from '../../types'
import specRequests from './fixtures/requests.json'
import specConversations from './fixtures/conversations.json'
import specAzure from './fixtures/azure-workitems.json'
import extraRequests from './fixtures/requests.extra.json'
import extraConversations from './fixtures/conversations.extra.json'
import extraAzure from './fixtures/azure-workitems.extra.json'

type Raw = Record<string, unknown>

export interface MockAzureWorkItem { id: number; fields: Record<string, unknown> }

export interface MockState {
  dataset: MockDataset
  offsetMs: number
  requests: Raw[]
  /** Requests that only appear through simulation (e.g. new_queue_request) */
  pending: Raw[]
  conversations: Record<string, Raw[]>
  simulatedInbound: Record<string, Raw>
  azureWorkItems: MockAzureWorkItem[]
  /** sync_error_on: every call fails like a network error */
  failing: boolean
  /** write_fault:<kind>:<mode> – fail = the write is rejected, ignore = accepted but not applied (post-check) */
  writeFaults: Partial<Record<MockWriteKind, 'fail' | 'ignore'>>
}

export type MockWriteKind = 'setStatus' | 'assign' | 'setField'

const ANCHOR_MS = Date.parse(specRequests._meta.anchor)
const DEMO_URL = 'https://servicedesk.example.invalid' // .invalid never resolves – deep links in demo mode lead nowhere

const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Deep copy that moves every SDP time object ({ display_value, value: "<ms>" }) by offsetMs */
function shiftTimes<T>(value: T, offsetMs: number): T {
  if (Array.isArray(value)) return value.map((v) => shiftTimes(v, offsetMs)) as T
  if (!isObj(value)) return value
  if (typeof value.value === 'string' && /^\d{12,}$/.test(value.value) && 'display_value' in value) {
    const ms = Number(value.value) + offsetMs
    return { display_value: new Date(ms).toISOString(), value: String(ms) } as T
  }
  const out: Raw = {}
  for (const [k, v] of Object.entries(value)) out[k] = shiftTimes(v, offsetMs)
  return out as T
}

function buildState(dataset: MockDataset, now: number): MockState {
  const offsetMs = now - ANCHOR_MS
  const extended = dataset === 'extended'
  const requests = [...specRequests.requests, ...(extended ? extraRequests.requests : [])] as Raw[]
  const conversations = {
    ...(specConversations.conversations as Record<string, Raw[]>),
    ...(extended ? (extraConversations.conversations as Record<string, Raw[]>) : {}),
  }
  const azure = [...specAzure.workItems, ...(extended ? extraAzure.workItems : [])] as MockAzureWorkItem[]
  return {
    dataset,
    offsetMs,
    requests: shiftTimes(requests, offsetMs),
    pending: shiftTimes(specRequests.pending as Raw[], offsetMs),
    conversations: shiftTimes(conversations, offsetMs),
    simulatedInbound: shiftTimes(specConversations.simulatedInbound as Record<string, Raw>, offsetMs),
    azureWorkItems: structuredClone(azure),
    failing: false,
    writeFaults: {},
  }
}

// One in-memory state per team, so simulations and writes survive between requests.
const states = new Map<string, MockState>()

export function getMockState(teamId: string, dataset: MockDataset, now = Date.now()): MockState {
  const existing = states.get(teamId)
  if (existing && existing.dataset === dataset) return existing
  const state = buildState(dataset, now)
  states.set(teamId, state)
  return state
}

export function resetMockState(teamId: string): void {
  states.delete(teamId)
}

const lower = (s?: string) => (s ?? '').toLowerCase()

export class MockAdapter implements SupportSystemAdapter {
  readonly kind = 'mock'
  readonly system = 'mock'
  readonly capabilities: AdapterCapabilities = {
    listQueue: true,
    listUpdatedSince: true,
    conversations: true,
    conversationRecipients: true,
    firstTechnician: true,
    // Writes change the in-memory state like the real system would. Replies stay guided, as in the SDP adapter.
    write: { setStatus: true, assign: true, setField: true, reply: false },
  }

  constructor(private readonly state: MockState) {}

  private guard(): void {
    if (this.state.failing) throw new AdapterError('unreachable', 'Not reachable (simulated)')
  }

  private all(): ExternalRequestDetail[] {
    return this.state.requests.map((raw) => ({
      ...normalizeRequest(raw),
      conversationCount: (this.state.conversations[String(raw.id)] ?? []).length,
    }))
  }

  requestUrl(externalId: string): string {
    return `${DEMO_URL}/WorkOrder.do?woMode=viewWO&woID=${encodeURIComponent(externalId)}`
  }

  private inQueue(r: ExternalRequestSummary, q: QueueQuery): boolean {
    const groups = new Set(q.groupNames.map(lower))
    const byGroup = !!r.groupName && groups.has(lower(r.groupName))
    const byAccount = !!q.teamAccount?.email && lower(r.technician?.email) === lower(q.teamAccount.email)
    return byGroup || byAccount
  }

  async testConnection(q: QueueQuery): Promise<ConnectionTestResult> {
    if (this.state.failing) return { ok: false, code: 'unreachable', message: 'Not reachable (simulated)', details: { system: 'Demo' } }
    if (q.groupNames.length === 0) return { ok: true, code: 'connected_no_group', message: 'Connected – no team group configured yet', details: { system: 'Demo' } }
    const groups = new Set(q.groupNames.map(lower))
    const inGroups = this.all()
      .filter((r) => r.groupName && groups.has(lower(r.groupName)))
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
    return {
      ok: true,
      code: 'connected',
      message: `Connected · ${inGroups.length} requests`,
      details: {
        system: 'Demo',
        count: inGroups.length,
        groups: q.groupNames,
        sample: inGroups.slice(0, 10).map((r) => ({ displayId: r.displayId, subject: r.subject, status: r.status, groupName: r.groupName })),
      },
    }
  }

  async listQueue(q: QueueQuery): Promise<ExternalRequestSummary[]> {
    this.guard()
    const since = q.updatedSince ? Date.parse(q.updatedSince) : undefined
    const closed = new Set((q.closedStatuses ?? []).map(lower))
    return this.all().filter((r) =>
      this.inQueue(r, q)
      && (since === undefined || !r.updatedAt || Date.parse(r.updatedAt) > since)
      && (q.includeClosed || !closed.has(lower(r.status))))
  }

  async listUpdatedSince(q: { since: string; limit: number; excludeGroups: string[]; openOnly: boolean; closedStatuses?: string[] }): Promise<ExternalRequestSummary[]> {
    this.guard()
    const since = Date.parse(q.since)
    const excluded = new Set(q.excludeGroups.map(lower))
    const closed = new Set((q.closedStatuses ?? []).map(lower))
    return this.all()
      .filter((r) => (r.updatedAt ? Date.parse(r.updatedAt) > since : false)
        && !excluded.has(lower(r.groupName))
        && (!q.openOnly || !closed.has(lower(r.status))))
      .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
      .slice(0, q.limit)
  }

  async getRequest(externalId: string): Promise<ExternalRequestDetail> {
    this.guard()
    const r = this.all().find((x) => x.externalId === externalId)
    if (!r) throw new AdapterError('not_found', 'Request not found', 404)
    return r
  }

  async findByDisplayId(displayId: string): Promise<ExternalRequestSummary | null> {
    this.guard()
    return this.all().find((x) => x.displayId === displayId) ?? null
  }

  async getConversations(externalId: string, opts: { metadataOnly?: boolean } = {}): Promise<ExternalConversation[]> {
    this.guard()
    return (this.state.conversations[externalId] ?? []).map((c) => ({
      ...normalizeConversation(c, opts),
      webUrl: this.requestUrl(externalId),
    }))
  }

  /** Same field overview as the real adapter, on the raw fixture data */
  async diagnose(displayId: string): Promise<RequestDiagnosis> {
    this.guard()
    const raw = this.state.requests.find((r) => String(r.display_id ?? r.id) === displayId)
    return diagnoseRaw(raw, raw ? this.state.conversations[String(raw.id)] ?? [] : null)
  }

  async listByField(q: { field: string; value: string; limit: number; closedStatuses?: string[] }): Promise<ExternalRequestSummary[]> {
    this.guard()
    const closed = new Set((q.closedStatuses ?? []).map(lower))
    return this.all()
      .filter((r) => lower(r.fields[q.field]) === lower(q.value) && !closed.has(lower(r.status)))
      .slice(0, q.limit)
  }

  // ─── Writes (in memory) ───
  // Each write raises last_updated_time, so the conflict check of the next command sees it.

  /** The raw request to change, after the simulated faults; null = "accepted but not applied" */
  private writable(externalId: string, kind: MockWriteKind): Raw | null {
    this.guard()
    const fault = this.state.writeFaults[kind]
    if (fault === 'fail') throw new AdapterError('error', `Write rejected (simulated: ${kind})`, 400)
    const raw = this.state.requests.find((r) => String(r.id) === externalId)
    if (!raw) throw new AdapterError('not_found', 'Request not found', 404)
    return fault === 'ignore' ? null : raw
  }

  async setStatus(externalId: string, statusName: string): Promise<void> {
    const raw = this.writable(externalId, 'setStatus')
    if (!raw) return
    raw.status = { id: `s-${slug(statusName)}`, name: statusName }
    touch(raw, Date.now())
  }

  async assign(externalId: string, to: { groupName?: string; technician?: ExternalPerson }): Promise<void> {
    const raw = this.writable(externalId, 'assign')
    if (!raw) return
    if (to.groupName) raw.group = { id: `g-${slug(to.groupName)}`, name: to.groupName }
    if (to.technician) {
      raw.technician = { id: `t-${slug(to.technician.email ?? to.technician.name)}`, name: to.technician.name, ...(to.technician.email ? { email_id: to.technician.email } : {}) }
    }
    touch(raw, Date.now())
  }

  async setField(externalId: string, fieldKey: string, value: string): Promise<void> {
    const raw = this.writable(externalId, 'setField')
    if (!raw) return
    raw.udf_fields = { ...(isObj(raw.udf_fields) ? raw.udf_fields : {}), [fieldKey]: value }
    touch(raw, Date.now())
  }
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

// ─── Simulation (dev only, POST /api/support/dev/simulate) ───────────────────
// Changes the in-memory state like a real support system would; the next sync picks it up.

export const SIMULATION_SCENARIOS = [
  'new_queue_request', 'inbound_reply:<displayId>', 'inquiry_mail:<displayId>', 'status_change:<displayId>:<status>',
  'reassign_away:<displayId>', 'marker_set:<displayId>:<field>=<value>', 'azure_create:<displayId>', 'azure_resolved:<workItemId>', 'sync_error_on', 'sync_error_off',
  'write_fault:<setStatus|assign|setField>:<fail|ignore|off>',
]

const DEV_ADDRESS = { name: 'Entwicklung Team Phoenix', email_id: 'entwicklung-phoenix@firma.example' }
const SERVICEDESK = { name: 'ServiceDesk', email_id: 'support@firma.example' }

const timeObj = (ms: number) => ({ display_value: new Date(ms).toISOString(), value: String(ms) })

/** Sets last_updated_time to "now" – strictly later than before, so change detection always sees it */
function touch(raw: Raw, now: number): void {
  const prev = isObj(raw.last_updated_time) ? Number(raw.last_updated_time.value) : 0
  raw.last_updated_time = timeObj(Math.max(now, prev + 1000))
}

export interface SimulationResult { ok: boolean; message: string; forceAzure?: boolean }

export function simulate(state: MockState, scenario: string, now = Date.now()): SimulationResult {
  const [name, arg, arg2] = scenario.split(':')
  const byDisplay = (id?: string) => state.requests.find((r) => String(r.display_id ?? r.id) === id)

  switch (name) {
    case 'sync_error_on':
      state.failing = true
      return { ok: true, message: 'Support system now fails on every call' }
    case 'sync_error_off':
      state.failing = false
      return { ok: true, message: 'Support system reachable again' }

    case 'write_fault': {
      // Partial failures for API commands: fail = rejected, ignore = accepted but the ticket stays unchanged
      const kinds: MockWriteKind[] = ['setStatus', 'assign', 'setField']
      if (!kinds.includes(arg as MockWriteKind) || !['fail', 'ignore', 'off'].includes(arg2 ?? '')) {
        return { ok: false, message: 'Usage: write_fault:<setStatus|assign|setField>:<fail|ignore|off>' }
      }
      if (arg2 === 'off') delete state.writeFaults[arg as MockWriteKind]
      else state.writeFaults[arg as MockWriteKind] = arg2 as 'fail' | 'ignore'
      return { ok: true, message: `Writes ${arg}: ${arg2}` }
    }

    case 'new_queue_request': {
      const next = state.pending.shift()
      if (!next) return { ok: false, message: 'No pending request left' }
      next.created_time = timeObj(now - 60_000)
      touch(next, now)
      state.requests.push(next)
      return { ok: true, message: `Request #${String(next.display_id ?? next.id)} added to the team queue` }
    }

    case 'inbound_reply': {
      const r = byDisplay(arg)
      if (!r) return { ok: false, message: `Unknown request ${arg}` }
      const id = String(r.id)
      const prepared = state.simulatedInbound[id]
      // The supporter answers: the creator for team tickets, otherwise the current technician
      const author = (isObj(r.created_by) ? r.created_by : r.technician) as Raw
      const first = String(author?.name ?? 'Support').split(' ')[0]
      const conv: Raw = prepared
        ? { ...structuredClone(prepared), id: `${String(prepared.id)}-${now}`, sent_time: timeObj(now) }
        : {
            id: `c-${id}-sim-${now}`, type: 'email', from: author, to: [SERVICEDESK], cc: [],
            subject: `AW: [Request ID :##${id}##] : ${String(r.subject)}`, sent_time: timeObj(now),
            description: `<p>Hallo Team<br>gibt es schon Neuigkeiten zu diesem Fall? Der Kunde hat nachgefragt.<br>Gruss ${first}</p>`,
            has_attachments: false,
          }
      ;(state.conversations[id] ??= []).push(conv)
      touch(r, now)
      return { ok: true, message: `New reply from ${String(author?.name)} on #${arg}` }
    }

    case 'inquiry_mail': {
      const r = byDisplay(arg)
      if (!r) return { ok: false, message: `Unknown request ${arg}` }
      const id = String(r.id)
      const author = (r.technician ?? r.created_by) as Raw
      ;(state.conversations[id] ??= []).push({
        id: `c-${id}-inq-${now}`, type: 'email', from: author, to: [DEV_ADDRESS], cc: [author],
        subject: `[Request ID :##${id}##] : ${String(r.subject)}`, sent_time: timeObj(now),
        description: '<p>Hallo Entwicklung<br><br>könnt ihr kurz sagen, ob dieses Verhalten bekannt ist?<br><br>Danke</p>',
        has_attachments: false,
      })
      touch(r, now)
      return { ok: true, message: `Inquiry mail to the development address on #${arg}` }
    }

    case 'marker_set': {
      // The supporter marks the ticket ("development asked" = team) – picked up by the marker source
      const r = byDisplay(arg)
      if (!r || !arg2) return { ok: false, message: 'Usage: marker_set:<displayId>:<field>=<value>' }
      const [field, ...rest] = arg2.split('=')
      r.udf_fields = { ...(isObj(r.udf_fields) ? r.udf_fields : {}), [field]: rest.join('=') }
      touch(r, now)
      return { ok: true, message: `#${arg}: ${field} = ${rest.join('=')}` }
    }

    case 'status_change': {
      const r = byDisplay(arg)
      if (!r || !arg2) return { ok: false, message: 'Usage: status_change:<displayId>:<status>' }
      r.status = { id: `s-${arg2.toLowerCase()}`, name: arg2 }
      touch(r, now)
      return { ok: true, message: `#${arg} → status ${arg2}` }
    }

    case 'reassign_away': {
      const r = byDisplay(arg)
      if (!r) return { ok: false, message: `Unknown request ${arg}` }
      r.group = { id: '101', name: '1st Level Support' }
      r.technician = { id: '2001', name: 'Nina Weber', email_id: 'nina.weber@firma.example' }
      touch(r, now)
      return { ok: true, message: `#${arg} assigned to Nina Weber (1st Level Support)` }
    }

    case 'azure_create': {
      const r = byDisplay(arg)
      if (!r) return { ok: false, message: `Unknown request ${arg}` }
      const id = Math.max(4800, ...state.azureWorkItems.map((w) => w.id)) + 1
      state.azureWorkItems.push({
        id,
        fields: {
          'System.Id': id, 'System.WorkItemType': 'Bug', 'System.Title': `[SDP ${arg}] ${String(r.subject)}`,
          'System.State': 'New', 'System.AssignedTo': { displayName: 'Max Berger' }, 'System.IterationPath': 'Phoenix\Sprint 48',
          'Custom.SupportTicketId': arg,
        },
      })
      return { ok: true, message: `Bug ${id} created in (mock) Azure DevOps for #${arg}` }
    }

    case 'azure_resolved': {
      const w = state.azureWorkItems.find((x) => String(x.id) === arg)
      if (!w) return { ok: false, message: `Unknown work item ${arg}` }
      w.fields['System.State'] = 'Resolved'
      return { ok: true, message: `Work item ${arg} → Resolved`, forceAzure: true }
    }

    default:
      return { ok: false, message: `Unknown scenario. Available: ${SIMULATION_SCENARIOS.join(', ')}` }
  }
}
