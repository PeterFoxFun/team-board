// Mail templates: defaults + rendering (pure).
// Defaults = docs/support-cockpit/vorlagen/mail-vorlagen.md; teams override them in settings.templates.
// Placeholders that cannot be filled stay visible as {{…}} and are reported in `missing`,
// so the preview can mark them and sending needs an explicit confirmation.
import type { Lane } from './types'

export type TemplateChannel = 'outlook' | 'auto' | 'internal'
export type RecipientRole =
  | 'technician' | 'firstTechnician' | 'previousTechnician' | 'consultant'
  | 'releaseNotesTeam' | 'smPo' | 'colleagues' | 'supportTeam'

export interface MailTemplate {
  key: string
  channel: TemplateChannel
  recipients: RecipientRole[]
  /** Lane proposed after sending; null = unchanged */
  laneAfter: Lane | null
  /** Only templates with their own subject; otherwise the subject comes from the channel */
  subject?: string
  body: string
  /** Sending marks the commitment as communicated */
  communicatesCommitment?: boolean
}

/** Free text the author has to write — always left as a marked placeholder */
export const FREE_TEXT_VARS = ['answer', 'solution', 'note']

/** Variables offered as chips in the template editor (Phase 2) */
export const TEMPLATE_VARIABLES = [
  'ticket.id', 'ticket.subject', 'ticket.url', 'ticket.requester', 'ticket.account', 'ticket.softwareVersion',
  'technician.name', 'technician.firstName', 'firstTechnician.name', 'firstTechnician.firstName',
  'previousTechnician.name', 'previousTechnician.firstName',
  'bug.id', 'bug.url', 'bug.title', 'bug.state',
  'commitment.version', 'commitment.date', 'commitment.kind', 'commitment.oldDate',
  'me.name', 'me.firstName', 'team.name', 'team.signature',
  'duty.name', 'duty.until', 'deputy.name', 'caseUrl', 'publicDashboardUrl',
  'missingPrerequisites', 'answer', 'solution', 'note',
]

const SIGN_DE = 'Danke und VG\n{{me.firstName}} – {{team.signature}}'
const SIGN_EN = 'Thanks and best regards\n{{me.firstName}} – {{team.signature}}'

const t = (
  key: string, channel: TemplateChannel, recipients: RecipientRole[], laneAfter: Lane | null,
  body: string, extra: Partial<MailTemplate> = {},
): MailTemplate => ({ key, channel, recipients, laneAfter, body, ...extra })

export const DEFAULT_TEMPLATES_DE: MailTemplate[] = [
  t('inquiry_answer', 'outlook', ['technician'], 'done',
    `Hallo {{technician.firstName}}\n\nzu deiner Frage zu #{{ticket.id}}:\n\n{{answer}}\n\nDas Ticket bleibt bei dir. Melde dich gern, falls noch etwas offen ist.\n\n${SIGN_DE}`),
  t('prerequisites_missing', 'auto', ['technician'], 'waiting_external',
    `Hallo {{technician.firstName}}\n\nbevor wir #{{ticket.id}} in der Entwicklung analysieren können, fehlen uns noch folgende Angaben:\n\n{{missingPrerequisites}}\n\nKannst du das klären und uns kurz Bescheid geben?\n\n${SIGN_DE}`),
  t('bug_registered', 'auto', ['technician'], 'in_development',
    `Hallo {{technician.firstName}}\n\nwir konnten den Fehler aus #{{ticket.id}} nachvollziehen und haben ihn als Bug {{bug.id}} erfasst.\nDie Lösung ist voraussichtlich in Version {{commitment.version}} enthalten (geplant: {{commitment.date}}).\n\nSobald die Version verfügbar ist, melden wir uns wieder bei dir.\n\n${SIGN_DE}`,
    { communicatesCommitment: true }),
  t('takeover', 'outlook', ['previousTechnician'], 'us',
    `Hallo {{previousTechnician.firstName}}\n\nwir haben #{{ticket.id}} („{{ticket.subject}}“) in der Entwicklung übernommen.\nMit einer Lösung rechnen wir voraussichtlich mit Version {{commitment.version}} ({{commitment.date}}).\n\n${SIGN_DE}`,
    { communicatesCommitment: true }),
  t('return_fixed', 'auto', ['firstTechnician'], 'done',
    `Hallo {{firstTechnician.firstName}}\n\n#{{ticket.id}} ist mit Version {{commitment.version}} behoben.\n{{solution}}\n\nIch weise das Ticket dir zu, da du die Erstaufnahme gemacht hast.\n\n${SIGN_DE}`),
  t('return_release_notes', 'auto', ['releaseNotesTeam'], 'done',
    `Hallo zusammen\n\n#{{ticket.id}} („{{ticket.subject}}“) ist mit Version {{commitment.version}} gelöst und kann kommuniziert und abgeschlossen werden.\n{{solution}}\n\n${SIGN_DE}`),
  t('hotfix_available', 'auto', ['technician'], 'ready_to_return',
    `Hallo {{technician.firstName}}\n\nfür #{{ticket.id}} ist der Hotfix {{commitment.version}} verfügbar.\n{{note}}\n\n${SIGN_DE}`),
  t('date_changed', 'auto', ['technician'], null,
    `Hallo {{technician.firstName}}\n\nkurze Info zu #{{ticket.id}}: Der Termin für Version {{commitment.version}} hat sich von {{commitment.oldDate}} auf {{commitment.date}} verschoben.\n\n${SIGN_DE}`,
    { communicatesCommitment: true }),
  t('dcm_redirect', 'auto', ['technician'], 'done',
    `Hallo {{technician.firstName}}\n\n#{{ticket.id}} ist aus unserer Sicht kein Fehler, sondern eine Neuanforderung.\nKannst du den Fall bitte als Design Change (DCM) klassifizieren? Dann wird er dort bewertet und eingeplant.\n\n${SIGN_DE}`),
  t('viewer_consent', 'auto', ['technician'], 'waiting_external',
    `Hallo {{technician.firstName}}\n\nfür die Analyse von #{{ticket.id}} müssten wir das betroffene Dokument an den Support des Viewer-Herstellers weitergeben.\nKannst du dafür die Genehmigung des Kunden ({{ticket.account}}) einholen?\n\n${SIGN_DE}`),
  t('duty_change', 'internal', ['supportTeam'], null,
    `Hallo zusammen\n\nab heute bin ich im Support-Dienst von {{team.name}} (bis {{duty.until}}), Stellvertretung: {{deputy.name}}.\nWer gerade Dienst hat, seht ihr auch hier: {{publicDashboardUrl}}\n\n${SIGN_DE}`,
    { subject: '[Team Board] Support-Dienst {{team.name}}: {{duty.name}}' }),
  t('acute_sm_po', 'internal', ['smPo'], null,
    'Hallo\n\n#{{ticket.id}} ist ein Akut-Fall und sollte kurzfristig eingeplant werden.\nBug: {{bug.id}} {{bug.url}}\nFall im Team Board: {{caseUrl}}\n\n{{note}}\n\nDanke\n{{me.firstName}}',
    { subject: '[Team Board] Akut: #{{ticket.id}} – {{ticket.subject}}' }),
  t('ask_colleague', 'internal', ['colleagues'], null,
    'Hallo\n\nkannst du mich bei #{{ticket.id}} („{{ticket.subject}}“) fachlich unterstützen?\nFall im Team Board: {{caseUrl}}\n\n{{note}}\n\nDanke\n{{me.firstName}}',
    { subject: '[Team Board] Kannst du bei #{{ticket.id}} unterstützen?' }),
]

export const DEFAULT_TEMPLATES_EN: MailTemplate[] = [
  t('inquiry_answer', 'outlook', ['technician'], 'done',
    `Hi {{technician.firstName}}\n\nregarding your question on #{{ticket.id}}:\n\n{{answer}}\n\nThe ticket stays with you. Let us know if anything is still open.\n\n${SIGN_EN}`),
  t('prerequisites_missing', 'auto', ['technician'], 'waiting_external',
    `Hi {{technician.firstName}}\n\nbefore development can analyse #{{ticket.id}}, we still need the following information:\n\n{{missingPrerequisites}}\n\nCould you clarify this and let us know?\n\n${SIGN_EN}`),
  t('bug_registered', 'auto', ['technician'], 'in_development',
    `Hi {{technician.firstName}}\n\nwe were able to reproduce the error from #{{ticket.id}} and registered it as bug {{bug.id}}.\nThe fix is expected in version {{commitment.version}} (planned: {{commitment.date}}).\n\nWe will get back to you as soon as the version is available.\n\n${SIGN_EN}`,
    { communicatesCommitment: true }),
  t('takeover', 'outlook', ['previousTechnician'], 'us',
    `Hi {{previousTechnician.firstName}}\n\ndevelopment has taken over #{{ticket.id}} ("{{ticket.subject}}").\nWe expect a fix with version {{commitment.version}} ({{commitment.date}}).\n\n${SIGN_EN}`,
    { communicatesCommitment: true }),
  t('return_fixed', 'auto', ['firstTechnician'], 'done',
    `Hi {{firstTechnician.firstName}}\n\n#{{ticket.id}} is fixed with version {{commitment.version}}.\n{{solution}}\n\nI am assigning the ticket to you because you did the initial intake.\n\n${SIGN_EN}`),
  t('return_release_notes', 'auto', ['releaseNotesTeam'], 'done',
    `Hi all\n\n#{{ticket.id}} ("{{ticket.subject}}") is solved with version {{commitment.version}} and can be communicated and closed.\n{{solution}}\n\n${SIGN_EN}`),
  t('hotfix_available', 'auto', ['technician'], 'ready_to_return',
    `Hi {{technician.firstName}}\n\nhotfix {{commitment.version}} is available for #{{ticket.id}}.\n{{note}}\n\n${SIGN_EN}`),
  t('date_changed', 'auto', ['technician'], null,
    `Hi {{technician.firstName}}\n\nquick update on #{{ticket.id}}: the date for version {{commitment.version}} has moved from {{commitment.oldDate}} to {{commitment.date}}.\n\n${SIGN_EN}`,
    { communicatesCommitment: true }),
  t('dcm_redirect', 'auto', ['technician'], 'done',
    `Hi {{technician.firstName}}\n\nfrom our point of view #{{ticket.id}} is not a bug but a new requirement.\nCould you classify it as a design change (DCM)? It will then be evaluated and planned there.\n\n${SIGN_EN}`),
  t('viewer_consent', 'auto', ['technician'], 'waiting_external',
    `Hi {{technician.firstName}}\n\nto analyse #{{ticket.id}} we would have to pass the affected document on to the viewer vendor's support.\nCould you get the customer's ({{ticket.account}}) approval for this?\n\n${SIGN_EN}`),
  t('duty_change', 'internal', ['supportTeam'], null,
    `Hi all\n\nas of today I am on support duty for {{team.name}} (until {{duty.until}}), deputy: {{deputy.name}}.\nYou can always see who is on duty here: {{publicDashboardUrl}}\n\n${SIGN_EN}`,
    { subject: '[Team Board] Support duty {{team.name}}: {{duty.name}}' }),
  t('acute_sm_po', 'internal', ['smPo'], null,
    'Hi\n\n#{{ticket.id}} is an acute case and should be planned at short notice.\nBug: {{bug.id}} {{bug.url}}\nCase in Team Board: {{caseUrl}}\n\n{{note}}\n\nThanks\n{{me.firstName}}',
    { subject: '[Team Board] Acute: #{{ticket.id}} – {{ticket.subject}}' }),
  t('ask_colleague', 'internal', ['colleagues'], null,
    'Hi\n\ncould you support me on #{{ticket.id}} ("{{ticket.subject}}")?\nCase in Team Board: {{caseUrl}}\n\n{{note}}\n\nThanks\n{{me.firstName}}',
    { subject: '[Team Board] Can you help with #{{ticket.id}}?' }),
]

export function defaultTemplates(language: 'de' | 'en'): MailTemplate[] {
  return language === 'en' ? DEFAULT_TEMPLATES_EN : DEFAULT_TEMPLATES_DE
}

/** Default template merged with the team override (subject/body only) */
export function resolveTemplate(
  key: string,
  language: 'de' | 'en',
  overrides: Record<string, { subject?: string; body: string }> = {},
): MailTemplate | undefined {
  const base = defaultTemplates(language).find((tpl) => tpl.key === key)
  if (!base) return undefined
  const o = overrides[key]
  return o ? { ...base, body: o.body, subject: o.subject ?? base.subject } : base
}

const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g

function lookup(vars: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce<unknown>((obj, key) => (obj && typeof obj === 'object' ? (obj as Record<string, unknown>)[key] : undefined), vars)
}

/** Replaces {{path}} placeholders; empty/unknown values stay as {{path}} and are listed in `missing` */
export function render(text: string, vars: Record<string, unknown>): { text: string; missing: string[] } {
  const missing = new Set<string>()
  const out = text.replace(PLACEHOLDER, (whole, path: string) => {
    if (FREE_TEXT_VARS.includes(path)) { missing.add(path); return `{{${path}}}` }
    const value = lookup(vars, path)
    if (value === undefined || value === null || value === '' || typeof value === 'object') {
      missing.add(path)
      return `{{${path}}}`
    }
    return String(value)
  })
  return { text: out, missing: [...missing] }
}

/** Renders subject (if any) and body of a template */
export function renderTemplate(tpl: Pick<MailTemplate, 'subject' | 'body'>, vars: Record<string, unknown>) {
  const body = render(tpl.body, vars)
  const subject = tpl.subject ? render(tpl.subject, vars) : undefined
  return {
    subject: subject?.text,
    body: body.text,
    missing: [...new Set([...(subject?.missing ?? []), ...body.missing])],
  }
}

/** Placeholders still present in an edited text (the user may have replaced some by hand) */
export function remainingPlaceholders(text: string): string[] {
  return [...new Set([...text.matchAll(PLACEHOLDER)].map((m) => m[1]))]
}

/**
 * Fictional example case for the live preview in the template editor (settings). Uses the team's
 * signature, everything else is made up, so the preview never shows real ticket data.
 */
export function exampleVars(cfg: { language: 'de' | 'en'; mail: { signature: string; fromName: string } }): Record<string, unknown> {
  const de = cfg.language !== 'en'
  return {
    ticket: { id: '12401', subject: de ? 'Wirkt sich Option X auf die Archivierung aus?' : 'Does option X affect archiving?', url: 'https://servicedesk.example.invalid/12401', requester: 'Peter Kunde', account: 'Muster AG', softwareVersion: '12.2.4' },
    technician: { name: 'Nina Weber', firstName: 'Nina' },
    firstTechnician: { name: 'Nina Weber', firstName: 'Nina' },
    previousTechnician: { name: 'Lukas Brunner', firstName: 'Lukas' },
    bug: { id: '4711', url: 'https://devops.example.invalid/_workitems/edit/4711', title: 'Export-Timeout', state: 'Active' },
    commitment: { version: '12.3', date: '15.12.2026', oldDate: '01.12.2026' },
    me: { name: 'Anna Müller', firstName: 'Anna' },
    team: { name: 'Team Phoenix', signature: cfg.mail.signature || cfg.mail.fromName || 'Team Phoenix Support' },
    duty: { name: 'Anna Müller', until: '11.12.2026' },
    deputy: { name: 'David Fischer' },
    caseUrl: 'https://board.example.invalid/support/cases/1',
    publicDashboardUrl: 'https://board.example.invalid/public-dashboard',
  }
}
