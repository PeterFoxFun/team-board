// Ticket-ID detection and subject building (pure functions).
// Patterns come from the team settings (mail.idPatterns), so
// a different support system only needs other patterns, not other code.

export const MAX_ID_PATTERN_LENGTH = 200
export const MAX_ID_PATTERNS = 10
/** Pattern search only looks at the start of a pasted text (bounds the regex work per request) */
export const MAX_DETECT_INPUT = 2000

/**
 * ReDoS guard (heuristic, SEC-07): rejects invalid patterns, overly long ones and groups that contain a
 * quantifier or an alternation and are themselves repeated (`(a+)+`, `((a+))*`, `(a|aa)+`, `(\d+){2,}`).
 * These are the shapes with exponential backtracking. Polynomial cases such as `.*.*.*` are not detected;
 * they are bounded by MAX_DETECT_INPUT, and only admins can change the patterns.
 */
export function isSafeIdPattern(pattern: string): boolean {
  if (typeof pattern !== 'string' || !pattern || pattern.length > MAX_ID_PATTERN_LENGTH) return false
  try {
    new RegExp(pattern, 'gi')
  } catch {
    return false
  }
  const groups: boolean[] = [] // per open group: contains a quantifier/alternation
  let inClass = false
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]
    if (c === '\\') { i++; continue }
    if (inClass) { if (c === ']') inClass = false; continue }
    if (c === '[') { inClass = true; continue }
    if (c === '(') { groups.push(false); continue }
    if (c === ')') {
      const risky = groups.pop() ?? false
      const next = pattern[i + 1]
      const repeated = next === '+' || next === '*' || next === '{'
      if (risky && repeated) return false
      if ((risky || repeated) && groups.length > 0) groups[groups.length - 1] = true
      continue
    }
    if ((c === '+' || c === '*' || c === '{' || c === '|') && groups.length > 0) groups[groups.length - 1] = true
  }
  return true
}

/** Compiles a configured pattern; invalid or unsafe patterns are skipped instead of crashing the request */
function compile(pattern: string): RegExp | null {
  if (!isSafeIdPattern(pattern)) return null
  try {
    return new RegExp(pattern, 'gi')
  } catch {
    return null
  }
}

/** First non-empty capture group of a match (patterns may use alternations with several groups) */
function firstGroup(m: RegExpExecArray): string | undefined {
  for (let i = 1; i < m.length; i++) if (m[i]) return m[i]
  return undefined
}

/**
 * All ticket IDs found in `text`, in order of appearance, without duplicates.
 * Every pattern must capture the numeric ID in a group.
 */
export function extractTicketIds(text: string, patterns: string[]): string[] {
  const found: Array<{ id: string; index: number }> = []
  for (const p of patterns) {
    const re = compile(p)
    if (!re) continue
    let m: RegExpExecArray | null
    while ((m = re.exec(text)) !== null) {
      const id = firstGroup(m)
      if (id) found.push({ id, index: m.index })
      if (m[0].length === 0) re.lastIndex++ // guard against zero-width matches
    }
  }
  found.sort((a, b) => a.index - b.index)
  return [...new Set(found.map((f) => f.id))]
}

/**
 * Best single ticket ID for the "add case" dialog: a bare number wins,
 * otherwise the earliest match of the configured patterns.
 * Only the first MAX_DETECT_INPUT characters are searched: a number further down in a long pasted
 * mail is not found (the subject line with the ID is normally at the top).
 */
export function detectTicketId(input: string, patterns: string[]): string | null {
  const trimmed = input.trim().replace(/^#/, '')
  if (/^\d{3,}$/.test(trimmed)) return trimmed
  return extractTicketIds(input.slice(0, MAX_DETECT_INPUT), patterns)[0] ?? null
}

/** Fills `{id}` and `{subject}` in the configured subject pattern */
export function buildSubject(pattern: string, ticket: { id: string; subject: string }): string {
  return pattern.replace(/\{id\}/g, ticket.id).replace(/\{subject\}/g, ticket.subject)
}
