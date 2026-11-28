// Express router /api/support/* (mounted behind teamGuard → req.teamId, requirePageAccess for 'support').
// supportAccessGuard (below) enforces read (GET) vs. write (everything else) on its own, independent
// of requirePageAccess; admin-only and sub-permission checks happen in the routes.
import { Router, type Request, type Response, type NextFunction } from 'express'
import { AdapterError } from './adapters/adapter'
import { createAdapter } from './adapters/registry'
import { getSecretKey, SecretKeyError } from './crypto'
import { loadTeamSettings, maskedSecrets, readSecret, saveTeamSettings, storeSecret } from './repo'
import {
  DEMO_PRESET, TEAM_EDITABLE_PATHS, changedAdminPaths, deepMerge, devEndpointsEnabled, isConfigured, mailLogOnly, mergeSettings, sanitizeSettings, secretsToReset, validateBaseUrl,
  type TargetedSecret,
} from './settings'
import { SECRET_KINDS, type SecretKind, type SupportTeamSettings } from './types'
import { getTransporter, sendMail } from '../email'
import { appLinkBase, textToHtml } from './mail'
import { memberForUser } from './repo'
import { lastRetentionRun } from './retention'
import { defaultTemplates, exampleVars, FREE_TEXT_VARS, resolveTemplate, TEMPLATE_VARIABLES } from './templates'
import caseRoutes from './caseRoutes'
import cockpitRoutes from './cockpitRoutes'

const router = Router()

const isAdmin = (req: Request) => req.user?.role === 'admin'

/** support-sdp-write is opt-in: a missing key means "not allowed" */
export const canWriteSdp = (req: Request) =>
  isAdmin(req) || (req.user?.pagePermissions?.['support-sdp-write'] ?? 'none') !== 'none'

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

// The router enforces the value of the 'support' permission itself (SEC-01) instead of relying on
// requirePageAccess, whose prefix match is case-sensitive while express routing is not
// (/API/SUPPORT/... reached this router unchecked). Admins pass; otherwise:
// - no 'support' key (tokens issued before the cockpit existed; requirePageAccess would treat that
//   as 'write', but for this page the default is 'none') → 403 no_access, sign in again
// - 'none' → 403 no_access
// - write methods need exactly 'write' ('read' and anything else → 403 read_only)
// The personal read state (readStateRoutes.ts) is mounted before this router and only needs read.
export function supportAccessGuard(req: Request, res: Response, next: NextFunction) {
  if (isAdmin(req)) return next()
  const perm = req.user?.pagePermissions?.support
  if (perm === undefined) {
    return res.status(403).json({ error: 'No access to section "support" – please sign in again', code: 'no_access' })
  }
  if (perm === 'none') {
    return res.status(403).json({ error: 'No access to section "support"', code: 'no_access' })
  }
  if (WRITE_METHODS.has(req.method.toUpperCase()) && perm !== 'write') {
    return res.status(403).json({ error: 'Read-only access to section "support"', code: 'read_only' })
  }
  next()
}

router.use(supportAccessGuard)

const userName = (req: Request) => req.user?.displayName ?? req.user?.username ?? ''

function settingsResponse(req: Request, secretsCleared: TargetedSecret[] = []) {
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
    /** Deny-by-default: every other settings path is admin-only (empty = only admins change settings) */
    teamEditablePaths: TEAM_EDITABLE_PATHS,
    presets: { demo: DEMO_PRESET },
    /**
     * smtp = real mails, json = dev fallback (only logged), demo = mock adapter, every mail is only logged
     * even with SMTP_HOST (SEC-23), none = mails switched off (production without SMTP_HOST)
     */
    mailTransport: mailLogOnly(record.config) ? 'demo' : getTransporter()?.mode ?? 'none',
    updatedAt: record.updatedAt ?? null,
    updatedBy: record.updatedBy ?? null,
    /** Secrets removed by this save because their address changed (SEC-08) – the UI asks to re-enter them */
    secretsCleared,
    /** Last daily retention run (SEC-15): when, and how many done cases it deleted; null = never ran */
    retentionRun: lastRetentionRun(teamId),
    /** Demo endpoints /dev/* reachable (mock + SUPPORT_DEV_ENDPOINTS=true + not production, SEC-11) */
    devEndpoints: devEndpointsEnabled(record.config),
  }
}

/**
 * Saves the settings and removes every stored secret whose address changed (SEC-08): a token is only
 * ever sent to the address it was entered for. Only reachable for admins (connection/azure are admin-only).
 */
function saveWithSecretReset(req: Request, current: SupportTeamSettings, next: SupportTeamSettings): TargetedSecret[] {
  const teamId = req.teamId!
  saveTeamSettings(teamId, next, userName(req))
  const cleared = secretsToReset(current, next).filter((kind) => maskedSecrets(teamId)[kind].set)
  for (const kind of cleared) storeSecret(teamId, kind, '', userName(req))
  if (cleared.length > 0) console.log(`[support] team ${teamId}: address changed, stored ${cleared.join(', ')} removed`)
  return cleared
}

/** Applies a partial config to the stored one; returns the complete result or an error response */
function applyDraft(req: Request, draft: unknown): { ok: true; next: SupportTeamSettings; current: SupportTeamSettings } | { ok: false; status: number; body: object } {
  const current = loadTeamSettings(req.teamId!).config
  const sanitized = sanitizeSettings(draft)
  delete sanitized.templates // managed via the template endpoints (Phase 2)
  const next = mergeSettings(deepMerge(current, sanitized))
  const adminPaths = changedAdminPaths(current, next)
  if (adminPaths.length > 0 && !isAdmin(req)) {
    return { ok: false, status: 403, body: { error: 'Only admins can change the support settings', code: 'admin_only', paths: adminPaths } }
  }
  if (!validateBaseUrl(next.connection.baseUrl) || !validateBaseUrl(next.azure.baseUrl)) {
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
  const cleared = saveWithSecretReset(req, result.current, result.next)
  res.json(settingsResponse(req, cleared))
})

/** Fills every field with the values of the fictional demo team (admin, because it changes the connection) */
router.post('/settings/apply-demo', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Only admins can change the connection settings', code: 'admin_only' })
  const current = loadTeamSettings(req.teamId!).config
  const cleared = saveWithSecretReset(req, current, mergeSettings(deepMerge(current, DEMO_PRESET)))
  res.json(settingsResponse(req, cleared))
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
  // A draft with another address never gets the stored token (SEC-08): save first, then enter it again
  const tokenBound = secretsToReset(draft.current, cfg).includes('sdpToken')
  const sdpToken = tokenBound ? undefined : readSecret(teamId, 'sdpToken')
  if (tokenBound && readSecret(teamId, 'sdpToken')) {
    return res.json({ ok: false, code: 'token_reentry', message: 'The address differs from the saved one – save it and enter the authtoken again' })
  }
  const q = {
    groupNames: cfg.queue.groupNames,
    teamAccount: cfg.queue.teamAccount.email ? cfg.queue.teamAccount : undefined,
    closedStatuses: cfg.queue.closedStatuses,
  }
  try {
    const adapter = createAdapter(teamId, cfg, { sdpToken })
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

// ─── Diagnosis and test mail ─────────────────────────────────────────────────

/** Field overview of a known ticket without contents – decides which inquiry source can work (admin) */
router.post('/settings/diagnose', async (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Only admins can run the diagnosis', code: 'admin_only' })
  const displayId = String(req.body?.displayId ?? '').trim().replace(/^#/, '')
  if (!/^\d{1,12}$/.test(displayId)) return res.status(400).json({ error: 'Ticket number required', code: 'invalid_id' })
  const cfg = loadTeamSettings(req.teamId!).config
  try {
    const adapter = createAdapter(req.teamId!, cfg, { sdpToken: readSecret(req.teamId!, 'sdpToken') })
    if (!adapter.diagnose) return res.status(409).json({ error: 'Not supported by this system', code: 'not_supported' })
    const diagnosis = await adapter.diagnose(displayId)
    res.json({
      ...diagnosis,
      capabilities: adapter.capabilities,
      sources: {
        conversationScan: { possible: adapter.capabilities.conversationRecipients && !!adapter.listUpdatedSince, active: cfg.inquiryDetection.conversationScan.enabled },
        marker: { possible: !!adapter.listByField, active: cfg.inquiryDetection.marker.enabled },
      },
    })
  } catch (err) {
    if (err instanceof AdapterError) return res.status(502).json({ error: err.message, code: err.code })
    res.status(502).json({ error: 'Diagnosis failed', code: 'error' })
  }
})

/** Test mail to the member linked to my account (same sender and style as the notifications) */
router.post('/settings/test-mail', async (req, res) => {
  const me = memberForUser(req.user!.id)
  if (!me?.email) return res.status(422).json({ error: 'Your account is not linked to a team member with an e-mail address', code: 'no_member_email' })
  const cfg = loadTeamSettings(req.teamId!).config
  const logOnly = mailLogOnly(cfg)
  if (!getTransporter({ logOnly })) return res.status(503).json({ error: 'Mail is not configured (SMTP_HOST)', code: 'mail_not_configured' })
  const de = cfg.language !== 'en'
  const text = de
    ? `Hallo ${me.name}\n\ndas ist eine Testmail des Support-Cockpits. Benachrichtigungen kommen mit diesem Absender.\n\n${appLinkBase()}/support`
    : `Hi ${me.name}\n\nthis is a test mail of the support cockpit. Notifications use this sender.\n\n${appLinkBase()}/support`
  try {
    const from = cfg.mail.fromAddress ? (cfg.mail.fromName ? `${cfg.mail.fromName} <${cfg.mail.fromAddress}>` : cfg.mail.fromAddress) : undefined
    const r = await sendMail({ from, to: [me.email], subject: de ? '[Team Board] Testmail Support-Dienst' : '[Team Board] Support duty test mail', text, html: textToHtml(text), logOnly })
    res.json({ ok: true, status: r.status, to: me.email })
  } catch (err) {
    console.error('[support] test mail failed:', (err as Error).name)
    res.status(502).json({ error: 'Test mail could not be sent', code: 'smtp_error' })
  }
})

// ─── Templates (team overrides; reset = delete; admin-only like all settings) ───────────

function templatesResponse(teamId: string) {
  const cfg = loadTeamSettings(teamId).config
  return {
    templates: defaultTemplates(cfg.language).map((def) => {
      const tpl = resolveTemplate(def.key, cfg.language, cfg.templates)!
      return {
        key: def.key, channel: def.channel, recipients: def.recipients, laneAfter: def.laneAfter, communicatesCommitment: !!def.communicatesCommitment,
        subject: tpl.subject ?? null, body: tpl.body, defaultSubject: def.subject ?? null, defaultBody: def.body, overridden: !!cfg.templates[def.key],
      }
    }),
    variables: TEMPLATE_VARIABLES,
    freeTextVariables: FREE_TEXT_VARS,
    example: exampleVars(cfg),
  }
}

router.get('/templates', (req, res) => {
  res.json(templatesResponse(req.teamId!))
})

router.put('/templates/:key', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Only admins can change templates', code: 'admin_only' })
  const rec = loadTeamSettings(req.teamId!)
  const def = resolveTemplate(req.params.key, rec.config.language)
  if (!def) return res.status(404).json({ error: 'Unknown template', code: 'not_found' })
  const body = typeof req.body?.body === 'string' ? req.body.body : ''
  if (!body.trim() || body.length > 4000) return res.status(400).json({ error: 'Template text required (max. 4000 characters)', code: 'invalid_body' })
  const subject = typeof req.body?.subject === 'string' && def.subject !== undefined ? req.body.subject.slice(0, 500) : undefined
  const templates = { ...rec.config.templates, [def.key]: { body, ...(subject !== undefined ? { subject } : {}) } }
  saveTeamSettings(req.teamId!, { ...rec.config, templates }, userName(req))
  res.json(templatesResponse(req.teamId!))
})

router.delete('/templates/:key', (req, res) => {
  if (!isAdmin(req)) return res.status(403).json({ error: 'Only admins can change templates', code: 'admin_only' })
  const rec = loadTeamSettings(req.teamId!)
  const { [req.params.key]: _removed, ...templates } = rec.config.templates
  saveTeamSettings(req.teamId!, { ...rec.config, templates }, userName(req))
  res.json(templatesResponse(req.teamId!))
})

// ─── Cases and cockpit ────────────────────────────────────────────────────────
router.use('/cases', caseRoutes)
router.use('/', cockpitRoutes)

export default router
