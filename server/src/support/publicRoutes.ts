// /api/public/support/tick – external clock under IIS (Windows task scheduler), see OPERATIONS.md.
// iisnode stops idle processes; this call wakes the server and runs due syncs (and the daily retention).
// Protected by a shared secret (constant-time comparison); without SUPPORT_TICK_SECRET the route does not exist.
import crypto from 'crypto'
import { Router } from 'express'
import { notificationTickAll } from './notifications'
import { runRetentionAll } from './retention'
import { runDueTeams } from './sync'

const router = Router()

function secretMatches(given: string | undefined, expected: string): boolean {
  if (!given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

router.post('/tick', async (req, res) => {
  const expected = process.env.SUPPORT_TICK_SECRET
  if (!expected) return res.status(404).json({ error: 'Not found' })
  if (!secretMatches(req.headers['x-support-tick'] as string | undefined, expected)) return res.status(403).json({ error: 'Forbidden' })
  const teams = await runDueTeams('tick')
  runRetentionAll()
  await notificationTickAll()
  res.json({ teams })
})

export default router
