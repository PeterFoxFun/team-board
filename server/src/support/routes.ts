// Express router /api/support/* (mounted behind teamGuard → req.teamId, requirePageAccess for 'support').
// requirePageAccess already enforces read (GET) vs. write (everything else); admin-only and
// sub-permission checks happen here, because requirePageAccess lets admins through unconditionally.
import { Router, type Request, type Response, type NextFunction } from 'express'
import { AdapterError } from './adapters/adapter'
import { createAdapter } from './adapters/registry'
import { getSecretKey, SecretKeyError } from './crypto'
import { loadTeamSettings, maskedSecrets, readSecret, saveTeamSettings, storeSecret } from './repo'
import {
  ADMIN_ONLY_PATHS, DEMO_PRESET, changedAdminPaths, deepMerge, isConfigured, mergeSettings, sanitizeSettings, validateBaseUrl,
} from './settings'
import { SECRET_KINDS, type SecretKind, type SupportTeamSettings } from './types'
import caseRoutes from './caseRoutes'
import cockpitRoutes from './cockpitRoutes'

const router = Router()

const isAdmin = (req: Request) => req.user?.role === 'admin'

/** support-sdp-write is opt-in: a missing key means "not allowed" */
export const canWriteSdp = (req: Request) =>
  isAdmin(req) || (req.user?.pagePermissions?.['support-sdp-write'] ?? 'none') !== 'none'

// Tokens issued before the cockpit existed have no 'support' key; requirePageAccess would treat that as
// 'write'. For this page the default is 'none', so such sessions have to sign in again.
router.use((req: Request, res: Response, next: NextFunction) => {
  if (isAdmin(req) || (req.user?.pagePermissions && 'support' in req.user.pagePermissions)) return next()
  res.status(403).json({ error: 'No access to section "support" – please sign in again', code: 'no_access' })
})

const userName = (req: Request) => req.user?.displayName ?? req.user?.username ?? ''

function settingsResponse(req: Request) {
  const teamId = req.teamId!
  const record = loadTeamSettings(teamId)
  const secrets = maskedSecrets(teamId)
  return {
    configured: isConfigured(record.stored, record.config, secrets.sdpToken.set && !secrets.sdpToken.unreadable),
    stored: record.stored,
    config: record.config,
    secrets,
    secretKeyConfigured: !!getSecretKey(),
    writeAllowedForMe: canWriteSdp(req),
    isAdmin: isAdmin(req),
    adminOnlyPaths: ADMIN_ONLY_PATHS,
    presets: { demo: DEMO_PRESET },
    updatedAt: record.updatedAt ?? null,
    updatedBy: record.updatedBy ?? null,
  }
}

/** Applies a partial config to the stored one; returns the complete result or an error response */
function applyDraft(req: Request, draft: unknown): { ok: true; next: SupportTeamSettings; current: SupportTeamSettings } | { ok: false; status: number; body: object } {
  const current = loadTeamSettings(req.teamId!).config
  const sanitized = sanitizeSettings(draft)
  delete sanitized.templates // managed via the template endpoints (Phase 2)
  const next = mergeSettings(deepMerge(current, sanitized))
  const adminPaths = changedAdminPaths(current, next)
  if (adminPaths.length > 0 && !isAdmin(req)) {
    return { ok: false, status: 403, body: { error: 'Only admins can change the connection settings', code: 'admin_only', paths: adminPaths } }
  }
  if (!validateBaseUrl(next.connection.baseUrl)) {
    return { ok: false, status: 422, body: { error: 'Invalid base URL', code: 'invalid_base_url' } }
  }
  return { ok: true, next, current }
}

// ─── Settings ─────────────────────────────────────────────────────────────────

router.get('/settings', (req, res) => {
  res.json(settingsResponse(req))
})

router.put('/settings', (req, res) => {
  const result = applyDraft(req, req.body?.config)
  if (!result.ok) return res.status(result.status).json(result.body)
  saveTeamSettings(req.teamId!, result.next, userName(req))
  res.json(settingsResponse(req))
})

/** Fills every field with the values of the fictional demo team (admin, because it changes the connection) */
router.post('/settings/apply-demo', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Only admins can change the connection settings', code: 'admin_only' })
  const current = loadTeamSettings(req.teamId!).config
  saveTeamSettings(req.teamId!, mergeSettings(deepMerge(current, DEMO_PRESET)), userName(req))
  res.json(settingsResponse(req))
})

router.put('/settings/secret', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Only admins can set secrets', code: 'admin_only' })
  const kind = req.body?.kind as SecretKind
  const value = typeof req.body?.value === 'string' ? req.body.value.trim() : ''
  if (!SECRET_KINDS.includes(kind)) return res.status(400).json({ error: 'Unknown secret kind', code: 'invalid_kind' })
  if (value.length > 4096) return res.status(400).json({ error: 'Value too long', code: 'too_long' })
  try {
    storeSecret(req.teamId!, kind, value, userName(req))
  } catch (err) {
    if (err instanceof SecretKeyError) {
      return res.status(400).json({ error: 'SUPPORT_SECRET_KEY is missing or invalid – see OPERATIONS.md', code: 'secret_key_missing' })
    }
    console.error('[support] storing secret failed:', (err as Error).name) // never log the value
    return res.status(500).json({ error: 'Secret could not be stored', code: 'error' })
  }
  res.status(204).send()
})

// Simple per-team throttle so "test connection" cannot be used to hammer the support system.
// Only calls that actually reach an external system count (not the demo, not config errors).
const lastTest = new Map<string, number>()
const TEST_THROTTLE_MS = 3000

/** Tests the stored settings, or (for admins) an unsaved draft from the settings form */
router.post('/settings/test', async (req, res) => {
  const teamId = req.teamId!
  const draft = applyDraft(req, req.body?.config ?? {})
  if (!draft.ok) return res.status(draft.status).json(draft.body)
  const cfg = draft.next
  const q = {
    groupNames: cfg.queue.groupNames,
    teamAccount: cfg.queue.teamAccount.email ? cfg.queue.teamAccount : undefined,
    closedStatuses: cfg.queue.closedStatuses,
  }
  try {
    const adapter = createAdapter(teamId, cfg, { sdpToken: readSecret(teamId, 'sdpToken') })
    if (adapter.kind !== 'mock') {
      const now = Date.now()
      if (now - (lastTest.get(teamId) ?? 0) < TEST_THROTTLE_MS) {
        return res.status(429).json({ error: 'Please wait a moment before testing again', code: 'throttled' })
      }
      lastTest.set(teamId, now)
    }
    res.json(await adapter.testConnection(q))
  } catch (err) {
    if (err instanceof AdapterError) return res.json({ ok: false, code: err.code, message: err.message })
    console.error('[support] connection test failed:', (err as Error).name)
    res.json({ ok: false, code: 'error', message: 'Unexpected error' })
  }
})

// ─── Cases and cockpit ────────────────────────────────────────────────────────
router.use('/cases', caseRoutes)
router.use('/', cockpitRoutes)

export default router
