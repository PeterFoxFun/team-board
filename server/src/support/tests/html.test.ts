import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { decodeEntities, htmlToText, splitQuoted } from '../html'

describe('html', () => {
  test('converts block elements and <br> into line breaks', () => {
    assert.equal(htmlToText('<p>Hallo Lukas<br>wir haben den Bug erfasst.</p><p>Danke</p>'), 'Hallo Lukas\nwir haben den Bug erfasst.\n\nDanke')
  })

  test('removes tags, scripts and styles', () => {
    assert.equal(htmlToText('<style>p{color:red}</style><script>alert(1)</script><p>Text <b>fett</b></p>'), 'Text fett')
  })

  test('decodes named and numeric entities', () => {
    assert.equal(decodeEntities('Gr&uuml;sse &amp; &lt;OK&gt; &#8222;x&#x201C;'), 'Grüsse & <OK> „x“')
    assert.equal(decodeEntities('&unknown; bleibt'), '&unknown; bleibt')
  })

  test('collapses more than one empty line and trims', () => {
    assert.equal(htmlToText('<div>A</div><div></div><div></div><div>B</div>'), 'A\n\nB')
  })

  test('lists become dashes', () => {
    assert.equal(htmlToText('<ul><li>eins</li><li>zwei</li></ul>'), '- eins\n- zwei')
  })

  test('splits off an Outlook "Original Message" block (fixture c-12388-2)', () => {
    const html = '<div>Hallo zusammen<br><br>Kunde hat es auf 12.2.5 nachgestellt, gleiches Verhalten. Logfile liegt im Ticket.<br><br>Gruss Nina</div><div>-----Original Message-----<br>From: ServiceDesk<br>Das Ticket wurde der Gruppe zugewiesen.</div>'
    const { body, quoted } = splitQuoted(htmlToText(html))
    assert.equal(body, 'Hallo zusammen\n\nKunde hat es auf 12.2.5 nachgestellt, gleiches Verhalten. Logfile liegt im Ticket.\n\nGruss Nina')
    assert.ok(quoted?.startsWith('-----Original Message-----'))
  })

  test('splits at a German Outlook header block', () => {
    const text = 'Passt so.\n\nVon: Nina Weber\nGesendet: Montag, 23. November 2026 09:00\nAn: Team\nBetreff: Frage'
    const { body, quoted } = splitQuoted(text)
    assert.equal(body, 'Passt so.')
    assert.ok(quoted?.startsWith('Von: Nina Weber'))
  })

  test('a lone "Von:" line inside the text is not a quote header', () => {
    const text = 'Hallo\nVon: hier aus geht es weiter.\nGruss'
    assert.deepEqual(splitQuoted(text), { body: text })
  })

  test('text without a quote stays complete', () => {
    assert.deepEqual(splitQuoted('Nur neuer Text'), { body: 'Nur neuer Text' })
  })
})
