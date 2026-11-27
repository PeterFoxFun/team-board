// Support meeting (UX spec §15.6): weekdays and time – used for "meeting today" and
// "new/changed since the last meeting". Nobody closes a meeting; the schedule is enough.
import { useTranslation } from 'react-i18next'
import Field from '@/components/ui/Field'
import Chip from '@/components/ui/Chip'
import type { DraftUpdate } from './draft'
import type { SupportTeamSettings } from '@/types'

interface Props { draft: SupportTeamSettings; update: DraftUpdate }

/** Monday first, values as Date#getDay (same as the notification working days) */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0]

export default function MeetingSection({ draft, update }: Props) {
  const { t } = useTranslation()
  const k = 'support.settings.meeting'
  const m = draft.meeting

  const toggleDay = (d: number) => update((x) => {
    const days = x.meeting.weekdays
    x.meeting.weekdays = days.includes(d) ? days.filter((y) => y !== d) : [...days, d].sort()
  })

  return (
    <div className="space-y-5">
      <div>
        <div className="section-label mb-1.5">{t(`${k}.weekdays`)}</div>
        <div className="flex flex-wrap gap-1.5">
          {WEEKDAYS.map((d) => (
            <Chip key={d} size="sm" active={m.weekdays.includes(d)} aria-pressed={m.weekdays.includes(d)} onClick={() => toggleDay(d)}>
              {t(`support.settings.notifications.day.${d}`)}
            </Chip>
          ))}
        </div>
        {m.weekdays.length === 0 && <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-300">{t(`${k}.noDays`)}</p>}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label={t(`${k}.time`)} htmlFor="sm-time">
          <input id="sm-time" type="time" className="form-input" value={m.time} onChange={(e) => update((d) => { d.meeting.time = e.target.value || '10:00' })} />
        </Field>
        <Field label={t(`${k}.graceHours`)} htmlFor="sm-grace" hint={t(`${k}.graceHint`)}>
          <input id="sm-grace" type="number" min={0} max={12} className="form-input" value={m.graceHours}
            onChange={(e) => update((d) => { d.meeting.graceHours = Math.max(0, Math.min(12, Number(e.target.value) || 0)) })} />
        </Field>
      </div>
    </div>
  )
}
