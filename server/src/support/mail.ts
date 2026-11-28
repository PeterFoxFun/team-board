// Mails of the support cockpit: channels, recipients, template variables and composition (pure),
// plus preview/send with outbox, events and R4 (DB part at the end).
//
// Channels (02_FACHKONZEPT.md §10.1):
//   outlook  – SMTP to the SDP mailbox with the ticket number in the subject; SDP attaches the mail to the
//              ticket and notifies the supporter. For cases that still belong to the supporter.
//   system   – reply from the support system. Until Phase 4 guided: the board prepares text and recipients,
//              the user sends in SDP and confirms "sent". Only for cases assigned to the team.
//   internal – SMTP to team members (acute to SM/PO, "can you support?").
//
// Safety: recipients are resolved on the server from option ids (the client never sends addresses
// for known roles), the requester is never preselected, every address outside mail.internalDomains
// needs confirmExternal.
import { defaultFrom, getTransporter, sendMail } from '../email'
import { mailLogOnly } from './settings'
import type { ExternalPerson } from './adapters/adapter'
import { isTeamOwned } from './rules'
import { remainingPlaceholders, renderTemplate, resolveTemplate, type MailTemplate } from './templates'
import { formatDateCH } from './time'
import type { DutyInfo, SupportCase, SupportCaseLink, SupportTeamSettings } from './types'

export type MailChannel = 'outlook' | 'system' | 'internal'
export const MAIL_CHANNELS: MailChannel[] = ['outlook', 'system', 'internal']

export type RecipientKind =
  | 'technician' | 'firstTechnician' | 'previousTechnician' | 'releaseNotesTeam' | 'supportTeam' | 'requester' | 'member'

export interface RecipientOption {
  /** Stable id the client sends back: role name, or member:<id> */
  id: string
  kind: RecipientKind
  name: string
  email: string
  external: boolean
  preselected: boolean
  /** Member with role Scrum Master / Product Owner (acute escalation) */
  smPo?: boolean
}

export interface Address { name?: string; email: string }

export interface MemberLike { id: string; name: string; email: string; roles: string[]; isActive: boolean }

export interface MailContext {
  c: SupportCase
  cfg: SupportTeamSettings
  me: { name: string; email?: string }
  teamName: string
  members: MemberLike[]
  links: SupportCaseLink[]
  duty?: DutyInfo
  /** Fresh from the support system (not stored on the case) */
  requester?: ExternalPerson
  /** Commitment before the last "date moved" (template date_changed) */
  oldCommitment?: { version?: string; date?: string }
  urls: { case: string; ticket?: string; publicDashboard: string }
}

const lower = (s?: string) => (s ?? '').trim().toLowerCase()
const firstName = (name?: string) => (name ?? '').trim().split(/\s+/)[0] ?? ''
export const SM_PO_ROLES = ['scrum master', 'product owner']

export function ownershipOf(c: Pick<SupportCase, 'groupName' | 'technicianName' | 'technicianEmail'>, cfg: SupportTeamSettings): 'team' | 'supporter' {
  return isTeamOwned({ groupName: c.groupName, technician: { name: c.technicianName ?? '', email: c.technicianEmail } }, cfg) ? 'team' : 'supporter'
}

/** Domain check: exact domain or a subdomain of an internal domain. No internal domains = everything is external. */
export function isExternalAddress(email: string, internalDomains: string[]): boolean {
  const domain = lower(email).split('@')[1] ?? ''
  if (!domain) return true
  return !internalDomains.map(lower).filter(Boolean).some((d) => domain === d || domain.endsWith(`.${d}`))
}

/**
 * External check for one mail context: addresses of active team members count as internal (the team
 * maintains them itself), everything else is checked against mail.internalDomains.
 */
export function externalChecker(ctx: Pick<MailContext, 'cfg' | 'members'>): (email: string) => boolean {
  const members = new Set(ctx.members.filter((m) => m.isActive && m.email).map((m) => lower(m.email)))
  return (email) => !members.has(lower(email)) && isExternalAddress(email, ctx.cfg.mail.internalDomains)
}

const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/
export const isValidEmail = (s: string) => EMAIL.test(s.trim()) && s.length <= 254

// ─── Channels ─────────────────────────────────────────────────────────────────

export interface ChannelOption { channel: MailChannel; available: boolean; reason?: 'no_sdp_mailbox' | 'not_team_owned'; guided?: boolean }

export function channelOptions(ctx: Pick<MailContext, 'c' | 'cfg'>): ChannelOption[] {
  const owner = ownershipOf(ctx.c, ctx.cfg)
  return [
    { channel: 'outlook', available: !!ctx.cfg.mail.sdpMailbox, ...(ctx.cfg.mail.sdpMailbox ? {} : { reason: 'no_sdp_mailbox' as const }) },
    // Guided: sendReply is not verified for our SDP build (capability write.reply = false), see sdpAdapter.ts
    { channel: 'system', available: owner === 'team', guided: true, ...(owner === 'team' ? {} : { reason: 'not_team_owned' as const }) },
    { channel: 'internal', available: true },
  ]
}

/** Channel automatic: internal templates → internal; otherwise by ownership (ours → system, supporter's → outlook) */
export function defaultChannel(ctx: Pick<MailContext, 'c' | 'cfg'>, tpl?: Pick<MailTemplate, 'channel'>): MailChannel {
  if (tpl?.channel === 'internal') return 'internal'
  const opts = channelOptions(ctx)
  const ok = (ch: MailChannel) => opts.find((o) => o.channel === ch)?.available
  if (tpl?.channel === 'outlook' && ok('outlook')) return 'outlook'
  if (ownershipOf(ctx.c, ctx.cfg) === 'team' && ok('system')) return 'system'
  return ok('outlook') ? 'outlook' : 'system'
}

// ─── Recipients ───────────────────────────────────────────────────────────────

/** The technician before the team: the current one while the case is the supporter's, else the first technician */
function previousTechnician(ctx: Pick<MailContext, 'c' | 'cfg'>): ExternalPerson | undefined {
  const { c } = ctx
  if (ownershipOf(c, ctx.cfg) === 'supporter' && c.technicianEmail) return { name: c.technicianName ?? '', email: c.technicianEmail }
  return c.firstTechnicianEmail ? { name: c.firstTechnicianName ?? '', email: c.firstTechnicianEmail } : undefined
}

export function recipientOptions(ctx: MailContext, tpl?: Pick<MailTemplate, 'recipients' | 'channel'>, channel?: MailChannel): RecipientOption[] {
  const { c, cfg } = ctx
  const isExternal = externalChecker(ctx)
  const out: RecipientOption[] = []
  const seen = new Set<string>()
  const add = (o: Omit<RecipientOption, 'external' | 'preselected'>) => {
    const key = lower(o.email)
    if (!key || seen.has(key)) return
    seen.add(key)
    out.push({ ...o, external: isExternal(o.email), preselected: false })
  }
  const teamAccount = lower(cfg.queue.teamAccount.email)
  if (c.technicianEmail && lower(c.technicianEmail) !== teamAccount) add({ id: 'technician', kind: 'technician', name: c.technicianName ?? c.technicianEmail, email: c.technicianEmail })
  if (c.firstTechnicianEmail) add({ id: 'firstTechnician', kind: 'firstTechnician', name: c.firstTechnicianName ?? c.firstTechnicianEmail, email: c.firstTechnicianEmail })
  const prev = previousTechnician(ctx)
  if (prev?.email) add({ id: 'previousTechnician', kind: 'previousTechnician', name: prev.name || prev.email, email: prev.email })
  const rn = cfg.returnTargets.releaseNotes.mailAddress
  if (rn) add({ id: 'releaseNotesTeam', kind: 'releaseNotesTeam', name: cfg.returnTargets.releaseNotes.groupName || rn, email: rn })
  if (cfg.mail.supportTeamAddress) add({ id: 'supportTeam', kind: 'supportTeam', name: cfg.mail.supportTeamAddress, email: cfg.mail.supportTeamAddress })
  if (ctx.requester?.email) add({ id: 'requester', kind: 'requester', name: ctx.requester.name || ctx.requester.email, email: ctx.requester.email })
  for (const m of ctx.members) {
    if (!m.isActive || !m.email) continue
    add({ id: `member:${m.id}`, kind: 'member', name: m.name, email: m.email, smPo: m.roles.some((r) => SM_PO_ROLES.includes(lower(r))) })
  }

  // Preselection: what the template asks for; without template the supporter (never the requester)
  const byEmail = (email?: string) => out.find((o) => lower(o.email) === lower(email))
  const pick = (o?: RecipientOption) => { if (o && o.kind !== 'requester') o.preselected = true }
  const roles = tpl?.recipients ?? (channel === 'internal' ? [] : ['technician' as const])
  for (const role of roles) {
    if (role === 'technician') pick(out.find((o) => o.id === 'technician') ?? out.find((o) => o.id === 'firstTechnician'))
    else if (role === 'firstTechnician') pick(out.find((o) => o.id === 'firstTechnician') ?? out.find((o) => o.id === 'technician'))
    else if (role === 'previousTechnician') pick(byEmail(prev?.email))
    else if (role === 'releaseNotesTeam') pick(out.find((o) => o.id === 'releaseNotesTeam'))
    else if (role === 'supportTeam') pick(out.find((o) => o.id === 'supportTeam'))
    else if (role === 'smPo') for (const o of out) if (o.smPo) pick(o)
    // 'colleagues' and 'consultant': chosen by the user (dialog "find support" passes member ids)
  }
  return out
}

// ─── Template variables ───────────────────────────────────────────────────────

const person = (name?: string) => (name ? { name, firstName: firstName(name) } : {})

export function templateVars(ctx: MailContext): Record<string, unknown> {
  const { c, cfg } = ctx
  const bug = ctx.links.find((l) => l.kind === 'azure_workitem')
  const prev = previousTechnician(ctx)
  return {
    ticket: { id: c.displayId, subject: c.subject, url: ctx.urls.ticket, requester: c.requesterName, account: c.accountName, softwareVersion: c.softwareVersion },
    // "The supporter": on team cases the technician is our own team account → the first technician
    technician: person(ownershipOf(c, cfg) === 'team' && lower(c.technicianEmail) === lower(cfg.queue.teamAccount.email) ? c.firstTechnicianName : c.technicianName),
    firstTechnician: person(c.firstTechnicianName),
    previousTechnician: person(prev?.name),
    bug: bug ? { id: bug.ref, url: bug.url, title: bug.title, state: bug.state } : {},
    commitment: c.commitment
      ? { version: c.commitment.version, date: formatDateCH(c.commitment.date), oldDate: formatDateCH(ctx.oldCommitment?.date), oldVersion: ctx.oldCommitment?.version }
      : {},
    me: person(ctx.me.name),
    team: { name: ctx.teamName, signature: cfg.mail.signature || cfg.mail.fromName || ctx.teamName },
    duty: ctx.duty?.current ? { name: ctx.duty.current.name, until: formatDateCH(ctx.duty.current.endDate) } : {},
    deputy: ctx.duty?.deputy ? { name: ctx.duty.deputy.name } : {},
    caseUrl: ctx.urls.case,
    publicDashboardUrl: ctx.urls.publicDashboard,
  }
}

/** Subject for mails into the ticket: mail.subjectPattern with {id} and {subject} */
export function ticketSubject(pattern: string, c: Pick<SupportCase, 'displayId' | 'subject'>): string {
  return pattern.replace(/\{id\}/g, c.displayId).replace(/\{subject\}/g, c.subject)
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function textToHtml(text: string): string {
  return `<div style="font-family:sans-serif;font-size:14px;color:#1e293b;">${escapeHtml(text).replace(/\r?\n/g, '<br>')}</div>`
}

// ─── Composition ──────────────────────────────────────────────────────────────

export interface ComposeInput {
  channel: MailChannel
  templateKey?: string
  recipientIds: string[]
  extraAddresses?: string[]
  subject?: string
  body?: string
}

export interface ComposedMail {
  channel: MailChannel
  templateKey?: string
  template?: MailTemplate
  from: Address
  replyTo?: string
  to: Address[]
  cc: Address[]
  /** outlook: these supporters are notified by SDP itself (not in to/cc) */
  notifiedBySystem: Address[]
  subject: string
  body: string
  html: string
  missingPlaceholders: string[]
  externalRecipients: string[]
  invalidAddresses: string[]
  warnings: string[]
}

export function composeMail(ctx: MailContext, input: ComposeInput): ComposedMail {
  const { c, cfg } = ctx
  const tpl = input.templateKey ? resolveTemplate(input.templateKey, cfg.language, cfg.templates) : undefined
  const options = recipientOptions(ctx, tpl, input.channel)
  const selected = input.recipientIds.map((id) => options.find((o) => o.id === id)).filter((o): o is RecipientOption => !!o)
  const invalidAddresses: string[] = []
  const extras: Address[] = []
  for (const raw of input.extraAddresses ?? []) {
    const email = raw.trim()
    if (!email) continue
    if (isValidEmail(email)) extras.push({ email })
    else invalidAddresses.push(email)
  }
  const chosen: Address[] = [...selected.map((o) => ({ name: o.name, email: o.email })), ...extras]

  const rendered = tpl ? renderTemplate(tpl, templateVars(ctx)) : { subject: undefined, body: '', missing: [] as string[] }
  const body = input.body ?? rendered.body
  const warnings: string[] = []
  const from: Address = { name: cfg.mail.fromName || undefined, email: cfg.mail.fromAddress || defaultFrom() }
  if (!cfg.mail.fromAddress) warnings.push('no_from_address')

  let to: Address[] = []
  let cc: Address[] = []
  let notifiedBySystem: Address[] = []
  let subject: string
  if (input.channel === 'outlook') {
    // Into the ticket via the SDP mailbox; the supporter gets SDP's own notification
    // TODO(verify): SDP threads by the subject token, accepts mails from the team sender and notifies the technician (05_INTEGRATIONEN.md §4.2, 08_KLAERUNGEN.md A8)
    const technicianEmail = lower(c.technicianEmail)
    notifiedBySystem = chosen.filter((a) => lower(a.email) === technicianEmail)
    const others = chosen.filter((a) => lower(a.email) !== technicianEmail)
    to = cfg.mail.sdpMailbox ? [{ name: 'ServiceDesk', email: cfg.mail.sdpMailbox }] : []
    cc = [...(cfg.mail.ccTechnicianOnOutlookReply ? notifiedBySystem : []), ...others]
    subject = ticketSubject(cfg.mail.subjectPattern, c)
    if (!cfg.mail.sdpMailbox) warnings.push('no_sdp_mailbox')
  } else if (input.channel === 'system') {
    to = chosen
    subject = ticketSubject(cfg.mail.subjectPattern, c)
  } else {
    to = chosen
    subject = input.subject?.trim() || rendered.subject || `[Team Board] #${c.displayId} – ${c.subject}`
  }
  if (to.length === 0 && notifiedBySystem.length === 0) warnings.push('no_recipients')

  const all = [...to, ...cc]
  return {
    channel: input.channel,
    templateKey: tpl?.key,
    template: tpl,
    from,
    replyTo: input.channel === 'internal' ? undefined : cfg.mail.replyTo || undefined,
    to,
    cc,
    notifiedBySystem,
    subject,
    body,
    html: textToHtml(body),
    missingPlaceholders: remainingPlaceholders(`${subject}\n${body}`),
    externalRecipients: [...new Set(all.filter((a) => externalChecker(ctx)(a.email)).map((a) => a.email))],
    invalidAddresses,
    warnings,
  }
}

export type SendBlocker = 'no_recipients' | 'invalid_address' | 'confirm_external' | 'confirm_placeholders' | 'channel_unavailable'

/** Why a composed mail must not be sent yet (checked again on the server for every send) */
export function sendBlocker(ctx: Pick<MailContext, 'c' | 'cfg'>, m: ComposedMail, confirm: { external?: boolean; placeholders?: boolean }): SendBlocker | null {
  if (!channelOptions(ctx).find((o) => o.channel === m.channel)?.available) return 'channel_unavailable'
  if (m.invalidAddresses.length > 0) return 'invalid_address'
  if (m.to.length === 0 && m.notifiedBySystem.length === 0) return 'no_recipients'
  if (m.externalRecipients.length > 0 && confirm.external !== true) return 'confirm_external'
  if (m.missingPlaceholders.length > 0 && confirm.placeholders !== true) return 'confirm_placeholders'
  return null
}

/** Addresses only (for outbox and timeline) */
export const formatAddress = (a: Address) => (a.name ? `${a.name} <${a.email}>` : a.email)

/**
 * Hands an outlook/internal mail to SMTP (or the dev fallback). System channel mails are never sent here.
 * Demo mode (mock adapter) only logs it, even with SMTP_HOST set (SEC-23).
 */
export async function deliver(m: ComposedMail, cfg: Pick<SupportTeamSettings, 'connection'>): Promise<{ status: 'sent' | 'logged' | 'failed'; error?: string }> {
  const logOnly = mailLogOnly(cfg)
  if (!getTransporter({ logOnly })) return { status: 'failed', error: 'mail_not_configured' }
  try {
    const r = await sendMail({
      from: formatAddress(m.from),
      replyTo: m.replyTo,
      to: m.to.map(formatAddress),
      cc: m.cc.map(formatAddress),
      subject: m.subject,
      text: m.body,
      html: m.html,
      logOnly,
    })
    return { status: r.status === 'sent' ? 'sent' : r.status === 'logged' ? 'logged' : 'failed', ...(r.status === 'skipped' ? { error: 'mail_not_configured' } : {}) }
  } catch (err) {
    console.error('[support] sending mail failed:', (err as Error).name)
    return { status: 'failed', error: 'smtp_error' }
  }
}

/** Base for links into the app: the frontend uses hash routing (HashRouter), so paths go after '/#' */
export function appLinkBase(): string {
  return `${appPublicUrl()}/#`
}

export function appPublicUrl(): string {
  return (process.env.APP_PUBLIC_URL || 'http://localhost:5173').replace(/\/+$/, '')
}
