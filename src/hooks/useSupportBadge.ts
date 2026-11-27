import { useEffect } from 'react'
import { useAuthStore } from '@/store/auth'
import { useSupportStore } from '@/store/support'

const POLL_MS = 60_000

/**
 * Keeps the "new for you" badge of the support cockpit current: on load, when the window
 * gets focus again and every 60 s while visible. Only for users with access to the cockpit.
 * Mounted once in the layout (the sidebar may render twice: desktop + mobile drawer).
 */
export function useSupportBadge() {
  const teamId = useAuthStore((s) => s.currentTeamId)
  const allowed = useAuthStore((s) => s.isAllowed('support'))
  const loadSummary = useSupportStore((s) => s.loadSummary)

  useEffect(() => {
    if (!teamId || !allowed) return
    const refresh = () => {
      if (document.visibilityState === 'visible') void loadSummary(teamId)
    }
    refresh()
    const timer = window.setInterval(refresh, POLL_MS)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [teamId, allowed, loadSummary])
}
