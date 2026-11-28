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
  /** Previous holder of the duty (handover "from") */
  previous?: SupportDutyPerson & { endDate: string }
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
  /** Demo events/reset available (mock + SUPPORT_DEV_ENDPOINTS=true + not production) */
  simulationAvailable: boolean
  dutyTypeName: string
  duty: SupportDutyInfo
  counts: { open: number; newForMe: number; acute: number; us: number; readyToReturn: number; commitmentsDue: number; commitmentsOverdue: number }
  sync: SupportSyncInfo
  /** Next (or running) support meeting; today = on the local day of the request */
  meeting: { at: string; today: boolean } | null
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
  meeting: { current: string; windowStart: string; next: string; today: boolean; changedCount: number } | null
  commitments: Array<{
    version: string
    date?: string
    state: SupportCommitmentState | 'none'
    cases: Array<{ id: string; displayId: string; subject: string; lane: SupportLane }>
  }>
  oldestUs: { id: string; displayId: string; subject: string; since: string; isViewerTopic: boolean } | null
  acuteCases: Array<{ id: string; displayId: string; since: string }>
}

// ─── Status reports: meeting status and handover (server: report.ts) ─────────

export type SupportReportMark = 'new' | 'changed'

export interface SupportReportItem {
  id: string
  displayId: string
  subject: string
  type: SupportCaseType
  lane: SupportLane
  since: string
  isAcute: boolean
  isPrivateHotfix: boolean
  newReply: boolean
  nextStep: string
  nextStepSuggestion?: string
  commitment?: SupportCommitment
  mark?: SupportReportMark
}

export type SupportMeetingSectionKey = 'acute' | 'us' | 'waiting_external' | 'development' | 'ready_to_return' | 'done'
export type SupportHandoverSectionKey = 'watch' | 'us' | 'waiting_external' | 'development' | 'ready_to_return'

export interface SupportReportSection<K extends string = string> { key: K; items: SupportReportItem[] }

export interface SupportMeetingStatus {
  meetingAt: string
  windowStart: string
  next: string
  today: boolean
  sections: Array<SupportReportSection<SupportMeetingSectionKey>>
  changedCount: number
}

export interface SupportHandoverCommitment {
  version: string
  date?: string
  communicated: boolean
  dateMoved: boolean
  state: SupportCommitmentState | 'none'
  cases: Array<{ id: string; displayId: string; subject: string; lane: SupportLane }>
}

export interface SupportHandover {
  duty: SupportDutyInfo
  canAck: boolean
  isOnDuty: boolean
  generatedAt: string
  sections: Array<SupportReportSection<SupportHandoverSectionKey>>
  commitments: SupportHandoverCommitment[]
  openCount: number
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
  /** Set/change (null = clear). Changing a communicated commitment marks it as "date moved". */
  commitment?: { version: string; date?: string; communicated?: boolean } | null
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
  returnTargets: { releaseNotes: { groupName: string; technicianEmail: string; mailAddress: string }; firstLevel: { groupName: string } }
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
  /** Deny-by-default: settings paths non-admins may change (currently none) */
  teamEditablePaths: string[]
  presets: { demo: DeepPartial<SupportTeamSettings> }
  updatedAt: string | null
  updatedBy: string | null
  /** smtp = real mails, json = dev fallback (only logged), demo = demo mode, mails are only logged even with SMTP, none = mails off */
  mailTransport: 'smtp' | 'json' | 'demo' | 'none'
  /** Secrets removed by this save because their address changed – enter them again */
  secretsCleared?: Array<'sdpToken' | 'azurePat'>
  /** Last daily retention run: when, and how many done cases it deleted; null = never ran */
  retentionRun?: { lastRunAt: string; day: string; deleted: number } | null
  /** Demo endpoints (simulate/reset) reachable: mock + SUPPORT_DEV_ENDPOINTS=true + not production */
  devEndpoints?: boolean
}

// ─── Phase 2: mails, commands, templates, diagnosis, find support ───────────

export type SupportMailChannel = 'outlook' | 'system' | 'internal'
export type SupportRecipientKind = 'technician' | 'firstTechnician' | 'previousTechnician' | 'releaseNotesTeam' | 'supportTeam' | 'requester' | 'member'

export interface SupportRecipientOption {
  id: string
  kind: SupportRecipientKind
  name: string
  email: string
  external: boolean
  preselected: boolean
  smPo?: boolean
}

export interface SupportChannelOption { channel: SupportMailChannel; available: boolean; reason?: 'no_sdp_mailbox' | 'not_team_owned'; guided?: boolean }

export interface SupportTemplateInfo { key: string; channel: 'outlook' | 'auto' | 'internal'; laneAfter: SupportLane | null; communicatesCommitment: boolean }

export interface SupportMailOptions {
  channels: SupportChannelOption[]
  defaultChannel: SupportMailChannel
  recipients: SupportRecipientOption[]
  templates: SupportTemplateInfo[]
  template: { key: string; laneAfter: SupportLane | null; communicatesCommitment: boolean; body: string; subject?: string } | null
  from: { name?: string; email: string }
  sdpMailbox: string
  commitment: SupportCommitment | null
  ownership: 'team' | 'supporter'
}

export interface SupportMailRequest {
  channel: SupportMailChannel
  templateKey?: string
  recipients: string[]
  extraAddresses?: string[]
  subject?: string
  body?: string
  laneAfter?: SupportLane | null
  saveCommitment?: { version: string; date?: string }
  confirmExternal?: boolean
  confirmPlaceholders?: boolean
}

export interface SupportAddress { name?: string; email: string }
export type SupportSendBlocker = 'no_recipients' | 'invalid_address' | 'confirm_external' | 'confirm_placeholders' | 'channel_unavailable'

export interface SupportMailPreview {
  from: string
  replyTo: string | null
  to: SupportAddress[]
  cc: SupportAddress[]
  notifiedBySystem: SupportAddress[]
  subject: string
  body: string
  html: string
  channel: SupportMailChannel
  missingPlaceholders: string[]
  externalRecipients: string[]
  invalidAddresses: string[]
  warnings: string[]
  blocker: SupportSendBlocker | null
}

export interface SupportMailSendResult { outboxId: string; status: 'sent' | 'logged' | 'manual_confirmed'; case: SupportCaseListItem }

export type SupportCommandId =
  | 'triage' | 'mark_waiting_for_dev' | 'request_info' | 'answer_inquiry' | 'take_over' | 'return_to_first_level'
  | 'hand_to_release_notes' | 'notify_hotfix' | 'redirect_dcm' | 'escalate_acute'
export type SupportPrecondition = 'hasCommitment' | 'hasFirstTechnician' | 'hasReleaseNotesTarget'

export interface SupportCommandAvailability { id: SupportCommandId; applies: boolean; unmet: SupportPrecondition[] }

export interface SupportCommandStep {
  key: string
  kind: 'setField' | 'assign' | 'setStatus' | 'mail' | 'local'
  /** api = the board writes it via the team account (Phase 4) */
  mode: 'api' | 'manual' | 'board' | 'local'
  optional: boolean
  /** API command, but this step has to be done by hand */
  manualReason?: 'not_supported' | 'not_configured'
  params: Record<string, string>
  before?: string
  after?: string
  deepLink?: string
  copyValue?: string
  mail?: {
    channel: SupportMailChannel
    templateKey: string
    to: string[]
    subject: string
    body: string
    missingPlaceholders: string[]
    externalRecipients: string[]
    blocked?: 'no_recipients' | 'channel_unavailable'
  }
}

export interface SupportCommandPreview {
  commandId: SupportCommandId
  mode: 'api' | 'manual'
  reasonIfManual?: 'write_disabled' | 'not_supported' | 'no_permission' | 'no_timestamp'
  /** The user may switch between automatic and guided */
  apiAvailable: boolean
  /** API mode in test mode: support-system steps are only logged */
  dryRun: boolean
  expectedExternalUpdatedAt: string | null
  unmet: SupportPrecondition[]
  usesCommitment: boolean
  next?: SupportCommandId
  steps: SupportCommandStep[]
  stale: boolean
}

export interface SupportCommandOverrides {
  version?: string
  bodies?: Record<string, string>
  skip?: string[]
  commitment?: { version: string; date?: string }
}

export type SupportCommandMode = 'api' | 'manual'

export interface SupportCommandResult {
  results: Array<{ key: string; ok: boolean; skipped?: boolean; status?: string; error?: string }>
  next: SupportCommandId | null
  mode: SupportCommandMode
  dryRun: boolean
  /** API mode: the ticket was reloaded and shows what was written */
  verified: boolean
  case: SupportCaseListItem
}

/** 409 of an API command: the ticket changed in the support system since the preview */
export interface SupportCommandConflict { updatedAt: string | null; status?: string; technicianName?: string }

export interface SupportTemplateEntry {
  key: string
  channel: 'outlook' | 'auto' | 'internal'
  recipients: string[]
  laneAfter: SupportLane | null
  communicatesCommitment: boolean
  subject: string | null
  body: string
  defaultSubject: string | null
  defaultBody: string
  overridden: boolean
}

export interface SupportTemplatesResponse {
  templates: SupportTemplateEntry[]
  variables: string[]
  freeTextVariables: string[]
  example: Record<string, unknown>
}

export interface SupportDiagnosis {
  found: boolean
  fields: Array<{ key: string; present: boolean }>
  udfKeys: string[]
  conversations: { count: number; withRecipients: boolean; withCc: boolean; withContentUrl: boolean; withBody: boolean } | null
  sources: { conversationScan: { possible: boolean; active: boolean }; marker: { possible: boolean; active: boolean } }
}

export interface SupportSupportCandidate {
  memberId: string
  name: string
  avatarColor: string
  hasEmail: boolean
  levels: Record<string, number>
  maxLevel: number
  daysOff: number
  workingDays: number
  openCases: number
  onDuty: boolean
  supporting: boolean
}

export interface SupportFindSupportResponse { skills: Array<{ id: string; name: string }>; candidates: SupportSupportCandidate[] }

export type SupportTestCode =
  | 'connected' | 'connected_no_group' | 'missing_base_url' | 'missing_token' | 'unauthorized'
  | 'not_found' | 'unreachable' | 'tls' | 'timeout' | 'error' | 'token_reentry'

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
