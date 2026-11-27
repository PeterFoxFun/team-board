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
  releaseId?: string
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
  unreadCount?: number
  ownership?: 'team' | 'supporter'
  nextStepSuggestion?: string
  links?: SupportCaseLink[]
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
    releaseNotesIdPattern: string
    internalDomains: string[]
    signature: string
    ccTechnicianOnOutlookReply: boolean
  }
  azure: {
    useRankingConfig: boolean
    mock: boolean
    baseUrl: string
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
    report: { enabled: boolean; statuses: string[]; excludedGroups: string[]; excludedFieldValues: Array<{ field: string; value: string }> }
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
