import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DeepPartial, SupportSettingsResponse, SupportTeamSettings } from '@/types'

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Deep merge like on the server: objects recursively, arrays/primitives replaced */
export function deepMerge<T>(base: T, override: unknown): T {
  if (!isObj(base) || !isObj(override)) return (override === undefined ? base : override) as T
  const out: Record<string, unknown> = { ...base }
  for (const [k, v] of Object.entries(override)) {
    if (v === undefined) continue
    out[k] = isObj(out[k]) && isObj(v) ? deepMerge(out[k], v) : v
  }
  return out as T
}

export type DraftUpdate = (mutate: (draft: SupportTeamSettings) => void) => void

/**
 * Local, editable copy of the team settings. `update` takes a mutator on a fresh clone,
 * which keeps the section components short: update((d) => { d.mail.signature = v }).
 */
export function useSettingsDraft(settings: SupportSettingsResponse | null) {
  const [draft, setDraft] = useState<SupportTeamSettings | null>(settings ? structuredClone(settings.config) : null)
  const synced = useRef(settings ? JSON.stringify(settings.config) : '')

  // Re-sync only when the stored config itself changed (load, save). Storing a secret also
  // reloads the settings, but must not throw away what the user typed in the meantime.
  useEffect(() => {
    if (!settings) return
    const json = JSON.stringify(settings.config)
    if (json === synced.current && draft) return
    synced.current = json
    setDraft(structuredClone(settings.config))
  }, [settings]) // eslint-disable-line react-hooks/exhaustive-deps

  const update: DraftUpdate = useCallback((mutate) => {
    setDraft((prev) => {
      if (!prev) return prev
      const next = structuredClone(prev)
      mutate(next)
      return next
    })
  }, [])

  const applyPartial = useCallback((partial: DeepPartial<SupportTeamSettings>) => {
    setDraft((prev) => (prev ? deepMerge(prev, partial) : prev))
  }, [])

  const dirty = useMemo(
    () => !!settings && !!draft && JSON.stringify(draft) !== JSON.stringify(settings.config),
    [draft, settings],
  )

  const reset = useCallback(() => {
    if (settings) setDraft(structuredClone(settings.config))
  }, [settings])

  return { draft, update, applyPartial, dirty, reset }
}
