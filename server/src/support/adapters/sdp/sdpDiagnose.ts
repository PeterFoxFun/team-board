// Field overview of a request in raw SDP v3 form – without contents (admin diagnosis, 05_INTEGRATIONEN.md §2.6).
// It tells on site which inquiry source can work: do conversations carry recipients (to/cc), is there a
// content_url, which UDF keys exist? Values are never returned, only "present: yes/no".
type Raw = Record<string, unknown>

const isObj = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v)
const present = (v: unknown) => v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0)

function at(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (isObj(o) ? o[k] : undefined), obj)
}

export const DIAGNOSIS_FIELDS = [
  'id', 'display_id', 'subject', 'status.name', 'priority.name', 'group.name', 'technician.name', 'technician.email_id',
  'requester.name', 'requester.email_id', 'created_by.name', 'created_by.email_id', 'created_time.value', 'last_updated_time.value',
  'has_attachments',
] as const

export interface ConversationDiagnosis {
  count: number
  /** At least one conversation lists "to" recipients (needed for the inquiry scan) */
  withRecipients: boolean
  withCc: boolean
  withContentUrl: boolean
  withBody: boolean
}

export interface RequestDiagnosis {
  found: boolean
  fields: Array<{ key: string; present: boolean }>
  udfKeys: string[]
  conversations: ConversationDiagnosis | null
}

export function diagnoseRaw(request: Raw | null | undefined, conversations: Raw[] | null): RequestDiagnosis {
  if (!request) return { found: false, fields: [], udfKeys: [], conversations: null }
  const udf = isObj(request.udf_fields) ? Object.keys(request.udf_fields) : []
  return {
    found: true,
    fields: DIAGNOSIS_FIELDS.map((key) => ({ key, present: present(at(request, key)) })),
    udfKeys: udf.sort(),
    conversations: conversations
      ? {
          count: conversations.length,
          withRecipients: conversations.some((c) => present(c.to)),
          withCc: conversations.some((c) => present(c.cc)),
          withContentUrl: conversations.some((c) => present(c.content_url)),
          withBody: conversations.some((c) => present(c.description)),
        }
      : null,
  }
}
