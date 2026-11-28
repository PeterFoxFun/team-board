import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { MAX_DETECT_INPUT, buildSubject, detectTicketId, extractTicketIds, isSafeIdPattern } from '../ids'
import { DEFAULT_SETTINGS } from '../settings'

const { idPatterns, subjectPattern } = DEFAULT_SETTINGS.mail

describe('ids', () => {
  test('detects the ID in an SDP subject', () => {
    assert.equal(detectTicketId('AW: [Request ID :##12401##] : Wirkt sich die Option aus?', idPatterns), '12401')
  })

  test('a bare number (with or without #) wins', () => {
    assert.equal(detectTicketId('12388', idPatterns), '12388')
    assert.equal(detectTicketId('  #12388 ', idPatterns), '12388')
  })

  test('finds IDs in pasted mail text', () => {
    assert.equal(detectTicketId('Hallo, kannst du dir SDP-12355 anschauen?', idPatterns), '12355')
    assert.equal(detectTicketId('Request ID : 12410 – Volltextsuche', idPatterns), '12410')
  })

  test('returns null when nothing is recognisable', () => {
    assert.equal(detectTicketId('Hallo zusammen, kurze Frage zur Version 12.3', idPatterns), null)
  })

  test('extractTicketIds keeps order of appearance and removes duplicates', () => {
    assert.deepEqual(extractTicketIds('##12345## und Ticket 12177, nochmals ##12345##', idPatterns), ['12345', '12177'])
  })

  test('invalid configured patterns are skipped instead of throwing', () => {
    assert.deepEqual(extractTicketIds('##12345##', ['(unclosed', '##(\\d+)##']), ['12345'])
  })

  test('ReDoS guard: default patterns are safe, nested quantifiers are not (SEC-07)', () => {
    for (const p of idPatterns) assert.equal(isSafeIdPattern(p), true, p)
    for (const p of ['^(a+)+$', '(a*)*', '((a+))+', '(a|aa)+', '(?:\\d+)*', '(\\d+){2,}', 'x'.repeat(201), '(']) {
      assert.equal(isSafeIdPattern(p), false, p)
    }
    assert.equal(isSafeIdPattern('\\(a+\\)+'), true) // escaped parentheses are no group
    assert.equal(isSafeIdPattern('([a+]+)'), true) // quantifier characters inside a class are literal
  })

  test('detectTicketId on 20 000 characters stays fast; an unsafe pattern is skipped at runtime', () => {
    const long = 'a'.repeat(20_000) + '!'
    let start = performance.now()
    assert.equal(detectTicketId(long, idPatterns), null)
    assert.ok(performance.now() - start < 100, 'default patterns on 20 000 chars')
    start = performance.now()
    assert.equal(detectTicketId(`${'a'.repeat(40)}!`, ['^(a+)+$']), null)
    assert.ok(performance.now() - start < 100, 'unsafe stored pattern is not executed')
    // the number is still found when it is near the start of a long pasted text
    assert.equal(detectTicketId(`AW: [Request ID :##12401##] : Frage\n${'x'.repeat(20_000)}`, idPatterns), '12401')
    assert.equal(detectTicketId(`${'x'.repeat(MAX_DETECT_INPUT)} ##12401##`, idPatterns), null)
  })

  test('buildSubject fills the configured pattern', () => {
    assert.equal(buildSubject(subjectPattern, { id: '12401', subject: 'Frage' }), 'AW: [Request ID :##12401##] : Frage')
  })
})
