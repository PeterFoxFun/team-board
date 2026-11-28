// Regression tests for E8 of the security fixes (SEC-23): in demo mode (mock adapter) the cockpit never
// hands a mail to SMTP – replies, duty change mail, notifications, test mail and @mentions in notes are
// only logged (status 'logged'), even with SMTP_HOST set. A spy replaces nodemailer's SMTP transport,
// so nothing leaves the machine; a control case with an SDP team proves the spy sees real SMTP sends.
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import type { AddressInfo } from 'node:net'
import type { Server } from 'node:http'
import express, { type Request } from 'express'
import nodemailer from 'nodemailer'
import { sendMail } from '../../email'
import { deliver, type ComposedMail } from '../mail'
import { parseMailRequest, sendCaseMail, type MailRequest } from '../mailService'
import { flushDue, processNewEvents } from '../notifications'
import { findCaseByDisplayId, insertEvents, listNotifications, listOutbox } from '../repo'
import { sendHandoverMail } from '../reportService'
import supportRouter from '../routes'
import { DEFAULT_SETTINGS, DEMO_PRESET, mailLogOnly } from '../settings'
import { ensureSupportSchema } from '../schema'
import { runTeam } from '../sync'
import { emailOf, setupTeam, type TestTeam } from './teamSetup'

type CreateTransport = typeof nodemailer.createTransport

/** Every mail handed to a non-json (SMTP) transport */
const smtpSends: unknown[] = []
let smtpTransports = 0
const originalCreateTransport: CreateTransport = nodemailer.createTransport

function installSmtpSpy() {
  const spy = ((options: unknown, ...rest: unknown[]) => {
    if (options && typeof options === 'object' && (options as { jsonTransport?: boolean }).jsonTransport) {
      return (originalCreateTransport as (...a: unknown[]) => unknown).call(nodemailer, options, ...rest)
    }
    smtpTransports++
    return { sendMail: async (m: unknown) => { smtpSends.push(m); return { messageId: '<fake@smtp.invalid>' } } }
  }) as unknown as CreateTransport
  ;(nodemailer as { createTransport: CreateTransport }).createTransport = spy
}

const saved: Record<string, string | undefined> = {}
function setEnv(vars: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(vars)) {
    if (!(k in saved)) saved[k] = process.env[k]
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
}
function restoreEnv() {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
    delete saved[k]
  }
}

const reset = () => { smtpSends.length = 0; smtpTransports = 0 }

describe('SEC-23: demo mode never sends mail', () => {
  let team: TestTeam
  const anna = () => ({ userId: team.users['Anna Müller'], name: 'Anna Müller' })
  const req = (r: Record<string, unknown>) => parseMailRequest(r) as MailRequest
  const caseOf = (id: string) => findCaseByDisplayId(team.teamId, 'mock', id)!

  before(async () => {
    ensureSupportSchema()
    team = setupTeam({ settings: { mail: { ...DEMO_PRESET.mail, supportTeamAddress: 'support@firma.example' } } })
    const r = await runTeam(team.teamId, { reason: 'test' })
    assert.equal(r.ok, true, r.error)
    installSmtpSpy()
    // A (fake) SMTP server is configured – without the demo guard mails would go out
    setEnv({ SMTP_HOST: 'smtp.invalid', SUPPORT_MAIL_LOG: 'false' })
  })

  after(() => {
    ;(nodemailer as { createTransport: CreateTransport }).createTransport = originalCreateTransport
    restoreEnv()
  })

  test('mailLogOnly: only the mock adapter', () => {
    assert.equal(mailLogOnly({ connection: { ...DEFAULT_SETTINGS.connection, kind: 'mock' } }), true)
    assert.equal(mailLogOnly({ connection: { ...DEFAULT_SETTINGS.connection, kind: 'servicedeskplus' } }), false)
  })

  test('control: without logOnly the SMTP transport is used (the spy sees it)', async () => {
    reset()
    const r = await sendMail({ to: ['a@firma.example'], subject: 's', text: 't' })
    assert.equal(r.status, 'sent')
    assert.equal(smtpSends.length, 1)
  })

  test('deliver: mock team → logged, SDP team → sent', async () => {
    const m = { channel: 'internal', from: { name: 'Team', email: 'team@firma.example' }, to: [{ name: 'A', email: 'a@firma.example' }], cc: [], notifiedBySystem: [], subject: 's', body: 'b', html: '<p>b</p>' } as unknown as ComposedMail
    reset()
    assert.equal((await deliver(m, { connection: { ...DEFAULT_SETTINGS.connection, kind: 'mock' } })).status, 'logged')
    assert.equal(smtpSends.length, 0)
    assert.equal((await deliver(m, { connection: { ...DEFAULT_SETTINGS.connection, kind: 'servicedeskplus' } })).status, 'sent')
    assert.equal(smtpSends.length, 1)
  })

  test('also in production: demo mails are logged, never sent', async () => {
    const m = { channel: 'internal', from: { name: 'T', email: 't@firma.example' }, to: [{ name: 'A', email: 'a@firma.example' }], cc: [], notifiedBySystem: [], subject: 's', body: 'b', html: '' } as unknown as ComposedMail
    setEnv({ NODE_ENV: 'production' })
    try {
      reset()
      assert.equal((await deliver(m, team.cfg)).status, 'logged')
      assert.equal(smtpSends.length, 0)
    } finally {
      setEnv({ NODE_ENV: saved.NODE_ENV })
    }
  })

  test('reply (outlook channel) → outbox status logged, no SMTP', async () => {
    reset()
    const r = await sendCaseMail(team.teamId, caseOf('12401'), team.cfg, anna(), req({ channel: 'outlook', templateKey: 'inquiry_answer', recipients: ['technician'], body: 'Hallo Nina\n\nAntwort\n\nAnna' }))
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.equal(r.ok && r.status, 'logged')
    assert.equal(listOutbox(team.teamId, caseOf('12401').id)[0]?.status, 'logged')
    assert.equal(smtpSends.length, 0)
    assert.equal(smtpTransports, 0)
  })

  test('duty change mail → logged, no SMTP', async () => {
    reset()
    const r = await sendHandoverMail(team.teamId, team.cfg, anna(), req({ channel: 'internal', recipients: ['supportTeam'] }))
    assert.equal(r.ok, true, JSON.stringify(r))
    assert.equal(r.ok && r.status, 'logged')
    assert.equal(smtpSends.length, 0)
  })

  test('notifications → status logged, no SMTP', async () => {
    const t0 = new Date(2026, 10, 26, 9, 0)
    processNewEvents(team.teamId, team.cfg, t0) // first pass only sets the cursor
    insertEvents(team.teamId, caseOf('12388').id, [{ kind: 'inbound_mail', actorType: 'external', data: {} }], new Date(2026, 10, 26, 10, 0).toISOString())
    processNewEvents(team.teamId, team.cfg, new Date(2026, 10, 26, 10, 0))
    reset()
    const sent = await flushDue(team.teamId, team.cfg, new Date(2026, 10, 27, 10, 0))
    assert.ok(sent >= 1, 'a notification was due')
    const anna = listNotifications(team.teamId).filter((n) => n.recipientEmail === emailOf('Anna Müller'))
    assert.ok(anna.length > 0 && anna.every((n) => n.status === 'logged'), JSON.stringify(anna.map((n) => n.status)))
    assert.equal(smtpSends.length, 0)
  })

  describe('HTTP: settings, test mail, @mention in a note', () => {
    let server: Server
    let origin = ''

    before(async () => {
      const app = express()
      app.use(express.json())
      app.use((r, _res, next) => {
        r.user = { id: team.users['Anna Müller'], username: 'anna', displayName: 'Anna Müller', role: 'admin', pagePermissions: {} } as unknown as Request['user']
        r.teamId = team.teamId
        next()
      })
      app.use('/api/support', supportRouter)
      server = app.listen(0, '127.0.0.1')
      await new Promise<void>((resolve) => server.once('listening', () => resolve()))
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    })

    after(() => new Promise<void>((resolve) => server.close(() => resolve())))

    const call = (method: string, path: string, body?: unknown) => fetch(`${origin}/api/support${path}`, {
      method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
    })

    test('GET /settings reports mailTransport "demo" despite SMTP_HOST', async () => {
      const res = await call('GET', '/settings')
      assert.equal(res.status, 200)
      assert.equal((await res.json() as { mailTransport: string }).mailTransport, 'demo')
    })

    test('POST /settings/test-mail → status logged, no SMTP', async () => {
      reset()
      const res = await call('POST', '/settings/test-mail')
      assert.equal(res.status, 200)
      assert.equal((await res.json() as { status: string }).status, 'logged')
      assert.equal(smtpSends.length, 0)
    })

    test('@mention in a note sends no mail', async () => {
      reset()
      const res = await call('POST', `/cases/${caseOf('12401').id}/notes`, { content: 'Bitte ansehen @Max Berger danke' })
      assert.equal(res.status, 201)
      await new Promise((r) => setTimeout(r, 20))
      assert.equal(smtpTransports, 0)
      assert.equal(smtpSends.length, 0)
    })
  })
})
