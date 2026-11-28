// Retention (SEC-15, spec 06 §4): after how many days done cases are deleted from the board.
// The server runs the deletion once per day (server/src/support/retention.ts); admin-only like all settings.
import { useTranslation } from 'react-i18next'
import Field from '@/components/ui/Field'
import { formatDateShort } from '@/utils/date'
import type { DraftUpdate } from './draft'
import type { SupportSettingsResponse, SupportTeamSettings } from '@/types'

interface Props { draft: SupportTeamSettings; update: DraftUpdate; lastRun: SupportSettingsResponse['retentionRun'] }

const MIN_DAYS = 30
const MAX_DAYS = 3650
const clampDays = (n: number) => Math.max(MIN_DAYS, Math.min(MAX_DAYS, Math.round(n) || MIN_DAYS))

export default function RetentionSection({ draft, update, lastRun }: Props) {
  const { t } = useTranslation()
  const k = 'support.settings.retention'

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t(`${k}.days`)} htmlFor="sr-days">
          {/* Clamped on blur (not on every keystroke, "365" would become 30 → 300); the server clamps as well */}
          <input id="sr-days" type="number" min={MIN_DAYS} max={MAX_DAYS} step={1} className="form-input" value={draft.retention.doneCaseDays}
            onChange={(e) => update((d) => { d.retention.doneCaseDays = Math.round(Number(e.target.value)) || 0 })}
            onBlur={() => update((d) => { d.retention.doneCaseDays = clampDays(d.retention.doneCaseDays) })} />
        </Field>
      </div>
      <p className="text-xs text-slate-500 dark:text-slate-400">{t(`${k}.daysHint`)}</p>
      <p className="text-sm text-slate-600 dark:text-slate-300">{t(`${k}.explain`)}</p>
      <p className="text-xs text-amber-700 dark:text-amber-300">{t(`${k}.backupNote`)}</p>
      <p className="text-xs text-slate-500 dark:text-slate-400">
        {lastRun ? t(`${k}.lastRun`, { count: lastRun.deleted, date: formatDateShort(lastRun.lastRunAt) }) : t(`${k}.neverRun`)}
      </p>
    </div>
  )
}
