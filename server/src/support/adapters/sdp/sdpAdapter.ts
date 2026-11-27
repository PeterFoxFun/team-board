// ServiceDesk Plus (on-prem, REST v3) adapter.
// All ⚠ details from 05_INTEGRATIONEN.md are configurable or tolerant and marked with TODO(verify).
// Phase 2: diagnose() and listByField() (marker source). The inquiry scan stays off until the diagnosis
// shows that conversations carry recipients (capabilities.conversationRecipients).
// Phase 4: setStatus/assign/setField – only called by the commands (commandService.ts) when writeEnabled
// is on and dryRun off. sendReply is NOT implemented: the endpoint differs per build (v3 notifications vs.
// v1 REPLY_REQUEST) and is unverified → capability reply = false, mails "from the system" stay guided.
// Notes are never written (support's rule: e-mail only).
import {
  AdapterError, type AdapterCapabilities, type ConnectionTestResult, type ExternalConversation, type ExternalPerson,
  type ExternalRequestDetail, type ExternalRequestSummary, type QueueQuery, type SupportSystemAdapter,
} from '../adapter'
import { SdpClient, type SdpClientOptions } from './sdpClient'
import { normalizeConversation, normalizeRequest } from './sdpNormalize'
import { diagnoseRaw, type RequestDiagnosis } from './sdpDiagnose'

type Raw = Record<string, unknown>
type Criterion = { field: string; condition: string; value: string; logical_operator?: 'AND' | 'OR' }

const PAGE_SIZE = 100
const MAX_PAGES = 20

/** How the last_updated_time filter is applied (some builds reject combined criteria) */
type CursorStrategy = 'combined' | 'client'

export interface SdpAdapterOptions extends SdpClientOptions {
  requestUrlPattern: string
}

export class SdpAdapter implements SupportSystemAdapter {
  readonly kind = 'servicedeskplus'
  readonly system = 'sdp'
  readonly capabilities: AdapterCapabilities = {
    listQueue: true,
    listUpdatedSince: false,         // Phase 2 (inquiry scan)
    conversations: true,             // TODO(verify): fields of /conversations in our build (A9)
    conversationRecipients: false,   // TODO(verify): does the list deliver to/cc? Enable after diagnosis (A9)
    firstTechnician: false,          // TODO(verify): history API / created_by (A12)
    // TODO(verify): reply via v3 POST /requests/{id}/notifications or v1 REPLY_REQUEST – until verified: guided
    write: { setStatus: true, assign: true, setField: true, reply: false },
  }

  private client: SdpClient
  private cursorStrategy: CursorStrategy = 'combined'

  constructor(private readonly opts: SdpAdapterOptions) {
    this.client = new SdpClient(opts)
  }

  requestUrl(externalId: string): string {
    return this.opts.requestUrlPattern
      .replace(/\{baseUrl\}/g, this.opts.baseUrl.replace(/\/+$/, ''))
      .replace(/\{id\}/g, encodeURIComponent(externalId))
  }

  /** One page of GET /requests */
  private async listPage(criteria: Criterion[], startIndex: number, extra: Raw = {}) {
    // TODO(verify): search_criteria syntax per build (field names, 'is'/'greater than', value vs. values)
    const data = await this.client.get<Raw>('/requests', {
      list_info: {
        row_count: PAGE_SIZE,
        start_index: startIndex,
        sort_field: 'last_updated_time',
        sort_order: 'desc',
        ...(criteria.length > 0 ? { search_criteria: criteria } : {}),
        ...extra,
      },
    })
    const listInfo = (data.list_info ?? {}) as Raw
    const rows = Array.isArray(data.requests) ? (data.requests as Raw[]) : []
    return {
      rows,
      hasMore: listInfo.has_more_rows === true,
      total: typeof listInfo.total_count === 'number' ? listInfo.total_count : undefined, // TODO(verify): total_count key
    }
  }

  /** All requests matching `base`, optionally only those updated after `sinceMs` */
  private async listAll(base: Criterion, sinceMs?: number): Promise<ExternalRequestSummary[]> {
    const useCombined = sinceMs !== undefined && this.cursorStrategy === 'combined'
    const criteria: Criterion[] = [base]
    if (useCombined) criteria.push({ field: 'last_updated_time', condition: 'greater than', value: String(sinceMs), logical_operator: 'AND' })

    const out: ExternalRequestSummary[] = []
    try {
      for (let page = 0; page < MAX_PAGES; page++) {
        const { rows, hasMore } = await this.listPage(criteria, page * PAGE_SIZE + 1)
        let reachedCursor = false
        for (const raw of rows) {
          const r = normalizeRequest(raw)
          if (sinceMs !== undefined && r.updatedAt && Date.parse(r.updatedAt) <= sinceMs) { reachedCursor = true; continue }
          out.push(r)
        }
        // Sorted by last_updated_time desc → older entries mean we are done
        if (!hasMore || reachedCursor) break
      }
    } catch (err) {
      // Strategy 2 from the spec: the build rejected combined criteria → group filter only, cut off client-side
      if (useCombined && err instanceof AdapterError && err.code === 'error') {
        this.cursorStrategy = 'client'
        return this.listAll(base, sinceMs)
      }
      throw err
    }
    return out
  }

  async listQueue(q: QueueQuery): Promise<ExternalRequestSummary[]> {
    const sinceMs = q.updatedSince ? Date.parse(q.updatedSince) : undefined
    const bases: Criterion[] = q.groupNames.map((g) => ({ field: 'group.name', condition: 'is', value: g }))
    // TODO(verify): technician filter by email_id or name
    if (q.teamAccount?.email) bases.push({ field: 'technician.email_id', condition: 'is', value: q.teamAccount.email })

    const byId = new Map<string, ExternalRequestSummary>()
    for (const base of bases) {
      for (const r of await this.listAll(base, Number.isFinite(sinceMs) ? sinceMs : undefined)) byId.set(r.externalId, r)
    }
    const closed = new Set((q.closedStatuses ?? []).map((s) => s.toLowerCase()))
    return [...byId.values()].filter((r) => q.includeClosed || !r.status || !closed.has(r.status.toLowerCase()))
  }

  async getRequest(externalId: string): Promise<ExternalRequestDetail> {
    const data = await this.client.get<Raw>(`/requests/${encodeURIComponent(externalId)}`)
    if (!data.request) throw new AdapterError('not_found', 'Request not found', 404)
    return normalizeRequest(data.request)
  }

  async findByDisplayId(displayId: string): Promise<ExternalRequestSummary | null> {
    // TODO(verify): whether /requests/{display_id} works or display_id has to be searched
    try {
      return await this.getRequest(displayId)
    } catch (err) {
      if (!(err instanceof AdapterError) || err.code !== 'not_found') throw err
    }
    const { rows } = await this.listPage([{ field: 'display_id', condition: 'is', value: displayId }], 1)
    return rows[0] ? normalizeRequest(rows[0]) : null
  }

  async getConversations(externalId: string, opts: { metadataOnly?: boolean } = {}): Promise<ExternalConversation[]> {
    // TODO(verify): list fields and the content endpoint (content_url) – content loading follows in Phase 1
    const data = await this.client.get<Raw>(`/requests/${encodeURIComponent(externalId)}/conversations`)
    const list = Array.isArray(data.conversations) ? data.conversations : []
    return list.map((c) => normalizeConversation(c, { metadataOnly: opts.metadataOnly ?? true }))
  }

  /** Admin diagnosis: which fields exist for a known ticket – values are never returned */
  async diagnose(displayId: string): Promise<RequestDiagnosis> {
    let raw: Raw | undefined
    try {
      raw = (await this.client.get<Raw>(`/requests/${encodeURIComponent(displayId)}`)).request as Raw | undefined
    } catch (err) {
      if (!(err instanceof AdapterError) || err.code !== 'not_found') throw err
      raw = (await this.listPage([{ field: 'display_id', condition: 'is', value: displayId }], 1)).rows[0]
    }
    if (!raw) return diagnoseRaw(null, null)
    let convs: Raw[] | null = null
    try {
      const data = await this.client.get<Raw>(`/requests/${encodeURIComponent(String(raw.id))}/conversations`)
      convs = Array.isArray(data.conversations) ? (data.conversations as Raw[]) : []
    } catch { /* conversations endpoint not available → null */ }
    return diagnoseRaw(raw, convs)
  }

  /** Marker source: open requests with udf_fields.<field> = value */
  async listByField(q: { field: string; value: string; limit: number; closedStatuses?: string[] }): Promise<ExternalRequestSummary[]> {
    // TODO(verify): search criteria on UDF fields ('udf_fields.<key>' vs. '<key>') and pick-list values (08_KLAERUNGEN.md)
    const { rows } = await this.listPage([{ field: `udf_fields.${q.field}`, condition: 'is', value: q.value }], 1, { row_count: Math.min(q.limit, PAGE_SIZE) })
    const closed = new Set((q.closedStatuses ?? []).map((s) => s.toLowerCase()))
    return rows.map((raw) => normalizeRequest(raw)).filter((r) => !r.status || !closed.has(r.status.toLowerCase()))
  }

  // ─── Writes (Phase 4) ───
  // Responses are only checked for response_status (sdpClient); whether the change really arrived is
  // decided by the post-check in commandService.ts (fresh GET + comparison), not by the PUT response.

  async setStatus(externalId: string, statusName: string): Promise<void> {
    // TODO(verify): status by name accepted, or does our build need { id } (then resolve via GET /statuses)
    await this.client.put(`/requests/${encodeURIComponent(externalId)}`, { request: { status: { name: statusName } } })
  }

  async setField(externalId: string, fieldKey: string, value: string): Promise<void> {
    // The key comes from the settings; it must look like a field key, never like a path or JSON
    if (!/^[A-Za-z0-9_.-]{1,80}$/.test(fieldKey)) throw new AdapterError('error', 'Invalid field key in the settings')
    // TODO(verify): UDF keys of our instance (udf_sline_…) and whether pick-list fields expect { name: … }
    await this.client.put(`/requests/${encodeURIComponent(externalId)}`, { request: { udf_fields: { [fieldKey]: value } } })
  }

  async assign(externalId: string, to: { groupName?: string; technician?: ExternalPerson }): Promise<void> {
    const request: Raw = {}
    if (to.groupName) request.group = { name: to.groupName }
    // TODO(verify): technician by email_id, name or id; whether a technician outside the target group is accepted
    if (to.technician) request.technician = to.technician.email ? { email_id: to.technician.email } : { name: to.technician.name }
    if (Object.keys(request).length === 0) throw new AdapterError('error', 'Nothing to assign')
    // TODO(verify): PUT /requests/{id}/assign exists in our build (else PUT /requests/{id} with group/technician)
    await this.client.put(`/requests/${encodeURIComponent(externalId)}/assign`, { request })
  }

  async testConnection(q: QueueQuery): Promise<ConnectionTestResult> {
    try {
      if (q.groupNames.length === 0) {
        await this.listPage([], 1, { row_count: 1 })
        return { ok: true, code: 'connected_no_group', message: 'Connected – no team group configured yet', details: { system: 'ServiceDesk Plus' } }
      }
      let count = 0
      const sample: NonNullable<ConnectionTestResult['details']>['sample'] = []
      for (const g of q.groupNames) {
        const page = await this.listPage([{ field: 'group.name', condition: 'is', value: g }], 1, { get_total_count: true })
        count += page.total ?? page.rows.length
        for (const raw of page.rows.slice(0, 5)) {
          const r = normalizeRequest(raw)
          sample.push({ displayId: r.displayId, subject: r.subject, status: r.status, groupName: r.groupName })
        }
      }
      return { ok: true, code: 'connected', message: `Connected · ${count} requests`, details: { system: 'ServiceDesk Plus', count, groups: q.groupNames, sample: sample.slice(0, 10) } }
    } catch (err) {
      if (err instanceof AdapterError) return { ok: false, code: err.code, message: err.message, details: { system: 'ServiceDesk Plus' } }
      return { ok: false, code: 'error', message: 'Unexpected error', details: { system: 'ServiceDesk Plus' } }
    }
  }
}
