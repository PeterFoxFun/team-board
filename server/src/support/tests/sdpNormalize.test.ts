import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConversation, normalizeRequest, sdpFields, sdpTimeToIso } from '../adapters/sdp/sdpNormalize'
import requests from '../adapters/mock/fixtures/requests.json'
import conversations from '../adapters/mock/fixtures/conversations.json'

const raw = (id: string) => requests.requests.find((r) => r.id === id)!
const convs = conversations.conversations as Record<string, unknown[]>

describe('sdpNormalize – requests (fixtures)', () => {
  test('#12388: all core fields', () => {
    const r = normalizeRequest(raw('12388'))
    assert.equal(r.externalId, '12388')
    assert.equal(r.displayId, '12388')
    assert.equal(r.subject, 'Export bricht bei grossen Dossiers ab')
    assert.equal(r.status, 'Open')
    assert.equal(r.priority, 'Hoch')
    assert.equal(r.groupName, 'Entwicklung Team Phoenix')
    assert.deepEqual(r.technician, { name: 'Team Phoenix', email: 'team-phoenix@firma.example' })
    assert.deepEqual(r.requester, { name: 'Peter Kunde', email: 'peter.kunde@muster-ag.example', org: 'Muster AG' })
    assert.equal(r.createdAt, '2026-11-27T04:30:00.000Z')
    assert.equal(r.updatedAt, '2026-11-27T06:00:00.000Z')
    assert.equal(r.hasAttachments, true)
    assert.deepEqual(r.fields, { udf_sline_1201: '12.2.4' }) // null UDF dropped
    assert.deepEqual(r.firstTechnician, { name: 'Nina Weber', email: 'nina.weber@firma.example' })
  })

  test('without display_id the id is the display number', () => {
    assert.equal(normalizeRequest(raw('12345')).displayId, '12345')
  })

  test('closed request keeps its status', () => {
    const r = normalizeRequest(raw('12102'))
    assert.equal(r.status, 'Geschlossen')
    assert.equal(r.fields.udf_sline_1234, '12.2.5')
  })

  test('every fixture request normalises without crashing', () => {
    for (const r of [...requests.requests, ...requests.pending]) {
      const n = normalizeRequest(r)
      assert.ok(n.externalId && n.subject, r.id)
    }
  })

  test('garbage input yields empty values instead of an exception', () => {
    const n = normalizeRequest({ id: 5, status: 'weird', created_time: { value: 'x' }, udf_fields: 'no' })
    assert.equal(n.externalId, '5')
    assert.equal(n.status, undefined)
    assert.equal(n.createdAt, undefined)
    assert.deepEqual(n.fields, {})
    assert.equal(normalizeRequest(null).externalId, '')
  })

  test('time and field helpers', () => {
    assert.equal(sdpTimeToIso({ display_value: 'x', value: '1795762800000' }), '2026-11-27T07:00:00.000Z')
    assert.equal(sdpTimeToIso(1795762800000), '2026-11-27T07:00:00.000Z')
    assert.equal(sdpTimeToIso(undefined), undefined)
    assert.deepEqual(sdpFields({ a: { name: 'Pick' }, b: 3, c: null, d: '' }), { a: 'Pick', b: '3' })
  })
})

describe('sdpNormalize – conversations (fixtures)', () => {
  test('notification from SDP is a system entry with recipients', () => {
    const c = normalizeConversation(convs['12401'][0])
    assert.equal(c.direction, 'system')
    assert.equal(c.from?.email, 'support@firma.example')
    assert.deepEqual(c.to.map((p) => p.email), ['entwicklung-phoenix@firma.example'])
    assert.deepEqual(c.cc.map((p) => p.email), ['nina.weber@firma.example'])
    assert.equal(c.sentAt, '2026-11-27T06:20:00.000Z')
  })

  test('mail body is cleaned and the quote is split off', () => {
    const c = normalizeConversation(convs['12388'][1])
    assert.equal(c.direction, 'in')
    assert.equal(c.bodyText, 'Hallo zusammen\n\nKunde hat es auf 12.2.5 nachgestellt, gleiches Verhalten. Logfile liegt im Ticket.\n\nGruss Nina')
    assert.ok(c.quotedText?.startsWith('-----Original Message-----'))
  })

  test('metadataOnly drops the contents', () => {
    const c = normalizeConversation(convs['12388'][1], { metadataOnly: true })
    assert.equal(c.bodyText, undefined)
    assert.equal(c.quotedText, undefined)
    assert.equal(c.subject, 'AW: [Request ID :##12388##] : Export bricht bei grossen Dossiers ab')
  })

  test('attachment flag is kept, contents are never part of the DTO', () => {
    const c = normalizeConversation(convs['12355'][0])
    assert.equal(c.hasAttachments, true)
    assert.ok(!('attachments' in c))
  })
})
