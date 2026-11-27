// Ticket-ID detection, subject building and release-notes parsing (pure functions).
// Patterns come from the team settings (mail.idPatterns, mail.releaseNotesIdPattern), so
// a different support system only needs other patterns, not other code.

/** Compiles a configured pattern; invalid patterns are skipped instead of crashing the request */
function compile(pattern: string): RegExp | null {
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
 */
export function detectTicketId(input: string, patterns: string[]): string | null {
  const trimmed = input.trim().replace(/^#/, '')
  if (/^\d{3,}$/.test(trimmed)) return trimmed
  return extractTicketIds(input, patterns)[0] ?? null
}

/** Fills `{id}` and `{subject}` in the configured subject pattern */
export function buildSubject(pattern: string, ticket: { id: string; subject: string }): string {
  return pattern.replace(/\{id\}/g, ticket.id).replace(/\{subject\}/g, ticket.subject)
}

/** Support numbers mentioned in pasted release notes (R7) */
export function parseReleaseNotes(text: string, pattern: string): string[] {
  return extractTicketIds(text, [pattern])
}
