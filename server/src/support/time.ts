// Small date helpers working in server-local time (TZ, see OPERATIONS.md).
// The server has no date-fns, and toISOString() would give the UTC date instead of the local one.

const pad = (n: number) => String(n).padStart(2, '0')

/** yyyy-MM-dd of the given moment in local time */
export function localDateISO(d: Date = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Adds whole days to a yyyy-MM-dd date (calendar arithmetic, DST-safe) */
export function addDaysISO(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number)
  return localDateISO(new Date(y, m - 1, d + days))
}

/** Parses 'HH:mm' into minutes after midnight; invalid input → null */
export function parseTimeOfDay(value: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(value.trim())
  if (!m) return null
  const h = Number(m[1]), min = Number(m[2])
  if (h > 23 || min > 59) return null
  return h * 60 + min
}

/** dd.MM.yyyy for a yyyy-MM-dd or ISO timestamp (local time), '' for empty input */
export function formatDateCH(value?: string | null): string {
  if (!value) return ''
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(value)
  const d = dateOnly ? new Date(Number(value.slice(0, 4)), Number(value.slice(5, 7)) - 1, Number(value.slice(8, 10))) : new Date(value)
  if (Number.isNaN(d.getTime())) return ''
  return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`
}
