import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_TEMPLATES_DE, DEFAULT_TEMPLATES_EN, remainingPlaceholders, render, renderTemplate, resolveTemplate,
} from '../templates'
import { formatDateCH } from '../time'

describe('templates', () => {
  test('fills nested variables, also with spaces inside the braces', () => {
    const r = render('Hallo {{technician.firstName}}, #{{ ticket.id }}', { technician: { firstName: 'Nina' }, ticket: { id: '12401' } })
    assert.deepEqual(r, { text: 'Hallo Nina, #12401', missing: [] })
  })

  test('unknown and empty values stay as placeholders and are reported once', () => {
    const r = render('{{bug.id}} / {{bug.id}} / {{commitment.version}}', { bug: {}, commitment: { version: '' } })
    assert.equal(r.text, '{{bug.id}} / {{bug.id}} / {{commitment.version}}')
    assert.deepEqual(r.missing, ['bug.id', 'commitment.version'])
  })

  test('free text placeholders are always left for the author', () => {
    const r = render('{{answer}}', { answer: 'would be ignored' })
    assert.deepEqual(r, { text: '{{answer}}', missing: ['answer'] })
  })

  test('objects are not rendered as [object Object]', () => {
    assert.deepEqual(render('{{ticket}}', { ticket: { id: '1' } }).missing, ['ticket'])
  })

  test('renderTemplate renders subject and body and merges missing', () => {
    const tpl = resolveTemplate('acute_sm_po', 'de')!
    const r = renderTemplate(tpl, { ticket: { id: '12388', subject: 'Export bricht ab' }, me: { firstName: 'Anna' } })
    assert.equal(r.subject, '[Team Board] Akut: #12388 – Export bricht ab')
    assert.ok(r.body.startsWith('Hallo\n\n#12388 ist ein Akut-Fall'))
    assert.deepEqual(r.missing.sort(), ['bug.id', 'bug.url', 'caseUrl', 'note'])
  })

  test('inquiry_answer matches the spec text', () => {
    const tpl = resolveTemplate('inquiry_answer', 'de')!
    const r = renderTemplate(tpl, { technician: { firstName: 'Nina' }, ticket: { id: '12401' }, me: { firstName: 'Anna' }, team: { signature: 'Team Phoenix Support' } })
    assert.equal(r.body, 'Hallo Nina\n\nzu deiner Frage zu #12401:\n\n{{answer}}\n\nDas Ticket bleibt bei dir. Melde dich gern, falls noch etwas offen ist.\n\nDanke und VG\nAnna – Team Phoenix Support')
    assert.deepEqual(r.missing, ['answer'])
    assert.equal(tpl.channel, 'outlook')
    assert.equal(tpl.laneAfter, 'done')
  })

  test('team overrides replace the body but keep channel and lane', () => {
    const tpl = resolveTemplate('inquiry_answer', 'de', { inquiry_answer: { body: 'Kurz: {{answer}}' } })!
    assert.equal(tpl.body, 'Kurz: {{answer}}')
    assert.equal(tpl.channel, 'outlook')
  })

  test('German and English defaults cover the same keys with the same metadata', () => {
    assert.deepEqual(DEFAULT_TEMPLATES_DE.map((t) => t.key), DEFAULT_TEMPLATES_EN.map((t) => t.key))
    for (const de of DEFAULT_TEMPLATES_DE) {
      const en = DEFAULT_TEMPLATES_EN.find((t) => t.key === de.key)!
      assert.deepEqual([en.channel, en.laneAfter, en.recipients], [de.channel, de.laneAfter, de.recipients], de.key)
    }
  })

  test('remainingPlaceholders finds what the user did not replace', () => {
    assert.deepEqual(remainingPlaceholders('Hallo Nina\n{{answer}}\n{{ note }}'), ['answer', 'note'])
  })

  test('dates are formatted dd.MM.yyyy', () => {
    assert.equal(formatDateCH('2026-12-15'), '15.12.2026')
    assert.equal(formatDateCH(''), '')
  })
})
