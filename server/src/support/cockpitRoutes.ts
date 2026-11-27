// /api/support/{summary, overview, sync, duty, handover, dev} – everything around the cases.
import { Router, type Request } from 'express'
import { getMockState, resetMockState, simulate } from './adapters/mock/mockAdapter'
import { endOfLocalDay, getDutyInfo } from './dutyService'
import { buildOverview, buildSummary, loadDecorated } from './overview'
import { deleteTeamCases, deleteTeamReleases, getSyncState, listSyncStates, loadTeamSettings, maskedSecrets, setDutyState } from './repo'
import { isConfigured } from './settings'
import { runTeam, syncIfStale } from './sync'

const router = Router()
const userId = (req: Request) => req.user!.id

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

// ─── Demo only: simulation and reset (mock adapter, never in production) ─────

const devAllowed = (req: Request) => {
  const cfg = configured(req)
  return cfg && cfg.connection.kind === 'mock' && process.env.NODE_ENV !== 'production' ? cfg : null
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
  deleteTeamReleases(req.teamId!)
  resetMockState(req.teamId!)
  const sync = await runTeam(req.teamId!, { reason: 'reset-demo' })
  res.json({ sync })
})

export default router
