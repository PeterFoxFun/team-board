// Domain types of the support cockpit (server side).
// The frontend mirrors these in src/types/support.ts — keep both in sync.

export type Lane = 'new' | 'us' | 'waiting_external' | 'in_development' | 'waiting_release' | 'ready_to_return' | 'done'
export const LANE_ORDER: Lane[] = ['new', 'us', 'waiting_external', 'in_development', 'waiting_release', 'ready_to_return', 'done']

export type CaseType = 'inquiry' | 'bug' | 'feature' | 'other'
export const CASE_TYPES: CaseType[] = ['inquiry', 'bug', 'feature', 'other']

export type CaseSource = 'queue' | 'inquiry_scan' | 'marker' | 'mailbox' | 'manual'
export type ReturnTarget = 'first_level' | 'release_notes'
export type ActorType = 'user' | 'system' | 'external'

export interface ChecklistStepState {
  done: boolean
  at?: string
  by?: string
  auto?: boolean
  source?: string
  /** Sub-checks of a step, e.g. the prerequisites of the bug playbook */
  checks?: Record<string, boolean>
}
export type ChecklistState = Record<string, ChecklistStepState>

export interface Commitment {
  version: string
  releaseId?: string
  date?: string            // yyyy-MM-dd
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
  type: CaseType
  lane: Lane
  laneChangedAt: string
  isAcute: boolean
  isPrivateHotfix: boolean
  privateHotfixReadyAt?: string
  isViewerTopic: boolean
  needsCustomerDocument: boolean
  nextStep: string
  supportMemberIds: string[]
  skillIds: string[]
  commitment?: Commitment
  returnTarget: ReturnTarget
  checklist: ChecklistState
  source: CaseSource
  inTeamQueue: boolean
  returnedByBoardAt?: string
  effortHours?: number
  closedAt?: string
  createdAt: string
  updatedAt: string
  // Computed per request, never stored:
  unreadCount?: number
  ownership?: 'team' | 'supporter'
  nextStepSuggestion?: string
  links?: SupportCaseLink[]
}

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
  actorType: ActorType
  actorName?: string
  userId?: string
  /** Structured details — never mail contents */
  data: Record<string, unknown>
  createdAt: string
}

export type ReleaseKind = 'regular' | 'hotfix' | 'private'
export type ReleaseStatus = 'planned' | 'released' | 'cancelled'

export interface SupportRelease {
  id: string
  version: string
  kind: ReleaseKind
  plannedDate?: string
  status: ReleaseStatus
  releasedAt?: string
  notes: string
  createdAt: string
  updatedAt: string
}

// ─── Team settings (mirrors docs/support-cockpit/vorlagen/support-settings.example.json) ─

export type ConnectionKind = 'servicedeskplus' | 'mock'
/** Mock data set: 'spec' = fixtures of the specification only, 'extended' = plus additional demo tickets */
export type MockDataset = 'spec' | 'extended'

export interface PersonRef { name: string; email: string }

export interface SupportTeamSettings {
  enabled: boolean
  language: 'de' | 'en'
  dutyResponsibilityTypeName: string
  connection: {
    kind: ConnectionKind
    baseUrl: string
    apiPath: string
    requestUrlPattern: string
    timeoutMs: number
    maxRequestsPerSecond: number
    writeEnabled: boolean
    dryRun: boolean
    mockDataset: MockDataset
  }
  queue: {
    groupNames: string[]
    teamAccount: PersonRef
    closedStatuses: string[]
  }
  statusMap: {
    waitingForDev: string
    waitingForFeature: string
    open: string
  }
  fields: {
    fixedInVersion: string
    softwareVersion: string
    acutePriorities: string[]
  }
  returnTargets: {
    releaseNotes: { groupName: string; technicianEmail: string; mailAddress: string }
  }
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
    releaseNotesIdPattern: string
    internalDomains: string[]
    signature: string
    ccTechnicianOnOutlookReply: boolean
  }
  azure: {
    useRankingConfig: boolean
    mock: boolean
    baseUrl: string
    /** Own connection (when useRankingConfig = false); PAT in secretsEnc.azurePat */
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
    weekdays: number[]       // 0 = Sunday … 6 = Saturday (Date#getDay)
    time: string             // HH:mm
    graceHours: number
    report: {
      enabled: boolean
      statuses: string[]
      excludedGroups: string[]
      excludedFieldValues: Array<{ field: string; value: string }>
    }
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
  sync: {
    intervalMinutes: number
    reconcileEveryRuns: number
    initialLookbackDays: number
    inquiryLookbackDays: number
    azureIntervalMinutes: number
  }
  retention: { doneCaseDays: number }
  /** Team overrides of mail templates (edited via /templates, not via PUT /settings) */
  templates: Record<string, { subject?: string; body: string }>
}

export type SecretKind = 'sdpToken' | 'azurePat' | 'mailboxSecret'
export const SECRET_KINDS: SecretKind[] = ['sdpToken', 'azurePat', 'mailboxSecret']

/** What the API reveals about a stored secret — never the value itself */
export interface MaskedSecret {
  set: boolean
  last4?: string
  /** Stored, but cannot be decrypted with the current SUPPORT_SECRET_KEY */
  unreadable?: boolean
}

// ─── Phase 1: notes, sync, duty ──────────────────────────────────────────────

export interface SupportNote {
  id: string
  caseId: string
  content: string
  authorName: string
  userId?: string
  createdAt: string
  updatedAt: string
}

export interface SyncStateRow {
  teamId: string
  source: string
  lastRunAt?: string
  lastSuccessAt?: string
  cursor?: string
  runCount: number
  error?: string
  errorSince?: string
}

export interface DutyPerson {
  memberId: string
  name: string
  avatarColor: string
  email?: string
}

export interface DutyInfo {
  typeName: string
  current?: DutyPerson & { assignmentId: string; startDate: string; endDate: string }
  deputy?: DutyPerson & { auto: boolean; mostlyAbsent: boolean }
  next?: DutyPerson & { startDate: string }
  deputyActive: boolean
  deputyActiveUntil?: string
  handoverAckAt?: string
  handoverAckBy?: string
  /** The acknowledgement refers to the current assignment */
  handoverAcked: boolean
}
