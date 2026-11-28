// Mail composition (pure) and the acceptance list of phase 2 for replies (integration with the mock).
import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureSupportSchema } from '../schema'
import { composeMail, defaultChannel, externalChecker, isExternalAddress, recipientOptions, sendBlocker, ticketSubject, type MailContext } from '../mail'
import { loadMailContext, parseMailRequest, sendCaseMail, type MailRequest } from '../mailService'
import { findCaseByDisplayId, listCaseEvents, listOutbox } from '../repo'
import { evaluateChecklist } from '../playbooks'
import { listLinks } from '../repo'
import { runTeam } from '../sync'
import { setupTeam, type TestTeam } from './teamSetup'

describe('mail – pure', () => {
  test('external check: domain, subdomain, none configured', () => {
    assert.equal(isExternalAddress('nina.weber@firma.example', ['firma.example']), false)
    assert.equal(isExternalAddress('x@mail.firma.example', ['firma.example']), false)
    assert.equal(isExternalAddress('peter@muster-ag.example', ['firma.example']), true)
    assert.equal(isExternalAddress('nina.weber@firma.example', []), true)
  })
  test('team members count as internal', () => {
    const check = externalChecker({ cfg: { mail: { internalDomains: ['firma.example'] } } as MailContext['cfg'], members: [{ id: '1', name: 'Anna', email: 'anna@team.example', roles: [], isActive: true }] })
    assert.equal(check('anna@team.example'), false)
    assert.equal(check('other@team.example'), true)
  })
  test('ticket subject pattern', () => {
    assert.equal(ticketSubject('AW: [Request ID :##{id}##] : {subject}', { displayId: '12401', subject: 'Option X' }), 'AW: [Request ID :##12401##] : Option X')
  })
})

describe('mail – acceptance phase 2 (mock)', () => {
  let team: TestTeam
  const user = () => ({ userId: team.users['Anna Müller'], name: 'Anna Müller' })
  const caseOf = (id: string) => findCaseByDisplayId(team.teamId, 'mock', id)!
  const req = (r: Partial<MailRequest>) => parseMailRequest(r as Record<string, unknown>) as MailRequest

  before(async () => {
    ensureSupportSchema()
    team = setupTeam()
    const r = await runTeam(team.teamId, { reason: 'test' })
    assert.equal(r.ok, true, r.error)
  })

  test('#12401: channel "like Outlook", Nina preselected, sender visible, subject with ##12401##', async () => {
    const ctx = await loadMailContext(team.teamId, caseOf('12401'), team.cfg, user())
    const tpl = { channel: 'outlook' as const, recipients: ['technician' as const] }
    assert.equal(defaultChannel(ctx, tpl), 'outlook')
    const opts = recipientOptions(ctx, tpl, 'outlook')
    const nina = opts.find((o) => o.preselected)!
    assert.equal(nina.name, 'Nina Weber')
    assert.equal(opts.filter((o) => o.preselected).length, 1)
    const requester = opts.find((o) => o.kind === 'requester')
    assert.ok(requester, 'requester is offered')
    assert.equal(requester!.preselected, false)
    assert.equal(requester!.external, true)
    const m = composeMail(ctx, { channel: 'outlook', templateKey: 'inquiry_answer', recipientIds: [nina.id] })
    assert.equal(m.from.email, 'team-phoenix@firma.example')
    assert.deepEqual(m.to.map((a) => a.email), ['support@firma.example'])
    assert.deepEqual(m.notifiedBySystem.map((a) => a.name), ['Nina Weber'])
    assert.match(m.subject, /##12401##/)
    assert.deepEqual(m.missingPlaceholders, ['answer'])
  })

  test('open placeholders block sending until confirmed', async () => {
    const ctx = await loadMailContext(team.teamId, caseOf('12401'), team.cfg, user())
    const m = composeMail(ctx, { channel: 'outlook', templateKey: 'inquiry_answer', recipientIds: ['technician'] })
    assert.equal(sendBlocker(ctx, m, {}), 'confirm_placeholders')
    assert.equal(sendBlocker(ctx, m, { placeholders: true }), null)
  })

  test('requester chosen → warning; without confirmExternal nothing is sent', async () => {
    const before = listOutbox(team.teamId, caseOf('12401').id).length
    const r2 = await sendCaseMail(team.teamId, caseOf('12401'), team.cfg, user(), req({ channel: 'outlook', templateKey: 'inquiry_answer', recipients: ['technician', 'requester'], body: 'Hallo Nina\nAntwort' } as never))
    assert.equal(r2.ok, false)
    assert.equal(r2.ok === false && 'blocker' in r2 ? r2.blocker : null, 'confirm_external')
    assert.equal(listOutbox(team.teamId, caseOf('12401').id).length, before)
  })

  test('#12401 send → outbox, timeline event, lane done, checklist step "answer" done', async () => {
    const r = await sendCaseMail(team.teamId, caseOf('12401'), team.cfg, user(), req({ channel: 'outlook', templateKey: 'inquiry_answer', recipients: ['technician'], body: 'Hallo Nina\n\nNein, Option X wirkt sich nicht aus.\n\nDanke und VG\nAnna' } as never))
    assert.equal(r.ok, true)
    assert.equal(r.ok && r.status, 'logged') // dev fallback: jsonTransport
    const c = caseOf('12401')
    assert.equal(c.lane, 'done')
    const out = listOutbox(team.teamId, c.id)
    assert.equal(out[0].kind, 'mail_outlook')
    assert.equal(out[0].status, 'logged')
    const ev = listCaseEvents(team.teamId, c.id).find((e) => e.kind === 'mail_sent')!
    assert.equal(ev.data.templateKey, 'inquiry_answer')
    assert.deepEqual(ev.data.to, ['ServiceDesk'])
    assert.deepEqual(ev.data.notified, ['Nina Weber'])
    const cl = evaluateChecklist(c, { cfg: team.cfg, events: listCaseEvents(team.teamId, c.id), links: listLinks(c.id) })
    assert.equal(cl.steps.find((s) => s.key === 'answer')?.done, true)
  })

  test('system channel is guided (manual_confirmed) and only for team cases', async () => {
    const r = await sendCaseMail(team.teamId, caseOf('12388'), team.cfg, user(), req({ channel: 'system', templateKey: 'prerequisites_missing', recipients: ['firstTechnician'], body: 'Hallo Nina\nbitte Version nennen' } as never))
    assert.equal(r.ok && r.status, 'manual_confirmed')
    assert.equal(caseOf('12388').lane, 'waiting_external')
    const blocked = await sendCaseMail(team.teamId, caseOf('12401'), team.cfg, user(), req({ channel: 'system', recipients: ['technician'], body: 'x' } as never))
    assert.equal(blocked.ok === false && 'blocker' in blocked ? blocked.blocker : null, 'channel_unavailable')
  })
})
