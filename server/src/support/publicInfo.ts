// Small, read-only helpers that existing routes use (public dashboard, global search).
// Kept here so those routes only get a one-line extension and know nothing about support tables.
import { getDutyInfo } from './dutyService'
import { loadTeamSettings, searchCases, teamsWithSettings } from './repo'
import type { Lane } from './types'

/** Deputy name per team that uses the cockpit – the only support information on the public dashboard */
export function publicDeputies(): Map<string, { typeName: string; deputyName: string }> {
  const out = new Map<string, { typeName: string; deputyName: string }>()
  for (const teamId of teamsWithSettings()) {
    try {
      const { stored, config } = loadTeamSettings(teamId)
      if (!stored || !config.enabled) continue
      const duty = getDutyInfo(teamId, config)
      if (duty.deputy) out.set(teamId, { typeName: duty.typeName, deputyName: duty.deputy.name })
    } catch {
      // never break the public dashboard because of the cockpit
    }
  }
  return out
}

const LANE_LABEL: Record<'de' | 'en', Record<Lane, string>> = {
  de: { new: 'Neu', us: 'Bei uns', waiting_external: 'Wartet auf Support/Kunde', in_development: 'In Entwicklung', waiting_release: 'Wartet auf Release', ready_to_return: 'Rückgabe bereit', done: 'Erledigt' },
  en: { new: 'New', us: 'With us', waiting_external: 'Waiting for support/customer', in_development: 'In development', waiting_release: 'Waiting for release', ready_to_return: 'Ready to return', done: 'Done' },
}

/** Support cases of a team matching number or subject; `lane` is a readable label */
export function searchSupportCases(teamId: string, q: string): Array<{ id: string; displayId: string; subject: string; lane: string }> {
  const { stored, config } = loadTeamSettings(teamId)
  if (!stored) return []
  return searchCases(teamId, q.replace(/^#/, '')).map((c) => ({ id: c.id, displayId: c.displayId, subject: c.subject, lane: LANE_LABEL[config.language][c.lane] }))
}
