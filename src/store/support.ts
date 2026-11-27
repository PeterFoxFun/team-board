// Zustand store of the support cockpit. Deliberately separate from the global loadAll():
// support data is only loaded when the cockpit (or its badge/dashboard card) needs it,
// so other pages do not get slower.
import { create } from 'zustand'
import { supportApi } from '@/api/client'
import type {
  DeepPartial, SupportCaseListItem, SupportCasePatch, SupportOverview, SupportSettingsResponse, SupportSummaryResponse,
  SupportSyncResult, SupportTeamSettings,
} from '@/types'

export type DoneRange = '14' | '60' | 'all'

interface SupportState {
  /** Team the loaded data belongs to – data of another team is never shown */
  teamId: string | null
  settings: SupportSettingsResponse | null
  settingsLoading: boolean
  settingsError: string | null
  /** Summary for badge, header and dashboard card */
  summary: SupportSummaryResponse | null
  overview: SupportOverview | null
  overviewError: boolean
  cases: SupportCaseListItem[] | null
  casesDoneRange: DoneRange
  casesError: boolean
  syncing: boolean
  /** Cases with unseen events for the current user (sidebar badge) */
  newForMe: number

  loadSettings: (teamId: string) => Promise<SupportSettingsResponse | null>
  saveSettings: (config: DeepPartial<SupportTeamSettings>) => Promise<SupportSettingsResponse>
  applyDemo: () => Promise<SupportSettingsResponse>
  /** Replaces the cached settings, e.g. after storing a secret */
  setSettings: (s: SupportSettingsResponse) => void

  loadSummary: (teamId: string) => Promise<void>
  loadOverview: () => Promise<void>
  loadCases: (range?: DoneRange) => Promise<void>
  /** Reloads whatever the cockpit currently shows (overview, cases, summary) */
  reloadAll: () => Promise<void>
  patchCase: (id: string, data: SupportCasePatch) => Promise<SupportCaseListItem>
  markRead: (id: string) => Promise<void>
  markAllRead: () => Promise<void>
  /** "Refresh" button: sync with the support system, then reload */
  sync: () => Promise<SupportSyncResult>
  reset: () => void
}

const EMPTY = {
  teamId: null, settings: null, settingsLoading: false, settingsError: null,
  summary: null, overview: null, overviewError: false, cases: null, casesDoneRange: '14' as DoneRange, casesError: false,
  syncing: false, newForMe: 0,
}

const newForMeOf = (s: SupportSummaryResponse | null) => (s && s.configured ? s.counts.newForMe : 0)

export const useSupportStore = create<SupportState>((set, get) => {
  /** Ignores results that arrive after the team was switched */
  const sameTeam = (teamId: string | null) => get().teamId === teamId

  /** Replaces one case in the cached lists after a change */
  function replaceCase(item: SupportCaseListItem) {
    const { cases, overview } = get()
    if (cases) set({ cases: cases.map((c) => (c.id === item.id ? item : c)) })
    if (overview) {
      set({ overview: { ...overview, actionNeeded: { ...overview.actionNeeded, items: overview.actionNeeded.items.map((c) => (c.id === item.id ? item : c)) } } })
    }
  }

  return {
    ...EMPTY,

    async loadSettings(teamId) {
      if (get().teamId !== teamId) set({ ...EMPTY, teamId })
      set({ settingsLoading: true, settingsError: null })
      try {
        const settings = await supportApi.getSettings()
        if (sameTeam(teamId)) set({ settings })
        return settings
      } catch (err) {
        if (sameTeam(teamId)) set({ settingsError: (err as Error).message })
        return null
      } finally {
        if (sameTeam(teamId)) set({ settingsLoading: false })
      }
    },

    async saveSettings(config) {
      const settings = await supportApi.saveSettings(config)
      set({ settings })
      return settings
    },

    async applyDemo() {
      const settings = await supportApi.applyDemo()
      set({ settings })
      return settings
    },

    setSettings(settings) {
      set({ settings })
    },

    async loadSummary(teamId) {
      // The badge polls on every page – a team switch resets the cockpit data
      if (get().teamId !== teamId) set({ ...EMPTY, teamId })
      try {
        const summary = await supportApi.summary()
        if (sameTeam(teamId)) set({ summary, newForMe: newForMeOf(summary) })
      } catch {
        // Badge errors are silent; the cockpit shows its own error state
      }
    },

    async loadOverview() {
      const teamId = get().teamId
      try {
        const overview = await supportApi.overview()
        if (sameTeam(teamId)) set({ overview, overviewError: false, summary: overview.summary, newForMe: overview.summary.counts.newForMe })
      } catch {
        if (sameTeam(teamId)) set({ overviewError: true })
      }
    },

    async loadCases(range) {
      const teamId = get().teamId
      const r = range ?? get().casesDoneRange
      if (range) set({ casesDoneRange: range })
      try {
        const cases = await supportApi.cases(r === 'all' ? 'all' : Number(r))
        if (sameTeam(teamId) && get().casesDoneRange === r) set({ cases, casesError: false })
      } catch {
        if (sameTeam(teamId)) set({ casesError: true })
      }
    },

    async reloadAll() {
      const { teamId, overview, cases } = get()
      if (!teamId) return
      await Promise.all([
        overview || !cases ? get().loadOverview() : get().loadSummary(teamId),
        cases ? get().loadCases() : Promise.resolve(),
      ])
    },

    async patchCase(id, data) {
      const item = await supportApi.patchCase(id, data)
      replaceCase(item)
      return item
    },

    async markRead(id) {
      await supportApi.markRead(id)
      const { cases, teamId } = get()
      if (cases) set({ cases: cases.map((c) => (c.id === id ? { ...c, unreadCount: 0, newReply: false } : c)) })
      if (teamId) void get().loadSummary(teamId)
    },

    async markAllRead() {
      await supportApi.markAllRead()
      const { cases } = get()
      if (cases) set({ cases: cases.map((c) => ({ ...c, unreadCount: 0, newReply: false })) })
      await get().reloadAll()
    },

    async sync() {
      set({ syncing: true })
      try {
        const result = await supportApi.sync()
        await get().reloadAll()
        return result
      } finally {
        set({ syncing: false })
      }
    },

    reset() {
      set({ ...EMPTY })
    },
  }
})
