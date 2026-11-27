// Commands (04_TECHNIK.md §7): a command bundles the steps of one action, e.g. "return to first level":
// set field, assign, set status, mail. Pure part: definitions, applicability and the step preview.
// Loading, sending and persisting live in commandService.ts.
//
// Modes per step:
//   manual – the user does it in the support system (deep link + copy value) and ticks it off
//   board  – the board does it itself on execute (mails via outlook/internal channel)
//   local  – board state only (lane, acute flag, commitment communicated)
// API mode (the board writes to the support system) follows in Phase 4; until then every write step is manual.
import type { ExternalRequestSummary } from './adapters/adapter'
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

export type StepMode = 'manual' | 'board' | 'local'

export interface CommandStepPreview {
  key: string
  kind: StepEffect['kind']
  mode: StepMode
  optional: boolean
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

export interface CommandPreview {
  commandId: string
  mode: 'api' | 'manual'
  reasonIfManual?: 'write_disabled' | 'not_supported' | 'no_permission'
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
  writeEnabled: boolean
  canWrite: boolean
}

function versionValue(c: SupportCase, overrides: CommandOverrides) {
  return overrides.version?.trim() || overrides.commitment?.version?.trim() || c.commitment?.version || c.fixedInVersion || ''
}

/** Steps with before → after. `ctx.c` must already contain a commitment typed in the dialog. */
export function buildCommandPreview(def: CommandDefinition, ctx: MailContext, env: PreviewEnv, overrides: CommandOverrides = {}): CommandPreview {
  const { c, cfg } = ctx
  const fresh = env.fresh
  const version = versionValue(c, overrides)
  // Phase 2: no adapter can write yet → everything guided; the reason is shown in the dialog
  const reasonIfManual: CommandPreview['reasonIfManual'] = !env.writeEnabled ? 'write_disabled' : !env.canWrite ? 'no_permission' : 'not_supported'
  const techName = fresh?.technician?.name ?? c.technicianName ?? ''
  const groupName = fresh?.groupName ?? c.groupName ?? ''

  const steps: CommandStepPreview[] = def.steps.map(({ key, effect }) => {
    const base = { key, kind: effect.kind, optional: false, params: {} as Record<string, string> }
    switch (effect.kind) {
      case 'setField': {
        const before = cfg.fields.fixedInVersion ? fresh?.fields[cfg.fields.fixedInVersion] ?? c.fixedInVersion : c.fixedInVersion
        return { ...base, mode: 'manual', before: before || '–', after: version || '–', deepLink: env.ticketUrl, copyValue: version }
      }
      case 'assign': {
        const target = effect.to === 'firstTechnician'
          ? c.firstTechnicianName || c.firstTechnicianEmail || ''
          : effect.to === 'teamAccount'
            ? cfg.queue.teamAccount.name || cfg.queue.groupNames[0] || ''
            : cfg.returnTargets.releaseNotes.groupName || cfg.returnTargets.releaseNotes.technicianEmail
        return { ...base, mode: 'manual', params: { to: effect.to }, before: [techName, groupName].filter(Boolean).join(' · ') || '–', after: target || '–', deepLink: env.ticketUrl, copyValue: target }
      }
      case 'setStatus': {
        const target = cfg.statusMap[effect.status]
        return { ...base, mode: 'manual', before: fresh?.status ?? c.externalStatus ?? '–', after: target, deepLink: env.ticketUrl, copyValue: target }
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
  return {
    commandId: def.id,
    mode: 'manual',
    reasonIfManual,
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
