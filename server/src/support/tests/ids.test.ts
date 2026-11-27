import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { buildSubject, detectTicketId, extractTicketIds, parseReleaseNotes } from '../ids'
import { DEFAULT_SETTINGS } from '../settings'

const { idPatterns, releaseNotesIdPattern, subjectPattern } = DEFAULT_SETTINGS.mail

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

  test('release notes: matches the acceptance example of phase 3', () => {
    assert.deepEqual(parseReleaseNotes('Behoben: SDP 12345, #12177, Ticket 99999', releaseNotesIdPattern), ['12345', '12177', '99999'])
  })

  test('release notes: version numbers are not taken for ticket numbers', () => {
    assert.deepEqual(parseReleaseNotes('Version 12.3 – behoben: Support #12290', releaseNotesIdPattern), ['12290'])
  })

  test('buildSubject fills the configured pattern', () => {
    assert.equal(buildSubject(subjectPattern, { id: '12401', subject: 'Frage' }), 'AW: [Request ID :##12401##] : Frage')
  })
})
