// POST /api/support/cases/:id/read and /cases/read-all – the personal "read" state.
// Mounted BEFORE the support router in index.ts, without requirePageAccess: marking a case as read
// changes nothing for others, so read-only members need it too (otherwise their badge never shrinks).
// Access: admin, or the 'support' permission present and not 'none'.
import { Router, type NextFunction, type Request, type Response } from 'express'
import { getCase, markAllRead, markRead } from './repo'

const router = Router()

router.use((req: Request, res: Response, next: NextFunction) => {
  const perm = req.user?.pagePermissions?.support
  if (req.user?.role === 'admin' || (perm !== undefined && perm !== 'none')) return next()
  res.status(403).json({ error: 'No access to section "support"', code: 'no_access' })
})

router.post('/read-all', (req, res) => {
  markAllRead(req.teamId!, req.user!.id, new Date().toISOString())
  res.status(204).send()
})

router.post('/:id/read', (req, res) => {
  const c = getCase(req.teamId!, req.params.id)
  if (!c) return res.status(404).json({ error: 'Case not found', code: 'not_found' })
  markRead(req.user!.id, c.id, new Date().toISOString())
  res.status(204).send()
})

export default router
