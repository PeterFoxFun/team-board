// System-neutral interface to a support system (ServiceDesk Plus today, a successor later).
// Rule: nothing outside adapters/ knows SDP field names. Rules, sync and commands only use these DTOs.

export interface AdapterCapabilities {
  listQueue: boolean
  /** Meeting report: requests created in a period */
  listCreatedBetween: boolean
  /** Inquiry scan: requests updated since a point in time */
  listUpdatedSince: boolean
  conversations: boolean
  /** Delivers to/cc per conversation (needed for the inquiry scan) */
  conversationRecipients: boolean
  /** First technician ("Erstaufnahme") can be determined */
  firstTechnician: boolean
  write: { setStatus: boolean; assign: boolean; setField: boolean; reply: boolean }
}

export interface ExternalPerson { name: string; email?: string }

export interface ExternalRequestSummary {
  externalId: string
  displayId: string
  subject: string
  status?: string
  priority?: string
  groupName?: string
  technician?: ExternalPerson
  requester?: ExternalPerson & { org?: string }
  createdAt?: string            // ISO
  updatedAt?: string            // ISO
  hasAttachments: boolean
  /** Normalised extra fields (UDF) by key */
  fields: Record<string, string>
}

export interface ExternalRequestDetail extends ExternalRequestSummary {
  firstTechnician?: ExternalPerson
  conversationCount?: number
}

export interface ExternalConversation {
  id: string
  /** in = from customer/support to the system, out = sent by the system, system = automatic notification */
  direction: 'in' | 'out' | 'system'
  kind?: string
  from?: ExternalPerson
  to: ExternalPerson[]
  cc: ExternalPerson[]
  subject?: string
  sentAt: string                // ISO
  /** Only on live retrieval — NEVER persisted */
  bodyText?: string
  quotedText?: string
  hasAttachments: boolean
  webUrl?: string
}

export interface OutgoingMail { to: ExternalPerson[]; cc: ExternalPerson[]; subject: string; bodyText: string; bodyHtml?: string }

export interface ReportFilter {
  statuses: string[]
  excludedGroups: string[]
  excludedFieldValues: Array<{ field: string; value: string }>
}

export interface QueueQuery {
  updatedSince?: string
  groupNames: string[]
  teamAccount?: ExternalPerson
  includeClosed?: boolean
  /** Status names counting as closed (from the team settings) */
  closedStatuses?: string[]
}

/** Result of "test connection"; `code` is translated in the UI */
export interface ConnectionTestResult {
  ok: boolean
  code: 'connected' | 'connected_no_group' | 'missing_base_url' | 'missing_token' | 'unauthorized' | 'not_found' | 'unreachable' | 'tls' | 'timeout' | 'error'
  message: string
  details?: {
    system: string
    count?: number
    groups?: string[]
    /** A few recent requests so the team can check the mapping (number, subject, status only) */
    sample?: Array<{ displayId: string; subject: string; status?: string; groupName?: string }>
  }
}

export interface SupportSystemAdapter {
  readonly kind: 'servicedeskplus' | 'mock' | string
  /** Value stored in support_cases.system */
  readonly system: string
  readonly capabilities: AdapterCapabilities
  testConnection(q: QueueQuery): Promise<ConnectionTestResult>
  listQueue(q: QueueQuery): Promise<ExternalRequestSummary[]>
  listCreatedBetween?(q: { from: string; to: string; filter: ReportFilter }): Promise<ExternalRequestSummary[]>
  listUpdatedSince?(q: { since: string; limit: number; excludeGroups: string[]; openOnly: boolean; closedStatuses?: string[] }): Promise<ExternalRequestSummary[]>
  getRequest(externalId: string): Promise<ExternalRequestDetail>
  findByDisplayId(displayId: string): Promise<ExternalRequestSummary | null>
  getConversations(externalId: string, opts?: { metadataOnly?: boolean }): Promise<ExternalConversation[]>
  setStatus?(externalId: string, statusName: string): Promise<void>
  assign?(externalId: string, to: { groupName?: string; technician?: ExternalPerson }): Promise<void>
  setField?(externalId: string, fieldKey: string, value: string): Promise<void>
  sendReply?(externalId: string, mail: OutgoingMail): Promise<void>
  /** Deep link into the system's web UI */
  requestUrl(externalId: string): string
  /** Field overview of a request without contents (admin diagnosis) */
  diagnose?(displayId: string): Promise<Record<string, unknown>>
}

/** Error with a stable code; the message is safe to show (never contains tokens or raw responses) */
export class AdapterError extends Error {
  constructor(
    readonly code: ConnectionTestResult['code'],
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'AdapterError'
  }
}
