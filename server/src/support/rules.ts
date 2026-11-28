// Automatic lane rules R1–R10 of the specification (pure functions, no DB, no HTTP).
// Each function gets the current case (or nothing) plus one signal and returns what should change:
// a new case, a patch and the events to write. Sync and routes only persist these results.
//
// Manual lane changes never go through here. The next *new* signal may change the lane again
// ("a manual change counts until the next event").
import type { ExternalConversation, ExternalPerson, ExternalRequestSummary } from './adapters/adapter'
import type {
  ActorType, CaseSource, Lane, SupportCase, SupportEventKind, SupportTeamSettings,
} from './types'

export interface RuleContext {
  cfg: SupportTeamSettings
  now: string
}

export interface NewEvent {
  kind: SupportEventKind
  actorType: ActorType
  actorName?: string
  userId?: string
  data: Record<string, unknown>
}

/** Everything stored for a new case (id and timestamps are added by the repository) */
export type CaseDraft = Omit<SupportCase, 'id' | 'createdAt' | 'updatedAt' | 'unreadCount' | 'ownership' | 'nextStepSuggestion' | 'links'>

export interface RuleResult {
  create?: CaseDraft
  patch?: Partial<SupportCase>
  events: NewEvent[]
}

const lower = (s?: string) => (s ?? '').trim().toLowerCase()
const system = (kind: SupportEventKind, data: Record<string, unknown>): NewEvent => ({ kind, actorType: 'system', data })

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** A request belongs to the team when it is in a team group or assigned to the team account */
export function isTeamOwned(r: Pick<ExternalRequestSummary, 'groupName' | 'technician'>, cfg: SupportTeamSettings): boolean {
  const groups = new Set(cfg.queue.groupNames.map(lower))
  if (r.groupName && groups.has(lower(r.groupName))) return true
  const account = lower(cfg.queue.teamAccount.email)
  return !!account && lower(r.technician?.email) === account
}

export function isClosedStatus(status: string | undefined, cfg: SupportTeamSettings): boolean {
  return !!status && cfg.queue.closedStatuses.some((s) => lower(s) === lower(status))
}

export function isAcutePriority(priority: string | undefined, cfg: SupportTeamSettings): boolean {
  return !!priority && cfg.fields.acutePriorities.some((p) => lower(p) === lower(priority))
}

/** Fields mirrored from the support system on every sync */
export function mirroredFields(r: ExternalRequestSummary, cfg: SupportTeamSettings): Partial<SupportCase> {
  return {
    displayId: r.displayId,
    subject: r.subject,
    requesterName: r.requester?.name,
    accountName: r.requester?.org,
    technicianName: r.technician?.name,
    technicianEmail: r.technician?.email,
    groupName: r.groupName,
    externalStatus: r.status,
    priority: r.priority,
    externalCreatedAt: r.createdAt,
    externalUpdatedAt: r.updatedAt,
    softwareVersion: cfg.fields.softwareVersion ? r.fields[cfg.fields.softwareVersion] : undefined,
    fixedInVersion: cfg.fields.fixedInVersion ? r.fields[cfg.fields.fixedInVersion] : undefined,
    hasAttachments: r.hasAttachments,
    inTeamQueue: isTeamOwned(r, cfg),
  }
}

/** Patch + event for a lane change made by a rule */
export function laneChange(c: Pick<SupportCase, 'lane'>, to: Lane, rule: string, now: string): RuleResult {
  if (c.lane === to) return { events: [] }
  return {
    patch: { lane: to, laneChangedAt: now, ...(to === 'done' ? { closedAt: now } : {}) },
    events: [system('lane_changed', { from: c.lane, to, rule })],
  }
}

function merge(...results: RuleResult[]): RuleResult {
  return {
    patch: Object.assign({}, ...results.map((r) => r.patch ?? {})),
    events: results.flatMap((r) => r.events),
  }
}

function baseDraft(r: ExternalRequestSummary, ctx: RuleContext, source: CaseSource, system_: string): CaseDraft {
  const m = mirroredFields(r, ctx.cfg)
  return {
    system: system_,
    externalId: r.externalId,
    displayId: r.displayId,
    subject: r.subject,
    requesterName: m.requesterName,
    accountName: m.accountName,
    technicianName: m.technicianName,
    technicianEmail: m.technicianEmail,
    groupName: m.groupName,
    externalStatus: m.externalStatus,
    priority: m.priority,
    externalCreatedAt: m.externalCreatedAt,
    externalUpdatedAt: m.externalUpdatedAt,
    softwareVersion: m.softwareVersion,
    fixedInVersion: m.fixedInVersion,
    hasAttachments: r.hasAttachments,
    conversationCount: 0,
    type: 'bug',
    lane: 'new',
    laneChangedAt: ctx.now,
    isAcute: false,
    isPrivateHotfix: false,
    isViewerTopic: false,
    needsCustomerDocument: false,
    nextStep: '',
    supportMemberIds: [],
    skillIds: [],
    returnTarget: 'first_level',
    checklist: {},
    source,
    inTeamQueue: m.inTeamQueue ?? false,
  }
}

// ─── R1: new request in the team queue ────────────────────────────────────────

/**
 * Type bug; with status "waiting for feature" type feature in lane in_development, otherwise lane new.
 * Acute is suggested from the priority. Already closed requests (initial import with history) start as done (R9).
 */
export function caseFromQueueItem(r: ExternalRequestSummary, ctx: RuleContext, opts: { system: string; firstTechnician?: ExternalPerson }): RuleResult {
  const draft = baseDraft(r, ctx, 'queue', opts.system)
  const isFeature = lower(r.status) === lower(ctx.cfg.statusMap.waitingForFeature)
  draft.type = isFeature ? 'feature' : 'bug'
  draft.lane = isFeature ? 'in_development' : 'new'
  draft.firstTechnicianName = opts.firstTechnician?.name
  draft.firstTechnicianEmail = opts.firstTechnician?.email
  const events: NewEvent[] = [system('case_created', { source: 'queue', type: draft.type })]
  if (isAcutePriority(r.priority, ctx.cfg)) {
    draft.isAcute = true
    events.push(system('acute_set', { by: 'system', priority: r.priority }))
  }
  if (isClosedStatus(r.status, ctx.cfg)) {
    draft.lane = 'done'
    draft.closedAt = ctx.now
  }
  return { create: draft, events }
}

// ─── R2: inquiry signal ───────────────────────────────────────────────────────

/** The ticket stays with the supporter; the case only tracks our answer */
export function caseFromInquiry(r: ExternalRequestSummary, ctx: RuleContext, opts: { system: string; source: CaseSource; signal?: string }): RuleResult {
  const draft = baseDraft(r, ctx, opts.source, opts.system)
  draft.type = 'inquiry'
  draft.lane = 'new'
  return { create: draft, events: [system('case_created', { source: opts.source, type: 'inquiry', ...(opts.signal ? { signal: opts.signal } : {}) })] }
}

// ─── R3: new inbound mail ─────────────────────────────────────────────────────

export type ConversationRole = 'own' | 'support' | 'customer' | 'unknown' | 'system'

/**
 * Who wrote a conversation entry. Our own mails (team sender / team account) never count as an answer,
 * automatic notifications neither.
 */
export function classifyConversation(conv: Pick<ExternalConversation, 'direction' | 'from'>, cfg: SupportTeamSettings, requesterEmail?: string): ConversationRole {
  if (conv.direction === 'system') return 'system'
  const from = lower(conv.from?.email)
  const own = [cfg.mail.fromAddress, cfg.queue.teamAccount.email].map(lower).filter(Boolean)
  if (from && own.includes(from)) return 'own'
  if (!from) return 'unknown'
  if (requesterEmail && from === lower(requesterEmail)) return 'customer'
  const domain = from.split('@')[1] ?? ''
  const internal = cfg.mail.internalDomains.map(lower)
  if (internal.length === 0) return 'unknown'
  return internal.includes(domain) ? 'support' : 'customer'
}

/**
 * Who wrote an inbound mail, as stored in the DB (case + event) – SEC-21 / 06 §4: never the full
 * address of the requester. The display name if there is one, otherwise the address with the local
 * part masked ("p…@customer.example"), otherwise nothing.
 */
export function senderLabel(from?: ExternalPerson): string | undefined {
  const name = from?.name?.trim()
  if (name) return name
  const email = from?.email?.trim() ?? ''
  const at = email.lastIndexOf('@')
  if (at < 1 || at === email.length - 1) return undefined
  return `${email[0]}…@${email.slice(at + 1)}`
}

/** Marks the new answer; waiting_external/done → us ("reopened") */
export function applyInboundMail(
  c: Pick<SupportCase, 'lane'>,
  mail: { from?: ExternalPerson; role: 'support' | 'customer' | 'unknown'; at: string; conversationId: string },
  ctx: RuleContext,
): RuleResult {
  const base: RuleResult = {
    patch: { lastInboundAt: mail.at, lastInboundFrom: senderLabel(mail.from) },
    events: [{ kind: 'inbound_mail', actorType: 'external', actorName: mail.from?.name?.trim() || undefined, data: { from: senderLabel(mail.from), fromRole: mail.role, at: mail.at, conversationId: mail.conversationId } }],
  }
  if (c.lane !== 'waiting_external' && c.lane !== 'done') return base
  const reopened: RuleResult = { patch: { closedAt: undefined }, events: [system('reopened', { fromLane: c.lane })] }
  return merge(base, reopened, laneChange(c, 'us', 'R3', ctx.now))
}

// ─── Changes in the support system: R8 (left the team) and R9 (closed) ───────

export function applyExternalUpdate(c: SupportCase, r: ExternalRequestSummary, ctx: RuleContext): RuleResult {
  const m = mirroredFields(r, ctx.cfg)
  const events: NewEvent[] = []
  const results: RuleResult[] = []

  if (lower(c.externalStatus) !== lower(r.status) && r.status) {
    events.push(system('external_status_changed', { from: c.externalStatus ?? null, to: r.status }))
  }
  const techChanged = lower(c.technicianEmail ?? c.technicianName) !== lower(r.technician?.email ?? r.technician?.name)
  const groupChanged = lower(c.groupName) !== lower(r.groupName)
  if (techChanged || groupChanged) {
    events.push(system('external_assignee_changed', {
      fromTech: c.technicianName ?? null, toTech: r.technician?.name ?? null, fromGroup: c.groupName ?? null, toGroup: r.groupName ?? null,
    }))
  }

  // R8: the request left the team (bugs and feature monitoring only – inquiries never belonged to us)
  if (c.inTeamQueue && m.inTeamQueue === false && (c.type === 'bug' || c.type === 'feature')) {
    events.push(system('left_team_queue', { now: r.technician?.name ?? r.groupName ?? null }))
    if (c.returnedByBoardAt) results.push(laneChange(c, 'done', 'R8', ctx.now))
  }

  // R9: closed or resolved in the support system
  if (isClosedStatus(r.status, ctx.cfg) && !isClosedStatus(c.externalStatus, ctx.cfg)) {
    results.push(laneChange(c, 'done', 'R9', ctx.now))
  }

  const lanePatch = merge(...results)
  return { patch: { ...m, ...lanePatch.patch }, events: [...events, ...lanePatch.events] }
}

// ─── R5: Azure DevOps work item linked or its state changed ──────────────────

/** Azure state → lane via the configurable mapping; unknown states → null (no change) */
export function laneForAzureState(state: string | undefined, cfg: SupportTeamSettings): Lane | null {
  if (!state) return null
  const s = lower(state)
  if (cfg.azure.stateMap.waiting_release.some((x) => lower(x) === s)) return 'waiting_release'
  if (cfg.azure.stateMap.in_development.some((x) => lower(x) === s)) return 'in_development'
  return null
}

export function applyAzureState(
  c: Pick<SupportCase, 'lane' | 'commitment'>,
  item: { id: string; from?: string; to: string },
  ctx: RuleContext,
): RuleResult {
  const events: NewEvent[] = []
  if (item.from !== undefined && lower(item.from) !== lower(item.to)) {
    events.push(system('azure_state_changed', { id: item.id, from: item.from, to: item.to }))
  }
  // Closed and ready-to-return cases are never moved back by Azure
  if (c.lane === 'done' || c.lane === 'ready_to_return') return { events }
  const target = laneForAzureState(item.to, ctx.cfg)
  if (!target) return { events }
  // Bug still in development: never pull a case back from waiting_release
  if (target === 'in_development' && c.lane === 'waiting_release') return { events }
  const change = laneChange(c, target, 'R5', ctx.now)
  return { patch: change.patch, events: [...events, ...change.events] }
}

// ─── R2: inquiry signal on an already known case ─────────────────────────────

/**
 * Unknown ticket → new inquiry case (caseFromInquiry). Known ticket: an open case is left alone
 * (the signal is a duplicate); a closed inquiry is opened again in lane new.
 */
export function applyInquirySignal(
  c: Pick<SupportCase, 'lane' | 'type'> | null,
  r: ExternalRequestSummary,
  ctx: RuleContext,
  opts: { system: string; source: CaseSource; signal?: string },
): RuleResult {
  if (!c) return caseFromInquiry(r, ctx, opts)
  if (c.lane !== 'done' || c.type !== 'inquiry') return { events: [] }
  const reopened: RuleResult = { patch: { closedAt: undefined }, events: [system('reopened', { fromLane: c.lane, source: opts.source })] }
  return merge(reopened, laneChange(c, 'new', 'R2', ctx.now))
}

// ─── Commitments (version as free text + date) ───────────────────────────────

export interface CommitmentInput { version: string; date?: string; communicated?: boolean }
interface UserActor { actorName: string; userId?: string }
const user = (a: UserActor, kind: SupportEventKind, data: Record<string, unknown>): NewEvent => ({ kind, actorType: 'user', actorName: a.actorName, userId: a.userId, data })

/**
 * Sets, changes or clears the commitment. Changing version or date of a commitment that was already
 * communicated marks it as "date moved": the board then proposes the template date_changed.
 */
export function applyCommitmentInput(c: Pick<SupportCase, 'commitment'>, input: CommitmentInput | null, actor: UserActor, now: string): RuleResult {
  const prev = c.commitment
  if (!input) return prev ? { patch: { commitment: undefined }, events: [user(actor, 'commitment_set', { version: null })] } : { events: [] }
  const version = input.version.trim()
  const date = input.date || undefined
  const events: NewEvent[] = []
  const changed = !prev || prev.version !== version || (prev.date ?? '') !== (date ?? '')
  let communicatedAt = prev?.communicatedAt
  let communicatedBy = prev?.communicatedBy
  let dateMoved = prev?.dateMoved ?? false

  if (changed) {
    events.push(user(actor, 'commitment_set', { version, date: date ?? null }))
    if (prev?.communicatedAt) {
      dateMoved = true
      events.push(user(actor, 'commitment_date_moved', { version, date: date ?? null, oldVersion: prev.version, oldDate: prev.date ?? null }))
    }
  }
  if (input.communicated === true && !communicatedAt) {
    communicatedAt = now
    communicatedBy = actor.actorName
    dateMoved = false
    events.push(user(actor, 'commitment_communicated', { version, date: date ?? null }))
  } else if (input.communicated === false && communicatedAt) {
    communicatedAt = undefined
    communicatedBy = undefined
    dateMoved = false
  }
  if (!changed && events.length === 0 && communicatedAt === prev?.communicatedAt) return { events: [] }
  return { patch: { commitment: { version, date, communicatedAt, communicatedBy, dateMoved } }, events }
}

/** The commitment reached the supporter (mail with a commitment template or a confirmed command step) */
export function markCommitmentCommunicated(c: Pick<SupportCase, 'commitment'>, actor: UserActor, now: string): RuleResult {
  const cm = c.commitment
  if (!cm) return { events: [] }
  return {
    patch: { commitment: { ...cm, communicatedAt: now, communicatedBy: actor.actorName, dateMoved: false } },
    events: [user(actor, 'commitment_communicated', { version: cm.version, date: cm.date ?? null })],
  }
}

// ─── R4: mail sent through the board ─────────────────────────────────────────

export interface MailSentInfo {
  channel: 'outlook' | 'system' | 'internal'
  templateKey?: string
  /** Lane chosen in the reply dialog ("Afterwards the ball is with"); null = unchanged */
  laneAfter: Lane | null
  communicatesCommitment: boolean
  /** Display data for the timeline (addresses/names only, never the text) */
  display: Record<string, unknown>
}

/** Lane after sending as chosen in the dialog (default from the template) + communicated commitment */
export function applyMailSent(c: Pick<SupportCase, 'lane' | 'commitment'>, mail: MailSentInfo, actor: UserActor, now: string): RuleResult {
  const results: RuleResult[] = [{
    events: [user(actor, 'mail_sent', { channel: mail.channel, templateKey: mail.templateKey ?? null, ...mail.display })],
  }]
  if (mail.communicatesCommitment) results.push(markCommitmentCommunicated(c, actor, now))
  if (mail.laneAfter) {
    const change = laneChange(c, mail.laneAfter, 'R4', now)
    results.push({ patch: change.patch, events: change.events.map((e) => ({ ...e, actorType: 'user', actorName: actor.actorName, userId: actor.userId })) })
  }
  return merge(...results)
}

// ─── R10: private hotfix reported as ready ───────────────────────────────────

export function applyPrivateHotfixReady(c: Pick<SupportCase, 'lane' | 'isPrivateHotfix' | 'privateHotfixReadyAt'>, actor: UserActor, now: string): RuleResult {
  if (!c.isPrivateHotfix || c.privateHotfixReadyAt) return { events: [] }
  const change = laneChange(c, 'ready_to_return', 'R10', now)
  return {
    patch: { privateHotfixReadyAt: now, ...change.patch },
    events: [user(actor, 'private_hotfix_ready', { by: actor.actorName }), ...change.events.map((e) => ({ ...e, actorType: 'user' as const, actorName: actor.actorName, userId: actor.userId }))],
  }
}
