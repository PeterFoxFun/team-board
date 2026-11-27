// Frontend types of the support cockpit – mirror of server/src/support/types.ts (keep in sync).

export type SupportLane = 'new' | 'us' | 'waiting_external' | 'in_development' | 'waiting_release' | 'ready_to_return' | 'done'
export type SupportCaseType = 'inquiry' | 'bug' | 'feature' | 'other'
export type SupportCaseSource = 'queue' | 'inquiry_scan' | 'marker' | 'mailbox' | 'manual'
export type SupportReturnTarget = 'first_level' | 'release_notes'
export type SupportFlag = 'isAcute' | 'isPrivateHotfix' | 'isViewerTopic' | 'needsCustomerDocument'

export interface SupportChecklistStepState {
  done: boolean
  at?: string
  by?: string
  auto?: boolean
  source?: string
  checks?: Record<string, boolean>
}

export interface SupportCommitment {
  version: string
  date?: string
  communicatedAt?: string
  communicatedBy?: string
  dateMoved: boolean
}

export interface SupportCaseLink {
  id: string
  caseId: string
  kind: 'azure_workitem' | 'known_error' | 'url'
  ref: string
  title?: string
  state?: string
  workItemType?: string
  assignedTo?: string
  iterationPath?: string
  url?: string
  autoDetected: boolean
  lastCheckedAt?: string
  createdAt: string
}

export interface SupportCase {
  id: string
  system: string
  externalId: string
  displayId: string
  subject: string
  requesterName?: string
  accountName?: string
  technicianName?: string
  technicianEmail?: string
  groupName?: string
  externalStatus?: string
  priority?: string
  externalCreatedAt?: string
  externalUpdatedAt?: string
  firstTechnicianName?: string
  firstTechnicianEmail?: string
  softwareVersion?: string
  fixedInVersion?: string
  hasAttachments: boolean
  conversationCount: number
  lastConversationAt?: string
  lastInboundAt?: string
  lastInboundFrom?: string
  type: SupportCaseType
  lane: SupportLane
  laneChangedAt: string
  isAcute: boolean
  isPrivateHotfix: boolean
  privateHotfixReadyAt?: string
  isViewerTopic: boolean
  needsCustomerDocument: boolean
  nextStep: string
  supportMemberIds: string[]
  skillIds: string[]
  commitment?: SupportCommitment
  returnTarget: SupportReturnTarget
  checklist: Record<string, SupportChecklistStepState>
  source: SupportCaseSource
  inTeamQueue: boolean
  closedAt?: string
  createdAt: string
  updatedAt: string
}

/** Case as lists and boards get it (server: overview.ts decorateCases) */
export interface SupportCaseListItem extends SupportCase {
  unreadCount: number
  /** Unread inbound mail ("new reply") */
  newReply: boolean
  ownership: 'team' | 'supporter'
  /** Key of the current checklist step */
  nextStepSuggestion?: string
  /** Bug/feature that is no longer assigned to the team (R8 hint) */
  leftTeam: boolean
  azure: Array<{ ref: string; state?: string; type?: string; title?: string }>
}

// ─── Events, notes, conversations ─────────────────────────────────────────────

export type SupportActorType = 'user' | 'system' | 'external'

export type SupportEventKind =
  | 'case_created' | 'inbound_mail' | 'reopened' | 'lane_changed'
  | 'external_status_changed' | 'external_assignee_changed' | 'left_team_queue'
  | 'mail_sent' | 'command_executed'
  | 'azure_linked' | 'azure_state_changed'
  | 'commitment_set' | 'commitment_communicated' | 'commitment_date_moved' | 'commitment_due'
  | 'release_published' | 'private_hotfix_ready' | 'acute_set'
  | 'note_added' | 'checklist_step' | 'meeting_note' | 'sync_failed'

export interface SupportEvent {
  id: string
  caseId: string | null
  kind: SupportEventKind
  actorType: SupportActorType
  actorName?: string
  userId?: string
  /** Structured details – never mail contents */
  data: Record<string, unknown>
  createdAt: string
}

export interface SupportNote {
  id: string
  caseId: string
  content: string
  authorName: string
  userId?: string
  createdAt: string
  updatedAt: string
}

export interface SupportExternalPerson { name: string; email?: string }

/** Loaded live from the support system, never stored */
export interface SupportConversation {
  id: string
  direction: 'in' | 'out' | 'system'
  kind?: string
  from?: SupportExternalPerson
  to: SupportExternalPerson[]
  cc: SupportExternalPerson[]
  subject?: string
  sentAt: string
  bodyText?: string
  quotedText?: string
  hasAttachments: boolean
  webUrl?: string
}

// ─── Checklist (evaluated playbook) ───────────────────────────────────────────

export type SupportStepKind = 'manual' | 'auto' | 'info'

export interface SupportEvaluatedStep {
  key: string
  kind: SupportStepKind
  /** German fallback; the UI uses support.playbook.<type>.steps.<key> */
  label: string
  optional: boolean
  /** command:<id> | compose:<templateKey> | azure_prefill | findSupport | markPrivateHotfixReady | openSdp */
  action?: string
  actionWhen?: 'checks_incomplete'
  checks?: Array<{ key: string; label: string; done: boolean }>
  done: boolean
  auto: boolean
  source?: { kind: string; ref?: string }
  at?: string
  by?: string
  current: boolean
}

export interface SupportEvaluatedChecklist {
  type: SupportCaseType
  steps: SupportEvaluatedStep[]
  progress: { done: number; total: number }
  currentStepKey?: string
  readyForDone: boolean
}

export interface SupportCaseDetail {
  case: SupportCaseListItem
  links: SupportCaseLink[]
  notes: SupportNote[]
  checklist: SupportEvaluatedChecklist
  /** Before this visit – newer timeline entries are marked as new */
  lastReadAt: string | null
  sdpUrl?: string
  azure: { connected: boolean; prefillAvailable: boolean }
}

// ─── Duty, summary, overview ──────────────────────────────────────────────────

export interface SupportDutyPerson {
  memberId: string
  name: string
  avatarColor: string
  email?: string
}

export interface SupportDutyInfo {
  typeName: string
  current?: SupportDutyPerson & { assignmentId: string; startDate: string; endDate: string }
  deputy?: SupportDutyPerson & { auto: boolean; mostlyAbsent: boolean }
  next?: SupportDutyPerson & { startDate: string }
  deputyActive: boolean
  deputyActiveUntil?: string
  handoverAckAt?: string
  handoverAckBy?: string
  handoverAcked: boolean
}

export interface SupportSyncInfo {
  lastSuccessAt?: string
  lastRunAt?: string
  error?: string
  errorSince?: string
  running: boolean
}

export interface SupportSummary {
  configured: true
  system: 'mock' | 'sdp'
  simulationAvailable: boolean
  dutyTypeName: string
  duty: SupportDutyInfo
  counts: { open: number; newForMe: number; acute: number; us: number; readyToReturn: number; commitmentsDue: number; commitmentsOverdue: number }
  sync: SupportSyncInfo
}

export type SupportSummaryResponse = SupportSummary | { configured: false }

export type SupportCommitmentState = 'planned' | 'due' | 'overdue'

export interface SupportOverview {
  summary: SupportSummary
  laneCounts: Record<SupportLane, { count: number; oldestSince?: string }>
  actionNeeded: { items: SupportCaseListItem[]; total: number }
  feed: Array<{
    case: { id: string; displayId: string; subject: string; type: SupportCaseType; lane: SupportLane; isAcute: boolean }
    events: SupportEvent[]
  }>
  meeting: { current: string; windowStart: string; next: string } | null
  commitments: Array<{
    version: string
    date?: string
    state: SupportCommitmentState | 'none'
    cases: Array<{ id: string; displayId: string; subject: string; lane: SupportLane }>
  }>
  oldestUs: { id: string; displayId: string; subject: string; since: string; isViewerTopic: boolean } | null
  acuteCases: Array<{ id: string; displayId: string; since: string }>
}

export interface SupportLookupResult {
  displayId: string
  existingCaseId: string | null
  request: { displayId: string; subject: string; status?: string; technician?: string; groupName?: string } | null
  suggestedType: SupportCaseType
}

export interface SupportSyncResult {
  started: boolean
  ok?: boolean
  error?: string | null
  lastSuccessAt: string | null
  throttled?: boolean
}

/** Fields that PATCH /cases/:id accepts */
export interface SupportCasePatch {
  lane?: SupportLane
  type?: SupportCaseType
  nextStep?: string
  isAcute?: boolean
  isPrivateHotfix?: boolean
  isViewerTopic?: boolean
  needsCustomerDocument?: boolean
  supportMemberIds?: string[]
  returnTarget?: SupportReturnTarget
  checklist?: { step: string; done?: boolean; checks?: Record<string, boolean> }
  /** "Take" a new case without changing anything else */
  triage?: boolean
}

// ─── Settings ─────────────────────────────────────────────────────────────────

export type SupportConnectionKind = 'servicedeskplus' | 'mock'
export type SupportMockDataset = 'spec' | 'extended'
export interface SupportPersonRef { name: string; email: string }

export interface SupportTeamSettings {
  enabled: boolean
  language: 'de' | 'en'
  dutyResponsibilityTypeName: string
  connection: {
    kind: SupportConnectionKind
    baseUrl: string
    apiPath: string
    requestUrlPattern: string
    timeoutMs: number
    maxRequestsPerSecond: number
    writeEnabled: boolean
    dryRun: boolean
    mockDataset: SupportMockDataset
  }
  queue: { groupNames: string[]; teamAccount: SupportPersonRef; closedStatuses: string[] }
  statusMap: { waitingForDev: string; waitingForFeature: string; open: string }
  fields: { fixedInVersion: string; softwareVersion: string; acutePriorities: string[] }
  returnTargets: { releaseNotes: { groupName: string; technicianEmail: string; mailAddress: string } }
  inquiryDetection: {
    conversationScan: { enabled: boolean; devAddresses: string[]; maxRequestsPerRun: number; fetchDetails: boolean }
    marker: { enabled: boolean; field: string; value: string }
    mailbox: { enabled: boolean; kind: 'graph' | 'ews' | 'imap'; mailbox: string; folder: string; tenantId: string; clientId: string }
  }
  mail: {
    fromAddress: string
    fromName: string
    replyTo: string
    sdpMailbox: string
    supportTeamAddress: string
    subjectPattern: string
    idPatterns: string[]
    internalDomains: string[]
    signature: string
    ccTechnicianOnOutlookReply: boolean
  }
  azure: {
    useRankingConfig: boolean
    mock: boolean
    baseUrl: string
    /** Own connection (when useRankingConfig = false) */
    organization: string
    project: string
    supportIdField: string
    supportIdFieldType: 'string' | 'integer'
    titleFallback: boolean
    workItemType: string
    descriptionField: string
    titlePattern: string
    areaPath: string
    iterationPath: string
    tags: string
    stateMap: { in_development: string[]; waiting_release: string[] }
  }
  meeting: {
    weekdays: number[]
    time: string
    graceHours: number
  }
  notifications: {
    enabled: boolean
    bundleMinutes: number
    acuteImmediate: boolean
    acuteOnlyOnWorkingDays: boolean
    morningSummary: { enabled: boolean; time: string }
    workingDays: number[]
    quietHours: { from: string; to: string }
    deputyRule: 'acute_or_active' | 'always' | 'never'
    notifySupportMembers: boolean
    fallbackEmails: string[]
  }
  sync: { intervalMinutes: number; reconcileEveryRuns: number; initialLookbackDays: number; inquiryLookbackDays: number; azureIntervalMinutes: number }
  retention: { doneCaseDays: number }
  templates: Record<string, { subject?: string; body: string }>
}

export type SupportSecretKind = 'sdpToken' | 'azurePat' | 'mailboxSecret'
export interface SupportMaskedSecret { set: boolean; last4?: string; unreadable?: boolean }

export type DeepPartial<T> = { [K in keyof T]?: T[K] extends Array<infer U> ? U[] : T[K] extends object ? DeepPartial<T[K]> : T[K] }

export interface SupportSettingsResponse {
  configured: boolean
  stored: boolean
  config: SupportTeamSettings
  secrets: Record<SupportSecretKind, SupportMaskedSecret>
  secretKeyConfigured: boolean
  writeAllowedForMe: boolean
  isAdmin: boolean
  adminOnlyPaths: string[]
  presets: { demo: DeepPartial<SupportTeamSettings> }
  updatedAt: string | null
  updatedBy: string | null
}

export type SupportTestCode =
  | 'connected' | 'connected_no_group' | 'missing_base_url' | 'missing_token' | 'unauthorized'
  | 'not_found' | 'unreachable' | 'tls' | 'timeout' | 'error'

export interface SupportConnectionTestResult {
  ok: boolean
  code: SupportTestCode
  message: string
  details?: {
    system: string
    count?: number
    groups?: string[]
    sample?: Array<{ displayId: string; subject: string; status?: string; groupName?: string }>
  }
}
