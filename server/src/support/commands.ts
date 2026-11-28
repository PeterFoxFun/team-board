// Commands (04_TECHNIK.md §7): a command bundles the steps of one action, e.g. "return to first level":
// set field, assign, set status, mail. Pure part: definitions, applicability and the step preview.
// Loading, sending and persisting live in commandService.ts.
//
// Modes per step:
//   api    – the board writes to the support system via the adapter (Phase 4, behind writeEnabled)
//   manual – the user does it in the support system (deep link + copy value) and ticks it off
//   board  – the board does it itself on execute (mails via outlook/internal channel)
//   local  – board state only (lane, acute flag, commitment communicated)
//
// Overall mode (04_TECHNIK.md §7): 'api' only when writeEnabled is on, the user may write (admin or
// support-sdp-write) and the adapter can do at least one of the write steps. Steps the adapter cannot do
// (or whose target is not configured) stay manual inside an API command. Mails "from the support system"
// stay manual until sendReply is verified (capability write.reply).
import type { AdapterCapabilities, ExternalPerson, ExternalRequestSummary } from './adapters/adapter'
import { channelOptions, composeMail, defaultChannel, ownershipOf, recipientOptions, type MailChannel, type MailContext } from './mail'
import { resolveTemplate, type MailTemplate } from './templates'
import type { CaseType, Lane, SupportCase, SupportTeamSettings } from './types'

export type StepEffect =
  | { kind: 'setField'; field: 'fixedInVersion' }
  | { kind: 'assign'; to: 'firstTechnician' | 'teamAccount' | 'releaseNotes' }
  | { kind: 'setStatus'; status: 'waitingForDev' | 'waitingForFeature' | 'open' }
  | { kind: 'mail'; templateKey: string; optional?: boolean }
  | { kind: 'local'; lane?: Lane; isAcute?: boolean; commitmentCommunicated?: boolean; returnedByBoard?: boolean }

export type Precondition = 'hasCommitment' | 'hasFirstTechnician' | 'hasReleaseNotesTarget'

export interface CommandDefinition {
  id: string
  appliesTo: { types?: CaseType[]; lanes?: Lane[]; ownership?: 'team' | 'supporter'; flag?: 'isAcute' | 'notAcute' }
  preconditions: Precondition[]
  steps: Array<{ key: string; effect: StepEffect }>
  /** Command whose mail mentions the commitment: the dialog offers version/date fields */
  usesCommitment?: boolean
  /** Proposed follow-up command (notify_hotfix → return_to_first_level) */
  next?: string
}

const OPEN: Lane[] = ['new', 'us', 'waiting_external', 'in_development', 'waiting_release', 'ready_to_return']

export const COMMANDS: CommandDefinition[] = [
  { id: 'triage', appliesTo: { lanes: ['new'] }, preconditions: [], steps: [{ key: 'lane', effect: { kind: 'local', lane: 'us' } }] },
  {
    id: 'mark_waiting_for_dev', appliesTo: { types: ['bug', 'feature'], lanes: OPEN, ownership: 'team' }, preconditions: [], usesCommitment: true,
    steps: [
      { key: 'status', effect: { kind: 'setStatus', status: 'waitingForDev' } },
      { key: 'mail', effect: { kind: 'mail', templateKey: 'bug_registered' } },
      { key: 'local', effect: { kind: 'local', lane: 'in_development', commitmentCommunicated: true } },
    ],
  },
  {
    id: 'request_info', appliesTo: { lanes: OPEN }, preconditions: [],
    steps: [
      { key: 'mail', effect: { kind: 'mail', templateKey: 'prerequisites_missing' } },
      { key: 'local', effect: { kind: 'local', lane: 'waiting_external' } },
    ],
  },
  {
    id: 'answer_inquiry', appliesTo: { types: ['inquiry'], lanes: OPEN }, preconditions: [],
    steps: [
      { key: 'mail', effect: { kind: 'mail', templateKey: 'inquiry_answer' } },
      { key: 'local', effect: { kind: 'local', lane: 'done' } },
    ],
  },
  {
    id: 'take_over', appliesTo: { lanes: OPEN, ownership: 'supporter' }, preconditions: [], usesCommitment: true,
    steps: [
      { key: 'assign', effect: { kind: 'assign', to: 'teamAccount' } },
      { key: 'mail', effect: { kind: 'mail', templateKey: 'takeover' } },
      { key: 'local', effect: { kind: 'local', lane: 'us', commitmentCommunicated: true } },
    ],
  },
  {
    id: 'return_to_first_level', appliesTo: { types: ['bug', 'feature', 'other'], lanes: OPEN }, preconditions: ['hasCommitment', 'hasFirstTechnician'],
    steps: [
      { key: 'field', effect: { kind: 'setField', field: 'fixedInVersion' } },
      { key: 'assign', effect: { kind: 'assign', to: 'firstTechnician' } },
      { key: 'status', effect: { kind: 'setStatus', status: 'open' } },
      { key: 'mail', effect: { kind: 'mail', templateKey: 'return_fixed' } },
      { key: 'local', effect: { kind: 'local', lane: 'done', returnedByBoard: true } },
    ],
  },
  {
    id: 'hand_to_release_notes', appliesTo: { types: ['bug', 'feature', 'other'], lanes: OPEN }, preconditions: ['hasCommitment', 'hasReleaseNotesTarget'],
    steps: [
      { key: 'field', effect: { kind: 'setField', field: 'fixedInVersion' } },
      { key: 'assign', effect: { kind: 'assign', to: 'releaseNotes' } },
      { key: 'mail', effect: { kind: 'mail', templateKey: 'return_release_notes', optional: true } },
      { key: 'local', effect: { kind: 'local', lane: 'done', returnedByBoard: true } },
    ],
  },
  {
    id: 'notify_hotfix', appliesTo: { lanes: OPEN }, preconditions: ['hasCommitment'], next: 'return_to_first_level',
    steps: [
      { key: 'mail', effect: { kind: 'mail', templateKey: 'hotfix_available' } },
      { key: 'local', effect: { kind: 'local', lane: 'ready_to_return' } },
    ],
  },
  {
    id: 'redirect_dcm', appliesTo: { lanes: OPEN }, preconditions: [],
    steps: [
      { key: 'mail', effect: { kind: 'mail', templateKey: 'dcm_redirect' } },
      { key: 'local', effect: { kind: 'local', lane: 'done' } },
    ],
  },
  {
    id: 'escalate_acute', appliesTo: { lanes: OPEN }, preconditions: [],
    steps: [
      { key: 'acute', effect: { kind: 'local', isAcute: true } },
      { key: 'mail', effect: { kind: 'mail', templateKey: 'acute_sm_po' } },
    ],
  },
]

export const COMMAND_IDS = COMMANDS.map((c) => c.id)
export const getCommand = (id: string) => COMMANDS.find((c) => c.id === id)

/** Whether a command fits the case (shown in "more actions"); preconditions are reported separately */
export function commandApplies(def: CommandDefinition, c: SupportCase, cfg: SupportTeamSettings): boolean {
  const a = def.appliesTo
  if (a.types && !a.types.includes(c.type)) return false
  if (a.lanes && !a.lanes.includes(c.lane)) return false
  if (a.ownership && ownershipOf(c, cfg) !== a.ownership) return false
  return true
}

export function unmetPreconditions(def: CommandDefinition, c: SupportCase, cfg: SupportTeamSettings, overrides: CommandOverrides = {}): Precondition[] {
  return def.preconditions.filter((p) => {
    if (p === 'hasCommitment') return !(overrides.version?.trim() || c.commitment?.version || c.fixedInVersion)
    if (p === 'hasFirstTechnician') return !c.firstTechnicianEmail && !c.firstTechnicianName
    if (p === 'hasReleaseNotesTarget') return !cfg.returnTargets.releaseNotes.groupName && !cfg.returnTargets.releaseNotes.technicianEmail
    return false
  })
}

// ─── Preview ──────────────────────────────────────────────────────────────────

export interface CommandOverrides {
  /** "Fixed in version" value (default: commitment version) */
  version?: string
  /** Edited mail texts per step key */
  bodies?: Record<string, string>
  /** Optional steps the user switched off */
  skip?: string[]
  /** Commitment typed in the dialog (commands with usesCommitment) */
  commitment?: { version: string; date?: string }
}

export type StepMode = 'api' | 'manual' | 'board' | 'local'

/** Why a support-system step stays manual inside an API command */
export type StepManualReason = 'not_supported' | 'not_configured'

export interface CommandStepPreview {
  key: string
  kind: StepEffect['kind']
  mode: StepMode
  optional: boolean
  /** API command, but this step cannot be written automatically */
  manualReason?: StepManualReason
  /** What the step writes (setField/assign/setStatus); null = target not configured */
  target?: WriteTarget | null
  /** i18n parameters for the label in the UI */
  params: Record<string, string>
  before?: string
  after?: string
  deepLink?: string
  copyValue?: string
  mail?: {
    channel: MailChannel
    templateKey: string
    to: string[]
    subject: string
    body: string
    missingPlaceholders: string[]
    externalRecipients: string[]
    blocked?: 'no_recipients' | 'channel_unavailable'
  }
}

/** no_timestamp = the fresh ticket has no last_updated_time, so the conflict check cannot work (SEC-29) */
export type ManualReason = 'write_disabled' | 'not_supported' | 'no_permission' | 'no_timestamp'

export interface CommandPreview {
  commandId: string
  mode: 'api' | 'manual'
  /** Only when the command touches the support system and runs guided without the user choosing so */
  reasonIfManual?: ManualReason
  /** The user could switch to API mode (or is in it) */
  apiAvailable: boolean
  /** API mode with connection.dryRun: support-system steps are only logged */
  dryRun: boolean
  expectedExternalUpdatedAt: string | null
  unmet: Precondition[]
  usesCommitment: boolean
  next?: string
  steps: CommandStepPreview[]
}

export interface PreviewEnv {
  /** Fresh request from the support system; undefined = not reachable (stored values are shown) */
  fresh?: ExternalRequestSummary
  ticketUrl?: string
  /** connection.writeEnabled of the team */
  writeEnabled: boolean
  /** The user may run commands via API (admin or support-sdp-write) */
  canWrite: boolean
  /** connection.dryRun of the team */
  dryRun?: boolean
  /** Write capabilities of the adapter; absent = it cannot write */
  write?: AdapterCapabilities['write']
  /** Mode the user picked in the dialog; default = API when available */
  requestedMode?: 'api' | 'manual'
}

function versionValue(c: SupportCase, overrides: CommandOverrides) {
  return overrides.version?.trim() || overrides.commitment?.version?.trim() || c.commitment?.version || c.fixedInVersion || ''
}

// ─── Write targets and post-check (pure) ─────────────────────────────────────

/** What a support-system step writes – derived from command, case and settings */
export type WriteTarget =
  | { kind: 'setStatus'; status: string }
  | { kind: 'assign'; groupName?: string; technician?: ExternalPerson }
  | { kind: 'setField'; fieldKey: string; value: string }

type WriteEffect = Extract<StepEffect, { kind: 'setField' | 'assign' | 'setStatus' }>

export const isWriteEffect = (e: StepEffect): e is WriteEffect => e.kind === 'setField' || e.kind === 'assign' || e.kind === 'setStatus'

const person = (name?: string, email?: string): ExternalPerson | undefined =>
  name || email ? { name: name || email || '', ...(email ? { email } : {}) } : undefined

/** Target of a write step; null = not configured (the step can then only be done by hand) */
export function writeTarget(effect: WriteEffect, c: SupportCase, cfg: SupportTeamSettings, version: string): WriteTarget | null {
  switch (effect.kind) {
    case 'setField':
      return cfg.fields.fixedInVersion && version ? { kind: 'setField', fieldKey: cfg.fields.fixedInVersion, value: version } : null
    case 'setStatus': {
      const status = cfg.statusMap[effect.status]?.trim()
      return status ? { kind: 'setStatus', status } : null
    }
    case 'assign': {
      const t = effect.to === 'firstTechnician'
        ? { groupName: cfg.returnTargets.firstLevel.groupName, technician: person(c.firstTechnicianName, c.firstTechnicianEmail) }
        : effect.to === 'teamAccount'
          ? { groupName: cfg.queue.groupNames[0], technician: person(cfg.queue.teamAccount.name, cfg.queue.teamAccount.email) }
          : { groupName: cfg.returnTargets.releaseNotes.groupName, technician: person(undefined, cfg.returnTargets.releaseNotes.technicianEmail) }
      // Returning to the first technician without knowing them would only move the group
      if (effect.to === 'firstTechnician' && !t.technician) return null
      if (!t.groupName?.trim() && !t.technician) return null
      return { kind: 'assign', ...(t.groupName?.trim() ? { groupName: t.groupName.trim() } : {}), ...(t.technician ? { technician: t.technician } : {}) }
    }
  }
}

const same = (a?: string | null, b?: string | null) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase()

/** Post-check: does the freshly loaded request show what was written? */
export function verifyWrite(t: WriteTarget, r: Pick<ExternalRequestSummary, 'status' | 'groupName' | 'technician' | 'fields'>): boolean {
  switch (t.kind) {
    case 'setStatus': return same(r.status, t.status)
    case 'setField': return same(r.fields[t.fieldKey], t.value)
    case 'assign':
      return (!t.groupName || same(r.groupName, t.groupName))
        && (!t.technician || (t.technician.email ? same(r.technician?.email, t.technician.email) : same(r.technician?.name, t.technician.name)))
  }
}

/** Short text of a target for "after" (technician · group) */
function targetText(t: WriteTarget | null): string {
  if (!t) return ''
  if (t.kind === 'setStatus') return t.status
  if (t.kind === 'setField') return t.value
  return [t.technician?.name, t.groupName].filter(Boolean).join(' · ')
}

/** Sliding window of a user's API commands (04_TECHNIK.md §7: 30 per 10 minutes) */
export const API_COMMAND_LIMIT = { max: 30, windowMs: 10 * 60_000 }

export function rateWindow(history: number[], now: number, limit = API_COMMAND_LIMIT): { allowed: boolean; history: number[]; retryAfterSec: number } {
  const recent = history.filter((t) => now - t < limit.windowMs)
  if (recent.length >= limit.max) return { allowed: false, history: recent, retryAfterSec: Math.max(1, Math.ceil((recent[0] + limit.windowMs - now) / 1000)) }
  return { allowed: true, history: [...recent, now], retryAfterSec: 0 }
}

/** Two instants (ISO) are the same – tolerant of different ISO spellings; both missing counts as equal */
export function sameInstant(a?: string | null, b?: string | null): boolean {
  if (!a || !b) return !a && !b
  const ta = Date.parse(a)
  const tb = Date.parse(b)
  return Number.isFinite(ta) && Number.isFinite(tb) ? ta === tb : a === b
}

// ─── Preview ─────────────────────────────────────────────────────────────────

/** Steps with before → after. `ctx.c` must already contain a commitment typed in the dialog. */
export function buildCommandPreview(def: CommandDefinition, ctx: MailContext, env: PreviewEnv, overrides: CommandOverrides = {}): CommandPreview {
  const { c, cfg } = ctx
  const fresh = env.fresh
  const version = versionValue(c, overrides)
  const techName = fresh?.technician?.name ?? c.technicianName ?? ''
  const groupName = fresh?.groupName ?? c.groupName ?? ''

  // Which write steps the adapter could do – decides whether API mode is available at all
  const support = new Map<string, true | StepManualReason>()
  const targets = new Map<string, WriteTarget | null>()
  for (const { key, effect } of def.steps) {
    if (!isWriteEffect(effect)) continue
    const target = writeTarget(effect, c, cfg, version)
    targets.set(key, target)
    support.set(key, !env.write?.[effect.kind] ? 'not_supported' : target ? true : 'not_configured')
  }
  const apiCapable = [...support.values()].some((s) => s === true)
  // Fresh ticket without last_updated_time: no conflict check possible → API mode off (SEC-29).
  // Without a fresh ticket (not reachable) execution fetches again and decides there.
  const noTimestamp = !!fresh && !fresh.updatedAt
  const apiAvailable = env.writeEnabled && env.canWrite && apiCapable && !noTimestamp
  const mode: CommandPreview['mode'] = apiAvailable && env.requestedMode !== 'manual' ? 'api' : 'manual'
  const dryRun = mode === 'api' && env.dryRun !== false

  /** Mode of a write step: api when possible, else manual (with the reason inside an API command) */
  const writeMode = (key: string): Pick<CommandStepPreview, 'mode' | 'manualReason' | 'target'> => {
    const s = support.get(key)
    const target = targets.get(key) ?? null
    if (mode === 'api' && s === true) return { mode: 'api', target }
    return { mode: 'manual', target, ...(mode === 'api' && s !== true && s ? { manualReason: s } : {}) }
  }

  const steps: CommandStepPreview[] = def.steps.map(({ key, effect }) => {
    const base = { key, kind: effect.kind, optional: false, params: {} as Record<string, string> }
    switch (effect.kind) {
      case 'setField': {
        const before = cfg.fields.fixedInVersion ? fresh?.fields[cfg.fields.fixedInVersion] ?? c.fixedInVersion : c.fixedInVersion
        return { ...base, ...writeMode(key), before: before || '–', after: version || '–', deepLink: env.ticketUrl, copyValue: version }
      }
      case 'assign': {
        const target = targets.get(key) ?? null
        // Copy value for the guided mode: whom to pick in the support system
        const pick = effect.to === 'firstTechnician'
          ? c.firstTechnicianName || c.firstTechnicianEmail || ''
          : effect.to === 'teamAccount'
            ? cfg.queue.teamAccount.name || cfg.queue.groupNames[0] || ''
            : cfg.returnTargets.releaseNotes.groupName || cfg.returnTargets.releaseNotes.technicianEmail
        return {
          ...base, ...writeMode(key), params: { to: effect.to },
          before: [techName, groupName].filter(Boolean).join(' · ') || '–', after: targetText(target) || pick || '–', deepLink: env.ticketUrl, copyValue: pick,
        }
      }
      case 'setStatus': {
        const target = cfg.statusMap[effect.status]
        return { ...base, ...writeMode(key), before: fresh?.status ?? c.externalStatus ?? '–', after: target, deepLink: env.ticketUrl, copyValue: target }
      }
      case 'mail': {
        const tpl = resolveTemplate(effect.templateKey, cfg.language, cfg.templates)!
        const channel = defaultChannel(ctx, tpl)
        const available = channelOptions(ctx).find((o) => o.channel === channel)?.available
        const recipientIds = recipientIdsFor(ctx, tpl, channel)
        const m = composeMail(ctx, { channel, templateKey: tpl.key, recipientIds, body: overrides.bodies?.[key] })
        const mode: StepMode = channel === 'system' ? 'manual' : 'board'
        return {
          ...base,
          optional: !!effect.optional,
          mode,
          params: { template: tpl.key },
          after: [...m.notifiedBySystem, ...m.to].map((a) => a.name || a.email).join(', '),
          deepLink: mode === 'manual' ? env.ticketUrl : undefined,
          copyValue: mode === 'manual' ? m.body : undefined,
          mail: {
            channel, templateKey: tpl.key, to: [...m.notifiedBySystem, ...m.to].map((a) => a.name || a.email), subject: m.subject, body: m.body,
            missingPlaceholders: m.missingPlaceholders, externalRecipients: m.externalRecipients,
            ...(!available ? { blocked: 'channel_unavailable' as const } : m.to.length + m.notifiedBySystem.length === 0 ? { blocked: 'no_recipients' as const } : {}),
          },
        }
      }
      case 'local': {
        const params: Record<string, string> = {}
        if (effect.lane) { params.lane = effect.lane; params.from = c.lane }
        if (effect.isAcute) params.acute = '1'
        if (effect.commitmentCommunicated) params.commitment = c.commitment?.version ?? ''
        return { ...base, mode: 'local', params, before: effect.lane ? c.lane : undefined, after: effect.lane }
      }
    }
  })
  // A reason is only shown when the command touches the support system and the user did not pick "guided"
  const touchesSystem = steps.some((s) => s.mode === 'manual' || s.mode === 'api')
  const reasonIfManual: ManualReason | undefined = mode === 'api' || !touchesSystem ? undefined
    : !env.writeEnabled ? 'write_disabled'
      : !env.canWrite ? 'no_permission'
        : !apiCapable ? 'not_supported'
          : noTimestamp ? 'no_timestamp'
            : undefined
  return {
    commandId: def.id,
    mode,
    ...(reasonIfManual ? { reasonIfManual } : {}),
    apiAvailable,
    dryRun,
    expectedExternalUpdatedAt: fresh?.updatedAt ?? c.externalUpdatedAt ?? null,
    unmet: unmetPreconditions(def, c, cfg, overrides),
    usesCommitment: !!def.usesCommitment,
    next: def.next,
    steps,
  }
}

/** Recipients of a command mail: the template's preselection (commands never mail external addresses) */
export function recipientIdsFor(ctx: MailContext, tpl: MailTemplate, channel: MailChannel): string[] {
  return recipientOptions(ctx, tpl, channel).filter((o) => o.preselected && !o.external).map((o) => o.id)
}

/** Which manual steps the user still has to confirm */
export function missingConfirmations(preview: CommandPreview, confirmed: string[], skip: string[] = []): string[] {
  return preview.steps.filter((s) => s.mode === 'manual' && !(s.optional && skip.includes(s.key)) && !confirmed.includes(s.key)).map((s) => s.key)
}
