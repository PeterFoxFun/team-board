// /api/support/cases/* – list, detail, state changes, read state, notes, links, conversations, Azure.
// Mounted inside the support router (teamGuard + requirePageAccess: GET = read, others = write).
import { Router, type Request, type Response } from 'express'
import { findMentionedMembers, sendMentionNotifications } from '../email'
import { AdapterError, type ExternalConversation } from './adapters/adapter'
import { createAdapter } from './adapters/registry'
import { azureLinkTarget, azureProviderFor } from './azure/azureSupport'
import { buildPrefillUrl } from './azure/prefill'
import { detectTicketId } from './ids'
import { mailLogOnly } from './settings'
import { decorateCases, loadDecorated, systemOf } from './overview'
import { evaluateChecklist } from './playbooks'
import {
  deleteLink, deleteNote, findCaseByDisplayId, getCase, getLastRead, getNote, insertCase, insertEvents, insertNote,
  listCaseEvents, listLinks, listNotes, listTeamMembers, loadTeamSettings, markRead, readSecret, recordSignal, updateCase,
  updateNote, upsertLink,
} from './repo'
import { applyCommitmentInput, applyPrivateHotfixReady, caseFromInquiry, caseFromQueueItem, isTeamOwned, laneChange, type NewEvent } from './rules'
import { canWriteSdp } from './routes'
import { COMMANDS, commandApplies, getCommand, unmetPreconditions } from './commands'
import { executeCommand, parseMode, parseOverrides, previewCommand } from './commandService'
import { loadMailContext, mailOptions, parseMailRequest, previewMail, sendCaseMail, type MailUser } from './mailService'
import { kickNotifications } from './notifications'
import { getDutyInfo } from './dutyService'
import { knownErrorTitle, memberAbsence, memberSkillLevels, teamSkills } from './repo'
import { localDateISO } from './time'
import { attachWorkItem, detectForCase, refreshCase } from './sync'
import { CASE_TYPES, LANE_ORDER, type CaseType, type ChecklistState, type Lane, type SupportCase } from './types'

const router = Router()

const now = () => new Date().toISOString()
const userId = (req: Request) => req.user!.id
const userName = (req: Request) => req.user?.displayName ?? req.user?.username ?? ''
const actor = (req: Request): Pick<NewEvent, 'actorType' | 'actorName' | 'userId'> => ({ actorType: 'user', actorName: userName(req), userId: userId(req) })

function settings(req: Request) {
  return loadTeamSettings(req.teamId!).config
}

/** Loads the case of the current team or answers 404 */
function caseOr404(req: Request, res: Response): SupportCase | undefined {
  const c = getCase(req.teamId!, req.params.id)
  if (!c) res.status(404).json({ error: 'Case not found', code: 'not_found' })
  return c
}

function adapterError(res: Response, err: unknown) {
  if (err instanceof AdapterError) return res.status(502).json({ error: err.message, code: err.code })
  console.error('[support] adapter call failed:', (err as Error).name)
  return res.status(502).json({ error: 'Support system call failed', code: 'error' })
}

// ─── Add a case manually (before the /:id routes) ────────────────────────────

async function lookup(req: Request) {
  const cfg = settings(req)
  const input = typeof req.body?.input === 'string' ? req.body.input.slice(0, 20_000) : ''
  // A bare number is accepted from the whole input; patterns only search the first MAX_DETECT_INPUT (2 000)
  // characters (ReDoS bound, SEC-07) – an ID further down in a long pasted mail is not detected.
  const displayId = detectTicketId(input, cfg.mail.idPatterns)
  if (!displayId) return { cfg, displayId: null }
  const existing = findCaseByDisplayId(req.teamId!, systemOf(cfg), displayId)
  const adapter = createAdapter(req.teamId!, cfg, { sdpToken: readSecret(req.teamId!, 'sdpToken') })
  const request = await adapter.findByDisplayId(displayId)
  return { cfg, displayId, existing, request, adapter }
}

router.post('/lookup', async (req, res) => {
  try {
    const r = await lookup(req)
    if (!r.displayId) return res.status(422).json({ error: 'No ticket number found', code: 'no_id' })
    res.json({
      displayId: r.displayId,
      existingCaseId: r.existing?.id ?? null,
      request: r.request ? { displayId: r.request.displayId, subject: r.request.subject, status: r.request.status, technician: r.request.technician?.name, groupName: r.request.groupName } : null,
      suggestedType: r.request && isTeamOwned(r.request, r.cfg) ? 'bug' : 'inquiry',
    })
  } catch (err) {
    adapterError(res, err)
  }
})

router.post('/', async (req, res) => {
  try {
    const r = await lookup(req)
    if (!r.displayId) return res.status(422).json({ error: 'No ticket number found', code: 'no_id' })
    if (r.existing) return res.status(409).json({ error: 'Case already exists', code: 'exists', existingCaseId: r.existing.id })
    if (!r.request || !r.adapter) return res.status(404).json({ error: 'Ticket not found in the support system', code: 'not_found' })
    const t = now()
    const ctx = { cfg: r.cfg, now: t }
    const type = CASE_TYPES.includes(req.body?.type) ? (req.body.type as CaseType) : isTeamOwned(r.request, r.cfg) ? 'bug' : 'inquiry'
    const res1 = type === 'inquiry'
      ? caseFromInquiry(r.request, ctx, { system: r.adapter.system, source: 'manual' })
      : caseFromQueueItem(r.request, ctx, { system: r.adapter.system })
    const created = insertCase(req.teamId!, { ...res1.create!, type, source: 'manual' }, t)
    // Created by me → not "new for me"; existing conversations are history
    insertEvents(req.teamId!, created.id, res1.events.map((e) => (e.kind === 'case_created' ? { ...e, ...actor(req), data: { ...e.data, source: 'manual' } } : e)), t)
    markRead(userId(req), created.id, t)
    try {
      const convs = await r.adapter.getConversations(created.externalId, { metadataOnly: true })
      for (const conv of convs) recordSignal(req.teamId!, 'conversation', conv.id, created.id, t)
      updateCase(req.teamId!, created.id, { conversationCount: convs.length }, t)
    } catch { /* conversations are optional here */ }
    res.status(201).json({ case: decorateCases(req.teamId!, r.cfg, userId(req), [getCase(req.teamId!, created.id)!])[0] })
  } catch (err) {
    adapterError(res, err)
  }
})

// ─── List & detail ────────────────────────────────────────────────────────────

router.get('/', (req, res) => {
  const cfg = settings(req)
  const raw = String(req.query.doneDays ?? '14')
  const doneDays = raw === 'all' ? null : Math.max(0, Math.min(3650, Number(raw) || 14))
  res.json(loadDecorated(req.teamId!, cfg, userId(req), doneDays))
})

router.get('/:id', (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  const cfg = settings(req)
  const links = listLinks(c.id)
  const events = listCaseEvents(req.teamId!, c.id)
  const [item] = decorateCases(req.teamId!, cfg, userId(req), [c])
  let sdpUrl: string | undefined
  try { sdpUrl = createAdapter(req.teamId!, cfg, { sdpToken: readSecret(req.teamId!, 'sdpToken') }).requestUrl(c.externalId) } catch { sdpUrl = undefined }
  res.json({
    case: item,
    links,
    notes: listNotes(req.teamId!, c.id),
    checklist: evaluateChecklist(c, { cfg, events, links }),
    /** Before this visit – the UI marks newer entries; the client then calls POST /read */
    lastReadAt: getLastRead(userId(req), c.id) ?? null,
    sdpUrl,
    azure: { connected: !!azureProviderFor(req.teamId!, cfg), prefillAvailable: !!azureLinkTarget(cfg) },
  })
})

router.get('/:id/events', (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  res.json(listCaseEvents(req.teamId!, c.id))
})

// ─── Change the state of a case ───────────────────────────────────────────────

const FLAG_KEYS = ['isAcute', 'isPrivateHotfix', 'isViewerTopic', 'needsCustomerDocument'] as const

router.patch('/:id', (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  const body = (req.body ?? {}) as Record<string, unknown>
  const t = now()
  const patch: Partial<SupportCase> = {}
  const events: NewEvent[] = []

  if (body.lane !== undefined) {
    if (!LANE_ORDER.includes(body.lane as Lane)) return res.status(400).json({ error: 'Invalid lane', code: 'invalid_lane' })
    if (body.lane !== c.lane) {
      const change = laneChange(c, body.lane as Lane, 'manual', t)
      Object.assign(patch, change.patch)
      events.push({ ...change.events[0], ...actor(req) })
      if (body.lane !== 'done') patch.closedAt = undefined
    }
  }
  if (body.type !== undefined) {
    if (!CASE_TYPES.includes(body.type as CaseType)) return res.status(400).json({ error: 'Invalid type', code: 'invalid_type' })
    patch.type = body.type as CaseType
  }
  if (body.nextStep !== undefined) {
    if (typeof body.nextStep !== 'string' || body.nextStep.length > 500) return res.status(400).json({ error: 'Invalid next step', code: 'invalid_next_step' })
    patch.nextStep = body.nextStep.trim()
  }
  for (const key of FLAG_KEYS) {
    if (typeof body[key] !== 'boolean' || body[key] === c[key]) continue
    patch[key] = body[key] as boolean
    if (key === 'isAcute' && body[key] === true) events.push({ kind: 'acute_set', ...actor(req), data: { by: userName(req) } })
  }
  if (body.supportMemberIds !== undefined) {
    const ids = Array.isArray(body.supportMemberIds) ? body.supportMemberIds.filter((x): x is string => typeof x === 'string') : []
    const team = new Set(listTeamMembers(req.teamId!).map((m) => m.id))
    patch.supportMemberIds = [...new Set(ids.filter((id) => team.has(id)))]
  }
  if (body.returnTarget === 'first_level' || body.returnTarget === 'release_notes') patch.returnTarget = body.returnTarget

  // Commitment: { version, date?, communicated? } or null (clear). Changing a communicated one = "date moved".
  if (body.commitment !== undefined) {
    const cm = body.commitment as { version?: unknown; date?: unknown; communicated?: unknown } | null
    const dateOk = (d: unknown) => d === undefined || d === null || d === '' || (typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d))
    if (cm !== null && (typeof cm?.version !== 'string' || !cm.version.trim() || cm.version.length > 60 || !dateOk(cm.date))) {
      return res.status(400).json({ error: 'Invalid commitment', code: 'invalid_commitment' })
    }
    const r = applyCommitmentInput(c, cm === null ? null : {
      version: cm.version as string, date: (cm.date as string) || undefined, communicated: typeof cm.communicated === 'boolean' ? cm.communicated : undefined,
    }, { actorName: userName(req), userId: userId(req) }, t)
    Object.assign(patch, r.patch ?? {})
    events.push(...r.events)
  }

  // A single checklist step: { step, done?, checks? }
  if (body.checklist !== undefined) {
    const s = body.checklist as { step?: unknown; done?: unknown; checks?: unknown }
    if (typeof s?.step !== 'string' || !/^[a-z_]{2,40}$/.test(s.step)) return res.status(400).json({ error: 'Invalid checklist step', code: 'invalid_step' })
    const checklist: ChecklistState = { ...c.checklist }
    const prev = checklist[s.step] ?? { done: false }
    const next = { ...prev, at: t, by: userName(req) }
    if (typeof s.done === 'boolean') next.done = s.done
    if (s.checks && typeof s.checks === 'object') {
      next.checks = { ...(prev.checks ?? {}) }
      for (const [k, v] of Object.entries(s.checks as Record<string, unknown>)) if (typeof v === 'boolean' && /^[a-z_]{2,40}$/.test(k)) next.checks[k] = v
    }
    checklist[s.step] = next
    patch.checklist = checklist
    if (typeof s.done === 'boolean') events.push({ kind: 'checklist_step', ...actor(req), data: { step: s.step, done: s.done, auto: false } })
  }

  // A case leaves "new" as soon as someone triages it (type, next step or "take")
  if (c.lane === 'new' && patch.lane === undefined && (patch.type !== undefined || patch.nextStep || body.triage === true)) {
    const change = laneChange(c, 'us', 'triage', t)
    Object.assign(patch, change.patch)
    events.push({ ...change.events[0], ...actor(req) })
  }

  const updated = updateCase(req.teamId!, c.id, patch, t)!
  if (events.length > 0) insertEvents(req.teamId!, c.id, events, t)
  // Own changes count as read
  markRead(userId(req), c.id, t)
  if (events.some((e) => e.kind === 'acute_set')) kickNotifications(req.teamId!)
  res.json(decorateCases(req.teamId!, settings(req), userId(req), [updated])[0])
})

// Read state (POST /read, /read-all) lives in readStateRoutes.ts – it needs read access only.

// ─── Conversations (live, never stored) ──────────────────────────────────────

// Small in-memory cache (max. 5 minutes) so switching tabs does not hit the support system again
const convCache = new Map<string, { at: number; data: ExternalConversation[] }>()
const CONV_TTL = 5 * 60_000

router.get('/:id/conversations', async (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  const key = `${req.teamId}:${c.id}`
  const cached = convCache.get(key)
  if (cached && Date.now() - cached.at < CONV_TTL && req.query.fresh !== '1') return res.json(cached.data)
  try {
    const cfg = settings(req)
    const adapter = createAdapter(req.teamId!, cfg, { sdpToken: readSecret(req.teamId!, 'sdpToken') })
    const data = (await adapter.getConversations(c.externalId, { metadataOnly: false }))
      .sort((a, b) => b.sentAt.localeCompare(a.sentAt))
    convCache.set(key, { at: Date.now(), data })
    for (const [k, v] of convCache) if (Date.now() - v.at > CONV_TTL) convCache.delete(k)
    res.json(data)
  } catch (err) {
    adapterError(res, err)
  }
})

router.post('/:id/refresh', async (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  try {
    const updated = await refreshCase(req.teamId!, c, settings(req))
    convCache.delete(`${req.teamId}:${c.id}`)
    res.json(decorateCases(req.teamId!, settings(req), userId(req), [updated])[0])
  } catch (err) {
    adapterError(res, err)
  }
})

// ─── Team notes (board only) ──────────────────────────────────────────────────

router.post('/:id/notes', (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  const content = typeof req.body?.content === 'string' ? req.body.content.trim() : ''
  if (!content || content.length > 10_000) return res.status(400).json({ error: 'Note content required', code: 'invalid_note' })
  const t = now()
  const note = insertNote(req.teamId!, c.id, content, userName(req), userId(req), t)
  insertEvents(req.teamId!, c.id, [{ kind: 'note_added', ...actor(req), data: { noteId: note.id } }], t)
  markRead(userId(req), c.id, t)
  // @mentions: only members of this team are notified (the note may contain case details)
  const teamEmails = new Set(listTeamMembers(req.teamId!).map((m) => m.email.toLowerCase()))
  const mentioned = findMentionedMembers(content).filter((m) => teamEmails.has(m.email.toLowerCase()))
  // Demo mode never sends mail (SEC-23); the board's mention mailer has no log-only mode, so skip it
  if (mailLogOnly(settings(req))) {
    if (mentioned.length > 0 && process.env.SUPPORT_MAIL_LOG !== 'false') console.log(`[email] (demo, not sent) mention recipients=${mentioned.length}`)
  } else void sendMentionNotifications({ mentionedMembers: mentioned, authorName: userName(req), content, contextTitle: `#${c.displayId} · ${c.subject}`, contextType: 'supportCase' })
  res.status(201).json(note)
})

function noteGuard(req: Request, res: Response) {
  const c = caseOr404(req, res)
  if (!c) return undefined
  const note = getNote(req.teamId!, c.id, req.params.noteId)
  if (!note) { res.status(404).json({ error: 'Note not found', code: 'not_found' }); return undefined }
  if (note.userId !== userId(req) && req.user?.role !== 'admin') { res.status(403).json({ error: 'Only the author can change a note', code: 'not_author' }); return undefined }
  return { c, note }
}

router.patch('/:id/notes/:noteId', (req, res) => {
  const g = noteGuard(req, res)
  if (!g) return
  const content = typeof req.body?.content === 'string' ? req.body.content.trim() : ''
  if (!content || content.length > 10_000) return res.status(400).json({ error: 'Note content required', code: 'invalid_note' })
  res.json(updateNote(req.teamId!, g.c.id, g.note.id, content, now()))
})

router.delete('/:id/notes/:noteId', (req, res) => {
  const g = noteGuard(req, res)
  if (!g) return
  deleteNote(req.teamId!, g.c.id, g.note.id)
  res.status(204).send()
})

// ─── Links: Azure work items and known errors ──────────────────────────────

router.post('/:id/links', async (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  const kind = req.body?.kind
  const ref = String(req.body?.ref ?? '').trim().replace(/^#/, '')
  if (kind === 'known_error') {
    // Created from the case via the existing known error form (prefilled); the form links it back here
    const title = knownErrorTitle(ref)
    if (!title) return res.status(404).json({ error: 'Known error not found', code: 'not_found' })
    const { link } = upsertLink(c.id, { kind, ref, title, autoDetected: false, url: `/known-errors/${ref}` }, now())
    return res.status(201).json({ links: listLinks(c.id), link })
  }
  if (kind !== 'azure_workitem' || !/^\d{1,9}$/.test(ref)) return res.status(400).json({ error: 'Work item number required', code: 'invalid_ref' })
  const cfg = settings(req)
  const provider = azureProviderFor(req.teamId!, cfg)
  if (!provider) {
    // Without an Azure connection the number is linked as is (state unknown)
    const target = azureLinkTarget(cfg)
    const { link } = upsertLink(c.id, { kind, ref, autoDetected: false, url: target ? `${cfg.azure.baseUrl.replace('{organization}', target.organization)}/${target.project}/_workitems/edit/${ref}` : undefined }, now())
    insertEvents(req.teamId!, c.id, [{ kind: 'azure_linked', ...actor(req), data: { id: ref, auto: false } }], now())
    return res.status(201).json({ links: listLinks(c.id), link })
  }
  try {
    const [item] = await provider.getWorkItems([ref])
    if (!item) return res.status(404).json({ error: 'Work item not found', code: 'not_found' })
    attachWorkItem(req.teamId!, c, item, { auto: false, ctx: { cfg, now: now() }, actor: { kind: 'azure_linked', ...actor(req), data: {} } })
    res.status(201).json({ links: listLinks(c.id) })
  } catch {
    res.status(502).json({ error: 'Azure DevOps not reachable', code: 'azure_error' })
  }
})

router.delete('/:id/links/:linkId', (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  if (!deleteLink(c.id, req.params.linkId)) return res.status(404).json({ error: 'Link not found', code: 'not_found' })
  res.status(204).send()
})

router.post('/:id/azure/detect', async (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  try {
    const linked = await detectForCase(req.teamId!, c, settings(req))
    res.json({ linked, links: listLinks(c.id) })
  } catch (err) {
    if (err instanceof AdapterError) return res.status(409).json({ error: err.message, code: 'azure_not_connected' })
    res.status(502).json({ error: 'Azure DevOps not reachable', code: 'azure_error' })
  }
})

router.get('/:id/azure/prefill-url', (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  const cfg = settings(req)
  const target = azureLinkTarget(cfg)
  if (!target) return res.status(409).json({ error: 'Azure DevOps is not configured', code: 'azure_not_configured' })
  let sdpUrl = ''
  try { sdpUrl = createAdapter(req.teamId!, cfg, { sdpToken: readSecret(req.teamId!, 'sdpToken') }).requestUrl(c.externalId) } catch { /* link without SDP URL */ }
  res.json(buildPrefillUrl(cfg, target, { displayId: c.displayId, subject: c.subject, softwareVersion: c.softwareVersion, sdpUrl }))
})

// ─── Private hotfix ready (R10) ───────────────────────────────────────────────

router.post('/:id/hotfix-ready', (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  const t = now()
  const r = applyPrivateHotfixReady(c, { actorName: userName(req), userId: userId(req) }, t)
  if (r.events.length === 0) return res.status(409).json({ error: 'Not a private hotfix or already reported', code: 'not_applicable' })
  updateCase(req.teamId!, c.id, r.patch ?? {}, t)
  insertEvents(req.teamId!, c.id, r.events, t)
  markRead(userId(req), c.id, t)
  res.json(decorateCases(req.teamId!, settings(req), userId(req), [getCase(req.teamId!, c.id)!])[0])
})

// ─── Mails (reply dialog) ─────────────────────────────────────────────────────

const mailUser = (req: Request): MailUser => ({ userId: userId(req), name: userName(req) })

router.get('/:id/mail/options', async (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  const key = typeof req.query.templateKey === 'string' ? req.query.templateKey : undefined
  const ctx = await loadMailContext(req.teamId!, c, settings(req), mailUser(req))
  res.json(mailOptions(ctx, key))
})

router.post('/:id/mail/preview', async (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  const parsed = parseMailRequest(req.body ?? {})
  if ('error' in parsed) return res.status(400).json({ error: 'Invalid mail request', code: parsed.error })
  const ctx = await loadMailContext(req.teamId!, c, settings(req), mailUser(req))
  res.json(previewMail(ctx, parsed, mailUser(req)))
})

router.post('/:id/mail/send', async (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  const parsed = parseMailRequest(req.body ?? {})
  if ('error' in parsed) return res.status(400).json({ error: 'Invalid mail request', code: parsed.error })
  const cfg = settings(req)
  const r = await sendCaseMail(req.teamId!, c, cfg, mailUser(req), parsed)
  if (r.ok) return res.json({ outboxId: r.outboxId, status: r.status, case: decorateCases(req.teamId!, cfg, userId(req), [r.case])[0] })
  // 422: external recipients without confirmExternal, open placeholders without confirmPlaceholders, …
  if ('blocker' in r) return res.status(422).json({ error: 'Mail cannot be sent yet', code: r.blocker, preview: r.preview })
  res.status(r.error === 'mail_not_configured' ? 503 : 502).json({ error: 'Mail could not be sent', code: r.error, outboxId: r.outboxId })
})

// ─── Commands (guided or via API – the mode logic lives in commands.ts / commandService.ts) ───

const commandEnv = (req: Request) => ({ canWrite: canWriteSdp(req) })

router.get('/:id/commands', (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  const cfg = settings(req)
  res.json(COMMANDS.map((d) => ({ id: d.id, applies: commandApplies(d, c, cfg), unmet: unmetPreconditions(d, c, cfg) })))
})

router.post('/:id/commands/:commandId/preview', async (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  const def = getCommand(req.params.commandId)
  if (!def) return res.status(404).json({ error: 'Unknown command', code: 'unknown_command' })
  res.json(await previewCommand(req.teamId!, c, settings(req), mailUser(req), def, parseOverrides(req.body?.overrides), commandEnv(req), parseMode(req.body?.mode)))
})

router.post('/:id/commands/:commandId/execute', async (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  const def = getCommand(req.params.commandId)
  if (!def) return res.status(404).json({ error: 'Unknown command', code: 'unknown_command' })
  const mode = parseMode(req.body?.mode ?? 'manual')
  if (!mode) return res.status(400).json({ error: 'Unknown mode', code: 'invalid_mode' })
  // null is accepted (preview without timestamp), but never leads to a write: a fresh ticket without
  // last_updated_time aborts with mode_unavailable/no_timestamp, one with a timestamp is a conflict (SEC-29)
  const expected = req.body?.expectedExternalUpdatedAt
  if (mode === 'api' && expected !== null && typeof expected !== 'string') {
    return res.status(400).json({ error: 'expectedExternalUpdatedAt is required in API mode', code: 'expected_missing' })
  }
  const cfg = settings(req)
  const confirmedSteps = Array.isArray(req.body?.confirmedSteps) ? (req.body.confirmedSteps as unknown[]).filter((x): x is string => typeof x === 'string') : []
  const r = await executeCommand(req.teamId!, c, cfg, mailUser(req), def, {
    mode, expectedExternalUpdatedAt: typeof expected === 'string' ? expected : null,
    confirmedSteps, overrides: parseOverrides(req.body?.overrides), confirmPlaceholders: req.body?.confirmPlaceholders === true,
  }, commandEnv(req))
  const decorated = (x: SupportCase) => decorateCases(req.teamId!, cfg, userId(req), [x])[0]
  if (r.ok) {
    return res.json({ results: r.results, next: r.next ?? null, mode: r.mode, dryRun: r.dryRun, verified: r.verified, case: decorated(r.case) })
  }
  switch (r.code) {
    case 'step_failed':
      return res.status(502).json({ error: 'A step failed', code: r.code, results: r.results, mode: r.mode, dryRun: r.dryRun, verified: false, case: decorated(r.case) })
    case 'conflict':
      return res.status(409).json({ error: 'The ticket changed since the preview', code: r.code, conflict: r.conflict, case: decorated(r.case) })
    case 'rate_limited':
      res.setHeader('Retry-After', String(r.retryAfterSec))
      return res.status(429).json({ error: 'Too many automatic commands', code: r.code, retryAfterSec: r.retryAfterSec })
    case 'support_unreachable':
      return res.status(502).json({ error: 'Support system not reachable', code: r.code, detail: r.error })
    case 'mode_unavailable':
      return res.status(422).json({ error: 'Automatic mode is not available', code: r.code, reason: r.reason ?? null })
    default:
      return res.status(422).json({ error: 'Command cannot be executed yet', code: r.code, detail: r.detail })
  }
})

// ─── Find support (skills of the team) ───────────────────────────────────────

router.get('/:id/find-support', (req, res) => {
  const c = caseOr404(req, res)
  if (!c) return
  const cfg = settings(req)
  const skillIds = String(req.query.skillIds ?? '').split(',').map((s) => s.trim()).filter(Boolean).slice(0, 10)
  const today = localDateISO()
  const levels = memberSkillLevels(req.teamId!, skillIds)
  const open = loadDecorated(req.teamId!, cfg, userId(req)).filter((x) => x.lane !== 'done')
  const duty = getDutyInfo(req.teamId!, cfg)
  const candidates = listTeamMembers(req.teamId!).filter((m) => m.isActive).map((m) => {
    const abs = memberAbsence(req.teamId!, m.id, today)
    const mine = levels.filter((l) => l.memberId === m.id)
    return {
      memberId: m.id, name: m.name, avatarColor: m.avatarColor, hasEmail: !!m.email,
      levels: Object.fromEntries(mine.map((l) => [l.skillId, l.level])),
      maxLevel: mine.reduce((max, l) => Math.max(max, l.level), 0),
      daysOff: abs?.daysOff ?? 0, workingDays: abs?.workingDays ?? 0,
      openCases: open.filter((x) => x.supportMemberIds.includes(m.id)).length,
      onDuty: duty.current?.memberId === m.id,
      supporting: c.supportMemberIds.includes(m.id),
    }
  }).sort((a, b) => b.maxLevel - a.maxLevel || a.openCases - b.openCases || a.name.localeCompare(b.name))
  res.json({ skills: teamSkills(req.teamId!), candidates: skillIds.length > 0 ? candidates.filter((x) => x.maxLevel > 0) : candidates })
})

export default router
