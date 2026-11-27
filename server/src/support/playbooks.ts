// Default playbooks (checklists per case type) = docs/support-cockpit/vorlagen/playbooks.json.
// Kept as a TS constant (the spec folder is not part of the repo). Labels are German fallbacks;
// the UI shows them via i18n keys support.playbook.<type>.steps.<stepKey>.
import type { CaseType, Lane, SupportCase, SupportCaseLink, SupportEvent, SupportTeamSettings } from './types'
import { laneForAzureState } from './rules'

export type StepKind = 'manual' | 'auto' | 'info'
export type StepFlag = 'isAcute' | 'isViewerTopic' | 'needsCustomerDocument' | 'isPrivateHotfix'

export interface PlaybookStep {
  key: string
  label: string
  kind: StepKind
  optional?: boolean
  /** Step is only shown when this flag is set on the case */
  when?: StepFlag
  /** Conditions joined with ' || ', see autoWhen grammar in the spec */
  autoWhen?: string
  /** command:<id> | compose:<templateKey> | azure_prefill | findSupport | markPrivateHotfixReady | openSdp */
  action?: string
  actionWhen?: 'checks_incomplete'
  checks?: Array<{ key: string; label: string }>
}

export interface Playbook {
  type: CaseType
  labelKey: string
  label: string
  steps: PlaybookStep[]
  requiredForDone: string[]
}

export const PLAYBOOKS_VERSION = 1

export const DEFAULT_PLAYBOOKS: Record<CaseType, Playbook> = {
  inquiry: {
    type: 'inquiry',
    labelKey: 'support.playbook.inquiry.title',
    label: 'Erkundigung',
    steps: [
      { key: 'read', label: 'Frage und Verlauf lesen', kind: 'manual' },
      { key: 'prerequisites', label: 'Falls nötig: Voraussetzungen klären (Softwareversion, Konfiguration)', kind: 'manual', optional: true, action: 'compose:prerequisites_missing' },
      { key: 'colleague', label: 'Falls nötig: Fachkollegen hinzuziehen (Kompetenzen)', kind: 'manual', optional: true, action: 'findSupport' },
      { key: 'answer', label: 'Antwort per E-Mail an den Supporter (wie aus Outlook)', kind: 'auto', autoWhen: 'mail_sent:inquiry_answer || command:answer_inquiry', action: 'command:answer_inquiry' },
      { key: 'keep_owner', label: 'Ticket bleibt beim Supporter – nicht zuweisen', kind: 'info' },
      { key: 'take_over', label: 'Nur wenn die Entwicklung den Fall übernimmt: Fall übernehmen und vorherigen Techniker informieren', kind: 'manual', optional: true, action: 'command:take_over' },
    ],
    requiredForDone: ['answer'],
  },
  bug: {
    type: 'bug',
    labelKey: 'support.playbook.bug.title',
    label: 'Bug',
    steps: [
      { key: 'read', label: 'Nachrichtenverlauf im Ticket lesen', kind: 'manual' },
      {
        key: 'prerequisites', label: 'Voraussetzungen prüfen', kind: 'manual',
        checks: [
          { key: 'version_known', label: 'Eingesetzte Softwareversion ist bekannt' },
          { key: 'current_version_tested', label: 'Auf aktueller Version getestet (kein Altversions-Problem)' },
          { key: 'reproduced_by_support', label: 'Vom Support reproduziert (kein Konfigurationsfehler)' },
        ],
        action: 'compose:prerequisites_missing', actionWhen: 'checks_incomplete',
      },
      { key: 'new_requirement', label: 'Ist es eine Neuanforderung? Dann an den Support zurück (als DCM klassifizieren)', kind: 'manual', optional: true, action: 'command:redirect_dcm' },
      { key: 'reproduce', label: 'Fehler selbst reproduzieren (bei Bedarf remote beim Anforderer)', kind: 'manual' },
      { key: 'viewer_consent', label: 'Kundengenehmigung eingeholt, bevor ein Dokument an den Drittanbieter geht', kind: 'manual', when: 'isViewerTopic', action: 'compose:viewer_consent' },
      { key: 'customer_document', label: 'Kundendokumente nur nach interner Checkliste in Testumgebungen importieren – nie an Entwicklungs-Tickets hängen', kind: 'info', when: 'needsCustomerDocument' },
      { key: 'azure_bug', label: 'Bug in Azure DevOps anlegen (Support-Nr. im Titel, Support-ID-Feld, Link zum Ticket)', kind: 'auto', autoWhen: 'azure_linked', action: 'azure_prefill' },
      { key: 'acute_escalation', label: 'Akut: Scrum Master / Product Owner zur kurzfristigen Einplanung informieren', kind: 'auto', when: 'isAcute', autoWhen: 'command:escalate_acute', action: 'command:escalate_acute' },
      { key: 'sdp_status_waiting', label: "Status im Support-System auf 'Warten auf Entwicklung' setzen", kind: 'auto', autoWhen: 'external_status:waitingForDev || command:mark_waiting_for_dev', action: 'command:mark_waiting_for_dev' },
      { key: 'inform_support', label: 'Support per E-Mail informieren: Bug, Version und Termin der voraussichtlichen Lösung', kind: 'auto', autoWhen: 'commitment_communicated', action: 'command:mark_waiting_for_dev' },
      { key: 'private_hotfix_ready', label: "Privater Hotfix: Entwickler meldet 'Hotfix bereit'", kind: 'auto', when: 'isPrivateHotfix', autoWhen: 'flag:privateHotfixReady', action: 'markPrivateHotfixReady' },
      { key: 'monitor', label: 'Bis zur Lösung überwachen (Bug-Zustand, Release)', kind: 'auto', autoWhen: 'azure_state:waiting_release || lane:ready_to_return' },
      { key: 'return', label: 'Rückgabe an Erstaufnahme bzw. Release-Notes-Team (mit Version)', kind: 'auto', autoWhen: 'command:return_to_first_level || command:hand_to_release_notes', action: 'command:return_to_first_level' },
    ],
    requiredForDone: ['return'],
  },
  feature: {
    type: 'feature',
    labelKey: 'support.playbook.feature.title',
    label: 'Feature-Überwachung',
    steps: [
      { key: 'read', label: 'Verlauf und DCM-Entscheid lesen', kind: 'manual' },
      { key: 'azure_feature', label: 'Verknüpftes Feature/Backlog-Item prüfen', kind: 'auto', autoWhen: 'azure_linked' },
      { key: 'monitor', label: 'Umsetzung überwachen', kind: 'auto', autoWhen: 'azure_state:waiting_release || lane:ready_to_return' },
      { key: 'return', label: 'Nach Umsetzung zurückgeben (mit Version)', kind: 'auto', autoWhen: 'command:return_to_first_level || command:hand_to_release_notes', action: 'command:return_to_first_level' },
    ],
    requiredForDone: ['return'],
  },
  other: {
    type: 'other',
    labelKey: 'support.playbook.other.title',
    label: 'Sonstiges',
    steps: [
      { key: 'read', label: 'Verlauf lesen', kind: 'manual' },
      { key: 'handle', label: 'Bearbeiten (nächsten Schritt festhalten)', kind: 'manual' },
      { key: 'close', label: 'Abschließen bzw. Support informieren', kind: 'manual', action: 'compose:inquiry_answer' },
    ],
    requiredForDone: ['close'],
  },
}

// ─── Evaluation ───────────────────────────────────────────────────────────────
// The checklist state is derived on every request: manual ticks come from case.checklist,
// automatic steps from what the board can see (events, Azure links, status, commitment).
// Nothing "auto" is persisted, so a later correction (e.g. unlinking a bug) is reflected at once.


export interface EvaluationContext {
  cfg: SupportTeamSettings
  events: Array<Pick<SupportEvent, 'kind' | 'data'>>
  links: Array<Pick<SupportCaseLink, 'kind' | 'ref' | 'state'>>
}

/** Where an automatically completed step was detected (rendered by the UI via i18n) */
export interface AutoSource { kind: string; ref?: string }

export interface EvaluatedStep {
  key: string
  kind: StepKind
  label: string
  optional: boolean
  action?: string
  actionWhen?: 'checks_incomplete'
  checks?: Array<{ key: string; label: string; done: boolean }>
  done: boolean
  /** Completed by detection, not by a tick */
  auto: boolean
  source?: AutoSource
  at?: string
  by?: string
  current: boolean
}

export interface EvaluatedChecklist {
  type: CaseType
  steps: EvaluatedStep[]
  progress: { done: number; total: number }
  currentStepKey?: string
  /** All steps required for "done" are complete */
  readyForDone: boolean
}

type CaseForEval = Pick<SupportCase, 'type' | 'lane' | 'externalStatus' | 'commitment' | 'privateHotfixReadyAt' | 'checklist'
  | 'isAcute' | 'isViewerTopic' | 'needsCustomerDocument' | 'isPrivateHotfix'>

const lowerEq = (a?: string, b?: string) => !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase()

/** Evaluates one condition of the autoWhen grammar */
function condition(cond: string, c: CaseForEval, ctx: EvaluationContext): AutoSource | null {
  const [name, arg] = cond.split(':')
  switch (name) {
    case 'mail_sent':
      return ctx.events.some((e) => e.kind === 'mail_sent' && e.data.templateKey === arg) ? { kind: 'mail_sent', ref: arg } : null
    case 'command':
      return ctx.events.some((e) => e.kind === 'command_executed' && e.data.commandId === arg && e.data.ok !== false) ? { kind: 'command', ref: arg } : null
    case 'azure_linked': {
      const link = ctx.links.find((l) => l.kind === 'azure_workitem')
      return link ? { kind: 'azure_linked', ref: link.ref } : null
    }
    case 'azure_state': {
      const link = ctx.links.find((l) => l.kind === 'azure_workitem' && laneForAzureState(l.state, ctx.cfg) === (arg as Lane))
      return link ? { kind: 'azure_state', ref: `${link.ref} · ${link.state}` } : null
    }
    case 'external_status': {
      const wanted = ctx.cfg.statusMap[arg as keyof SupportTeamSettings['statusMap']]
      return lowerEq(c.externalStatus, wanted) ? { kind: 'external_status', ref: c.externalStatus } : null
    }
    case 'commitment_set':
      return c.commitment ? { kind: 'commitment_set', ref: c.commitment.version } : null
    case 'commitment_communicated':
      return c.commitment?.communicatedAt ? { kind: 'commitment_communicated', ref: c.commitment.version } : null
    case 'lane':
      return c.lane === arg ? { kind: 'lane', ref: arg } : null
    case 'flag':
      return arg === 'privateHotfixReady' && c.privateHotfixReadyAt ? { kind: 'private_hotfix_ready' } : null
    default:
      return null
  }
}

function autoSource(step: PlaybookStep, c: CaseForEval, ctx: EvaluationContext): AutoSource | null {
  if (!step.autoWhen) return null
  for (const cond of step.autoWhen.split('||').map((s) => s.trim())) {
    const hit = condition(cond, c, ctx)
    if (hit) return hit
  }
  return null
}

export function evaluateChecklist(c: CaseForEval, ctx: EvaluationContext, playbooks: Record<CaseType, Playbook> = DEFAULT_PLAYBOOKS): EvaluatedChecklist {
  const pb = playbooks[c.type] ?? playbooks.other
  const visible = pb.steps.filter((s) => !s.when || c[s.when])
  let currentStepKey: string | undefined

  const steps: EvaluatedStep[] = visible.map((s) => {
    const state = c.checklist[s.key]
    const checks = s.checks?.map((ch) => ({ key: ch.key, label: ch.label, done: !!state?.checks?.[ch.key] }))
    const allChecks = !!checks && checks.length > 0 && checks.every((ch) => ch.done)
    const source = s.kind === 'auto' ? autoSource(s, c, ctx) : null
    const manual = !!state?.done || allChecks
    const done = s.kind !== 'info' && (manual || !!source)
    return {
      key: s.key, kind: s.kind, label: s.label, optional: !!s.optional, action: s.action, actionWhen: s.actionWhen, checks,
      done, auto: !manual && !!source, source: !manual && source ? source : undefined,
      at: manual ? state?.at : undefined, by: manual ? state?.by : undefined,
      current: false,
    }
  })

  for (const s of steps) {
    if (s.kind !== 'info' && !s.optional && !s.done) { s.current = true; currentStepKey = s.key; break }
  }
  const counted = steps.filter((s) => s.kind !== 'info' && !s.optional)
  const readyForDone = pb.requiredForDone.every((key) => steps.find((s) => s.key === key)?.done ?? true)
  return {
    type: pb.type,
    steps,
    progress: { done: counted.filter((s) => s.done).length, total: counted.length },
    currentStepKey,
    readyForDone,
  }
}

/** Labels of the prerequisite checks that are not ticked yet ({{missingPrerequisites}}) */
export function missingPrerequisites(c: CaseForEval, playbooks: Record<CaseType, Playbook> = DEFAULT_PLAYBOOKS): string[] {
  const step = playbooks[c.type]?.steps.find((s) => s.key === 'prerequisites')
  return (step?.checks ?? []).filter((ch) => !c.checklist.prerequisites?.checks?.[ch.key]).map((ch) => ch.label)
}
