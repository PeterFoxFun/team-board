// Turns mail HTML from the support system into readable plain text (pure functions).
// Conversations are shown as plain text only — no HTML from external mails reaches the browser.

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü', szlig: 'ß',
  eacute: 'é', egrave: 'è', agrave: 'à', ccedil: 'ç',
  laquo: '«', raquo: '»', bdquo: '„', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’',
  ndash: '–', mdash: '—', hellip: '…', euro: '€', copy: '©', reg: '®',
}

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10)
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole
    }
    return NAMED_ENTITIES[code] ?? whole
  })
}

/** HTML → plain text with line breaks for block elements */
export function htmlToText(html: string): string {
  if (!html) return ''
  let s = html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    // </li> needs no break of its own: the next <li> (or </ul>) starts a new line
    .replace(/<\/(p|div|tr|h[1-6]|blockquote|pre|table|ul|ol)>/gi, '\n')
    .replace(/<(p|div|tr|h[1-6]|blockquote|pre|table|ul|ol)(\s[^>]*)?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
  s = decodeEntities(s)
  return s
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t ]+$/g, '').replace(/^[ \t ]+/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// Lines that start a quoted earlier message (Outlook, Gmail-style, German and English).
// "Von:/From:" headers are handled separately in splitQuoted().
const QUOTE_MARKERS: RegExp[] = [
  /^-{2,}\s*(Original Message|Ursprüngliche Nachricht|Originalnachricht)\s*-{2,}/i,
  /^Am .+ schrieb .+:$/i,
  /^On .+ wrote:$/i,
  /^_{8,}$/,
  /^>/,
]

/** Splits plain text into the new part and the quoted history (shown collapsed) */
export function splitQuoted(text: string): { body: string; quoted?: string } {
  const lines = text.split('\n')
  const idx = lines.findIndex((line, i) => {
    if (i === 0) return false // a mail never starts with its own quote
    const t = line.trim()
    if (/^(Von|From):\s/i.test(t)) {
      // "From:" only counts as a quote header when it is followed by a typical header line
      const following = lines.slice(i + 1, i + 4).join('\n')
      return /^(Gesendet|Sent|An|To|Datum|Date|Betreff|Subject):/im.test(following)
    }
    return QUOTE_MARKERS.some((re) => re.test(t))
  })
  if (idx === -1) return { body: text.trim() }
  const body = lines.slice(0, idx).join('\n').trim()
  const quoted = lines.slice(idx).join('\n').trim()
  return quoted ? { body, quoted } : { body }
}
