import { Router } from 'express'
import { dbGet, dbAll, dbRun } from '../db'
import crypto from 'crypto'

const router = Router()
const uid = () => crypto.randomUUID()

type Row = Record<string, unknown>

function toAssignment(row: Row) {
  return {
    ...row,
    isAutoSuggested: row.isAutoSuggested === 1 || row.isAutoSuggested === true,
    isSynthetic:     row.isSynthetic     === 1 || row.isSynthetic     === true,
    isArchived:      row.isArchived      === 1 || row.isArchived      === true,
  }
}

/**
 * deputyMemberId (support duty deputy) from the request body: undefined = not sent, null = automatic
 * predecessor rule, otherwise the id of a member of THIS team. 'invalid' → 400 (SEC-12, cockpit part).
 */
function parseDeputy(value: unknown, teamId: string | undefined): string | null | undefined | 'invalid' {
  if (value === undefined) return undefined
  if (value === null || value === '') return null
  if (typeof value !== 'string') return 'invalid'
  return dbGet('SELECT id FROM members WHERE id = ? AND teamId = ?', [value, teamId]) ? value : 'invalid'
}
const DEPUTY_ERROR = { error: 'deputyMemberId must be a member of this team.', code: 'invalid_deputy' }

// GET /api/assignments/suggest/:type  — must be BEFORE /:id to avoid param conflict
// Archived entries are INTENTIONALLY included – they count for the fairness algorithm.
router.get('/suggest/:type', (req, res) => {
  const { type } = req.params
  const { teamId } = req
  const typeRow = dbGet<{ excludedMemberIds: string }>(
    'SELECT excludedMemberIds FROM responsibility_types WHERE name = ? AND teamId = ?', [type, teamId],
  )
  let excluded: string[] = []
  try { excluded = JSON.parse(typeRow?.excludedMemberIds ?? '[]') } catch { /* nobody excluded */ }
  const members = dbAll<{ id: string }>(
    'SELECT id FROM members WHERE isActive = 1 AND teamId = ?', [teamId],
  ).filter((m) => !excluded.includes(m.id))
  if (members.length === 0) return res.json({ memberId: null })

  const counts: Record<string, number> = {}
  const lastDates: Record<string, string> = {}
  members.forEach((m) => { counts[m.id] = 0; lastDates[m.id] = '1900-01-01' })

  // Count all non-synthetic entries for this team (including archived ones!)
  const past = dbAll<{ memberId: string; endDate: string }>(
    'SELECT memberId, endDate FROM assignments WHERE type = ? AND isSynthetic = 0 AND teamId = ?',
    [type, teamId],
  )
  for (const a of past) {
    if (counts[a.memberId] !== undefined) {
      counts[a.memberId]++
      if (a.endDate > lastDates[a.memberId]) lastDates[a.memberId] = a.endDate
    }
  }

  const minCount = Math.min(...members.map((m) => counts[m.id]))
  const candidates = members.filter((m) => counts[m.id] === minCount)
  candidates.sort((a, b) => lastDates[a.id].localeCompare(lastDates[b.id]))
  res.json({ memberId: candidates[0]?.id ?? null })
})

// GET /api/assignments/archive-preview?before=YYYY-MM-DD
router.get('/archive-preview', (req, res) => {
  const { teamId } = req
  const before = (req.query.before as string) || new Date().toISOString().split('T')[0]
  const rows = dbAll<Row>(
    `SELECT a.*, m.name as memberName
     FROM assignments a
     LEFT JOIN members m ON m.id = a.memberId
     WHERE a.endDate < ? AND a.isSynthetic = 0 AND a.isArchived = 0 AND a.teamId = ?
     ORDER BY a.endDate DESC`,
    [before, teamId],
  )
  res.json({ count: rows.length, items: rows.map(toAssignment) })
})

// POST /api/assignments/archive-old
router.post('/archive-old', (req, res) => {
  const { teamId } = req
  const before = (req.body.before as string) || new Date().toISOString().split('T')[0]
  const result = dbRun(
    'UPDATE assignments SET isArchived = 1 WHERE endDate < ? AND isSynthetic = 0 AND isArchived = 0 AND teamId = ?',
    [before, teamId],
  )
  res.json({ archived: result.changes })
})

// GET /api/assignments
router.get('/', (req, res) => {
  const { teamId } = req
  res.json(
    dbAll<Row>('SELECT * FROM assignments WHERE teamId = ? ORDER BY startDate DESC', [teamId])
      .map(toAssignment),
  )
})

// POST /api/assignments
router.post('/', (req, res) => {
  const { teamId } = req
  const { type, memberId, sprintId, startDate, endDate, notes = '', isAutoSuggested = false, deputyMemberId = null } = req.body
  if (!type || !memberId || !startDate || !endDate) {
    return res.status(400).json({ error: 'type, memberId, startDate and endDate are required.' })
  }
  const deputy = parseDeputy(deputyMemberId, teamId)
  if (deputy === 'invalid') return res.status(400).json(DEPUTY_ERROR)
  const id = uid()
  dbRun(
    'INSERT INTO assignments (id, type, memberId, sprintId, startDate, endDate, notes, isAutoSuggested, isSynthetic, isArchived, teamId, deputyMemberId) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)',
    [id, type, memberId, sprintId ?? null, startDate, endDate, notes, isAutoSuggested ? 1 : 0, teamId, deputy ?? null],
  )
  res.status(201).json(toAssignment(dbGet<Row>('SELECT * FROM assignments WHERE id = ?', [id])!))
})

// PATCH /api/assignments/:id
router.patch('/:id', (req, res) => {
  const { id } = req.params
  if (!dbGet('SELECT id FROM assignments WHERE id = ? AND teamId = ?', [id, req.teamId])) {
    return res.status(404).json({ error: 'Assignment not found.' })
  }
  if (parseDeputy(req.body.deputyMemberId, req.teamId) === 'invalid') return res.status(400).json(DEPUTY_ERROR)
  const updates: string[] = []
  const values: unknown[] = []
  // deputyMemberId: deputy of a support duty assignment (null = automatic predecessor rule)
  for (const f of ['type', 'memberId', 'sprintId', 'startDate', 'endDate', 'notes', 'deputyMemberId']) {
    if (req.body[f] !== undefined) { updates.push(`${f} = ?`); values.push(f === 'deputyMemberId' ? req.body[f] || null : req.body[f] ?? null) }
  }
  if (req.body.isAutoSuggested !== undefined) {
    updates.push('isAutoSuggested = ?'); values.push(req.body.isAutoSuggested ? 1 : 0)
  }
  if (req.body.isArchived !== undefined) {
    updates.push('isArchived = ?'); values.push(req.body.isArchived ? 1 : 0)
  }
  if (updates.length > 0) {
    values.push(id)
    dbRun(`UPDATE assignments SET ${updates.join(', ')} WHERE id = ?`, values)
  }
  res.json(toAssignment(dbGet<Row>('SELECT * FROM assignments WHERE id = ?', [id])!))
})

// DELETE /api/assignments/:id
router.delete('/:id', (req, res) => {
  const r = dbRun('DELETE FROM assignments WHERE id = ? AND teamId = ?', [req.params.id, req.teamId])
  if (r.changes === 0) return res.status(404).json({ error: 'Assignment not found.' })
  res.status(204).send()
})

export default router
