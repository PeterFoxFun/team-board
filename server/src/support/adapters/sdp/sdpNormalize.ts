// Raw ServiceDesk Plus v3 JSON → system-neutral DTOs (pure, tested against the fixtures).
// Unknown or missing fields become `undefined` – normalising must never crash on an unexpected build.
import { htmlToText, splitQuoted } from '../../html'
import type { ExternalConversation, ExternalPerson, ExternalRequestDetail } from '../adapter'

type Raw = Record<string, unknown>

const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v)
const str = (v: unknown): string | undefined =>
  typeof v === 'string' ? (v.trim() || undefined) : typeof v === 'number' ? String(v) : undefined

/** SDP time object { display_value, value: "<ms since epoch>" } (or plain ms/ISO) → ISO string */
export function sdpTimeToIso(t: unknown): string | undefined {
  const raw = isObj(t) ? t.value : t
  if (raw === undefined || raw === null || raw === '') return undefined
  const ms = typeof raw === 'number' ? raw : /^\d+$/.test(String(raw)) ? Number(raw) : Date.parse(String(raw))
  if (!Number.isFinite(ms)) return undefined
  return new Date(ms).toISOString()
}

/** Person object { name, email_id } → ExternalPerson */
export function sdpPerson(p: unknown): ExternalPerson | undefined {
  if (!isObj(p)) return undefined
  const name = str(p.name)
  const email = str(p.email_id) ?? str(p.email) // TODO(verify): email key on technician/requester objects
  if (!name && !email) return undefined
  return { name: name ?? email ?? '', ...(email ? { email } : {}) }
}

/** UDF values: strings stay, picklist objects → name, null/empty → dropped */
export function sdpFields(udf: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  if (!isObj(udf)) return out
  for (const [key, value] of Object.entries(udf)) {
    const v = isObj(value) ? str(value.name) ?? str(value.value) : str(value)
    if (v !== undefined) out[key] = v
  }
  return out
}

export function normalizeRequest(raw: unknown): ExternalRequestDetail {
  const r = isObj(raw) ? raw : {}
  const externalId = str(r.id) ?? ''
  const requester = sdpPerson(r.requester)
  // TODO(verify): which field holds the customer organisation (department, site or account) in our build
  const org = isObj(r.requester) && isObj(r.requester.department) ? str(r.requester.department.name)
    : isObj(r.account) ? str(r.account.name) : undefined
  const createdBy = sdpPerson(r.created_by)
  return {
    externalId,
    // TODO(verify): display_id vs. id – some builds show another number in the UI than the API id
    displayId: str(r.display_id) ?? externalId,
    subject: str(r.subject) ?? '',
    status: isObj(r.status) ? str(r.status.name) : undefined,
    priority: isObj(r.priority) ? str(r.priority.name) : undefined,
    groupName: isObj(r.group) ? str(r.group.name) : undefined,
    technician: sdpPerson(r.technician),
    requester: requester ? { ...requester, ...(org ? { org } : {}) } : undefined,
    createdAt: sdpTimeToIso(r.created_time),
    updatedAt: sdpTimeToIso(r.last_updated_time),
    hasAttachments: r.has_attachments === true || r.has_attachments === 'true',
    fields: sdpFields(r.udf_fields),
    // TODO(verify): created_by is only the first technician when the ticket was created by support (not via portal)
    firstTechnician: createdBy,
    conversationCount: typeof r.conversation_count === 'number' ? r.conversation_count : undefined,
  }
}

const people = (v: unknown): ExternalPerson[] =>
  Array.isArray(v) ? v.map(sdpPerson).filter((p): p is ExternalPerson => !!p) : []

/**
 * Conversation entry. Content (`description`) is only converted when present and wanted;
 * attachments are never loaded, only flagged.
 */
export function normalizeConversation(raw: unknown, opts: { metadataOnly?: boolean } = {}): ExternalConversation {
  const c = isObj(raw) ? raw : {}
  const kind = str(c.type)
  // TODO(verify): conversation type values of our build ('notification', 'email', 'reply', …)
  const direction: ExternalConversation['direction'] = kind === 'notification' ? 'system' : 'in'
  const conv: ExternalConversation = {
    id: str(c.id) ?? '',
    direction,
    kind,
    from: sdpPerson(c.from),
    to: people(c.to),
    cc: people(c.cc),
    subject: str(c.subject),
    sentAt: sdpTimeToIso(c.sent_time) ?? sdpTimeToIso(c.created_time) ?? new Date(0).toISOString(),
    hasAttachments: c.has_attachments === true || c.has_attachments === 'true',
  }
  if (!opts.metadataOnly && typeof c.description === 'string') {
    const { body, quoted } = splitQuoted(htmlToText(c.description))
    conv.bodyText = body
    if (quoted) conv.quotedText = quoted
  }
  return conv
}
