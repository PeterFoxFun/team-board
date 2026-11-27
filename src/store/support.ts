// Zustand store of the support cockpit. Deliberately separate from the global loadAll():
// support data is only loaded when the cockpit (or its badge/dashboard card) needs it,
// so other pages do not get slower.
import { create } from 'zustand'
import { supportApi } from '@/api/client'
import type { DeepPartial, SupportSettingsResponse, SupportTeamSettings } from '@/types'

interface SupportState {
  /** Team the loaded data belongs to – data of another team is never shown */
  teamId: string | null
  settings: SupportSettingsResponse | null
  settingsLoading: boolean
  settingsError: string | null
  /** Cases with unseen events for the current user (sidebar badge) – filled from Phase 1 on */
  newForMe: number
  loadSettings: (teamId: string) => Promise<SupportSettingsResponse | null>
  saveSettings: (config: DeepPartial<SupportTeamSettings>) => Promise<SupportSettingsResponse>
  applyDemo: () => Promise<SupportSettingsResponse>
  /** Replaces the cached settings, e.g. after storing a secret */
  setSettings: (s: SupportSettingsResponse) => void
  reset: () => void
}

export const useSupportStore = create<SupportState>((set, get) => ({
  teamId: null,
  settings: null,
  settingsLoading: false,
  settingsError: null,
  newForMe: 0,

  async loadSettings(teamId) {
    if (get().teamId !== teamId) set({ teamId, settings: null, newForMe: 0 })
    set({ settingsLoading: true, settingsError: null })
    try {
      const settings = await supportApi.getSettings()
      if (get().teamId === teamId) set({ settings })
      return settings
    } catch (err) {
      if (get().teamId === teamId) set({ settingsError: (err as Error).message })
      return null
    } finally {
      if (get().teamId === teamId) set({ settingsLoading: false })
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

  reset() {
    set({ teamId: null, settings: null, settingsLoading: false, settingsError: null, newForMe: 0 })
  },
}))
