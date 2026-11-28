// /api/support/{summary, overview, meeting, sync, duty, handover, dev} – everything around the cases.
import { Router, type Request } from 'express'
import { getMockState, resetMockState, simulate } from './adapters/mock/mockAdapter'
import { endOfLocalDay, getDutyInfo } from './dutyService'
import { parseMailRequest } from './mailService'
import { buildOverview, buildSummary, loadDecorated } from './overview'
import { deleteTeamCases, getSyncState, listSyncStates, loadTeamSettings, maskedSecrets, setDutyState } from './repo'
import { handover, handoverMailOptions, handoverMailPreview, meetingStatus, sendHandoverMail } from './reportService'
import { devEndpointsEnabled, isConfigured } from './settings'
import { runTeam, syncIfStale } from './sync'

const router = Router()
const userId = (req: Request) => req.user!.id
const mailUser = (req: Request) => ({ userId: req.user!.id, name: req.user?.displayName ?? req.user?.username ?? '' })
const notConfigured = { error: 'Support cockpit is not set up', code: 'not_configured' }

/** Settings of the team, or null when the cockpit is not set up yet */
function configured(req: Request) {
  const rec = loadTeamSettings(req.teamId!)
  const secrets = maskedSecrets(req.teamId!)
  return isConfigured(rec.stored, rec.config, secrets.sdpToken.set && !secrets.sdpToken.unreadable) ? rec.config : null
}

// ─── Summary (badge, dashboard card) and overview tab ────────────────────────

router.get('/summary', (req, res) => {
  const cfg = configured(req)
  if (!cfg) return res.json({ configured: false })
  syncIfStale(req.teamId!)
  res.json(buildSummary(req.teamId!, cfg, userId(req), loadDecorated(req.teamId!, cfg, userId(req))))
})

router.get('/overview', (req, res) => {
  const cfg = configured(req)
  if (!cfg) return res.status(409).json({ error: 'Support cockpit is not set up', code: 'not_configured' })
  syncIfStale(req.teamId!)
  res.json(buildOverview(req.teamId!, cfg, userId(req)))
})

// ─── Status for the support meeting (no meeting tab, decision 27.11.2026) ────

router.get('/meeting/status', (req, res) => {
  const cfg = configured(req)
  if (!cfg) return res.status(409).json(notConfigured)
  const status = meetingStatus(req.teamId!, cfg, userId(req))
  if (!status) return res.status(409).json({ error: 'No meeting days configured', code: 'no_meeting_schedule' })
  res.json(status)
})

// ─── Synchronisation ──────────────────────────────────────────────────────────

const lastManual = new Map<string, number>()
const MANUAL_THROTTLE_MS = 30_000

/** "Refresh" button: runs a sync (throttled to once per 30 s and team) and waits for it */
router.post('/sync', async (req, res) => {
  if (!configured(req)) return res.status(409).json({ error: 'Support cockpit is not set up', code: 'not_configured' })
  const teamId = req.teamId!
  if (Date.now() - (lastManual.get(teamId) ?? 0) < MANUAL_THROTTLE_MS) {
    return res.json({ started: false, throttled: true, lastSuccessAt: getSyncState(teamId, 'all')?.lastSuccessAt ?? null })
  }
  lastManual.set(teamId, Date.now())
  const r = await runTeam(teamId, { reason: 'manual', reconcile: true })
  res.json({ started: r.ran, ok: r.ok, error: r.error ?? null, lastSuccessAt: getSyncState(teamId, 'all')?.lastSuccessAt ?? null })
})

router.get('/sync/status', (req, res) => {
  res.json(listSyncStates(req.teamId!))
})

// ─── Duty: "deputy active" and handover acknowledgement ──────────────────────

router.post('/duty/deputy-active', (req, res) => {
  const cfg = configured(req)
  if (!cfg) return res.status(409).json({ error: 'Support cockpit is not set up', code: 'not_configured' })
  const active = req.body?.active === true
  setDutyState(req.teamId!, { deputyActive: active, deputyActiveUntil: active ? endOfLocalDay() : undefined })
  const d = getDutyInfo(req.teamId!, cfg)
  res.json({ deputyActive: d.deputyActive, until: d.deputyActiveUntil ?? null })
})

/** "Take over duty": only the member of the current duty assignment (or an admin on their behalf) */
router.post('/handover/ack', (req, res) => {
  const cfg = configured(req)
  if (!cfg) return res.status(409).json({ error: 'Support cockpit is not set up', code: 'not_configured' })
  const d = getDutyInfo(req.teamId!, cfg)
  if (!d.current) return res.status(409).json({ error: 'Nobody is on duty', code: 'no_duty' })
  if (req.user?.memberId !== d.current.memberId) return res.status(403).json({ error: 'Only the member on duty can take over', code: 'not_on_duty' })
  const at = new Date().toISOString()
  setDutyState(req.teamId!, { handoverAckAt: at, handoverAckBy: req.user?.displayName ?? '', handoverAssignmentId: d.current.assignmentId })
  res.json({ ackAt: at })
})

/** Handover tab: built from the current state, nothing is stored except the acknowledgement */
router.get('/handover', (req, res) => {
  const cfg = configured(req)
  if (!cfg) return res.status(409).json(notConfigured)
  res.json(handover(req.teamId!, cfg, { id: userId(req), memberId: req.user?.memberId }))
})

// "Info to support" (template duty_change): the reply dialog's mail logic without a case, internal channel only
router.get('/handover/mail/options', async (req, res) => {
  const cfg = configured(req)
  if (!cfg) return res.status(409).json(notConfigured)
  res.json(await handoverMailOptions(req.teamId!, cfg, mailUser(req)))
})

router.post('/handover/mail/preview', async (req, res) => {
  const cfg = configured(req)
  if (!cfg) return res.status(409).json(notConfigured)
  const parsed = parseMailRequest({ ...(req.body ?? {}), channel: 'internal' })
  if ('error' in parsed) return res.status(400).json({ error: 'Invalid mail request', code: parsed.error })
  res.json(await handoverMailPreview(req.teamId!, cfg, mailUser(req), parsed))
})

router.post('/handover/mail/send', async (req, res) => {
  const cfg = configured(req)
  if (!cfg) return res.status(409).json(notConfigured)
  const parsed = parseMailRequest({ ...(req.body ?? {}), channel: 'internal' })
  if ('error' in parsed) return res.status(400).json({ error: 'Invalid mail request', code: parsed.error })
  const r = await sendHandoverMail(req.teamId!, cfg, mailUser(req), parsed)
  if (r.ok) return res.json({ outboxId: r.outboxId, status: r.status })
  if ('blocker' in r) return res.status(422).json({ error: 'Mail cannot be sent yet', code: r.blocker, preview: r.preview })
  res.status(r.error === 'mail_not_configured' ? 503 : 502).json({ error: 'Mail could not be sent', code: r.error, outboxId: r.outboxId })
})

// ─── Demo only: simulation and reset (mock adapter, SUPPORT_DEV_ENDPOINTS=true, never in production) ─
// Otherwise 404 for everyone, admins included (SEC-11). Simulate: support write (router guard);
// reset: admins only.

const devAllowed = (req: Request) => {
  const cfg = configured(req)
  return cfg && devEndpointsEnabled(cfg) ? cfg : null
}

router.post('/dev/simulate', async (req, res) => {
  const cfg = devAllowed(req)
  if (!cfg) return res.status(404).json({ error: 'Not available', code: 'not_available' })
  const scenario = typeof req.body?.scenario === 'string' ? req.body.scenario.slice(0, 100) : ''
  const result = simulate(getMockState(req.teamId!, cfg.connection.mockDataset), scenario)
  if (!result.ok) return res.status(400).json({ error: result.message, code: 'invalid_scenario' })
  // Apply at once, like the next scheduled sync would (reconcile finds tickets that left the team)
  const sync = await runTeam(req.teamId!, { reason: 'simulate', forceAzure: result.forceAzure, reconcile: true })
  res.json({ message: result.message, sync })
})

router.post('/dev/reset-demo', async (req, res) => {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Only admins can reset the demo', code: 'admin_only' })
  const cfg = devAllowed(req)
  if (!cfg) return res.status(404).json({ error: 'Not available', code: 'not_available' })
  deleteTeamCases(req.teamId!, 'mock')
  resetMockState(req.teamId!)
  const sync = await runTeam(req.teamId!, { reason: 'reset-demo' })
  res.json({ sync })
})

export default router
