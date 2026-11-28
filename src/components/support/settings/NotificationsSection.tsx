// Notifications "Look into the Team Board" (UX spec §15.7): bundling, acute, morning summary, working
// days, quiet hours, deputy rule, fallback addresses, test mail.
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, Send } from 'lucide-react'
import Field from '@/components/ui/Field'
import Select from '@/components/ui/Select'
import Button from '@/components/ui/Button'
import Chip from '@/components/ui/Chip'
import SupportSwitch from '../SupportSwitch'
import ListInput from './ListInput'
import { ApiError, supportApi } from '@/api/client'
import { toast } from '@/store/toast'
import type { DraftUpdate } from './draft'
import type { SupportSettingsResponse, SupportTeamSettings } from '@/types'

interface Props { draft: SupportTeamSettings; update: DraftUpdate; mailTransport: SupportSettingsResponse['mailTransport'] }

/** Monday first, values as Date#getDay */
const WEEKDAYS = [1, 2, 3, 4, 5, 6, 0]

export default function NotificationsSection({ draft, update, mailTransport }: Props) {
  const { t } = useTranslation()
  const k = 'support.settings.notifications'
  const n = draft.notifications
  const [testing, setTesting] = useState(false)

  async function testMail() {
    setTesting(true)
    try {
      const r = await supportApi.testMail()
      toast.success(t(r.status === 'logged' ? `${k}.testLogged` : `${k}.testSent`, { to: r.to }))
    } catch (err) {
      toast.error(t(`${k}.testError.${err instanceof ApiError && err.code ? err.code : 'smtp_error'}`, { defaultValue: t(`${k}.testError.smtp_error`) }))
    } finally {
      setTesting(false)
    }
  }

  const toggleDay = (d: number) => update((x) => {
    const days = x.notifications.workingDays
    x.notifications.workingDays = days.includes(d) ? days.filter((y) => y !== d) : [...days, d].sort()
  })

  return (
    <div className="space-y-5">
      {mailTransport !== 'smtp' && (
        <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />
          {t(mailTransport === 'demo' ? `${k}.demoTransport` : mailTransport === 'json' ? `${k}.devTransport` : `${k}.noTransport`)}
        </p>
      )}

      <SupportSwitch checked={n.enabled} onChange={(v) => update((d) => { d.notifications.enabled = v })} label={t(`${k}.enabled`)} hint={t(`${k}.enabledHint`)} />

      {n.enabled && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label={t(`${k}.bundleMinutes`)} htmlFor="sn-bundle" hint={t(`${k}.bundleHint`)}>
              <input id="sn-bundle" type="number" min={1} max={240} className="form-input" value={n.bundleMinutes}
                onChange={(e) => update((d) => { d.notifications.bundleMinutes = Math.max(1, Math.min(240, Number(e.target.value) || 15)) })} />
            </Field>
            <Field label={t(`${k}.quietFrom`)} htmlFor="sn-quiet-from">
              <input id="sn-quiet-from" type="time" className="form-input" value={n.quietHours.from} onChange={(e) => update((d) => { d.notifications.quietHours.from = e.target.value })} />
            </Field>
            <Field label={t(`${k}.quietTo`)} htmlFor="sn-quiet-to">
              <input id="sn-quiet-to" type="time" className="form-input" value={n.quietHours.to} onChange={(e) => update((d) => { d.notifications.quietHours.to = e.target.value })} />
            </Field>
          </div>

          <div>
            <div className="section-label mb-1.5">{t(`${k}.workingDays`)}</div>
            <div className="flex flex-wrap gap-1.5">
              {WEEKDAYS.map((d) => (
                <Chip key={d} size="sm" active={n.workingDays.includes(d)} aria-pressed={n.workingDays.includes(d)} onClick={() => toggleDay(d)}>{t(`${k}.day.${d}`)}</Chip>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <SupportSwitch checked={n.acuteImmediate} onChange={(v) => update((d) => { d.notifications.acuteImmediate = v })} label={t(`${k}.acuteImmediate`)} hint={t(`${k}.acuteImmediateHint`)} />
            <SupportSwitch checked={n.acuteOnlyOnWorkingDays} onChange={(v) => update((d) => { d.notifications.acuteOnlyOnWorkingDays = v })} label={t(`${k}.acuteWorkingDays`)} />
            <SupportSwitch checked={n.notifySupportMembers} onChange={(v) => update((d) => { d.notifications.notifySupportMembers = v })} label={t(`${k}.supportMembers`)} hint={t(`${k}.supportMembersHint`)} />
            <div className="flex flex-wrap items-end gap-4">
              <SupportSwitch checked={n.morningSummary.enabled} onChange={(v) => update((d) => { d.notifications.morningSummary.enabled = v })} label={t(`${k}.morning`)} hint={t(`${k}.morningHint`)} />
              {n.morningSummary.enabled && (
                <input type="time" className="form-input w-32" value={n.morningSummary.time} aria-label={t(`${k}.morningTime`)}
                  onChange={(e) => update((d) => { d.notifications.morningSummary.time = e.target.value })} />
              )}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t(`${k}.deputyRule`)} htmlFor="sn-deputy">
              <Select id="sn-deputy" value={n.deputyRule} onChange={(e) => update((d) => { d.notifications.deputyRule = e.target.value as SupportTeamSettings['notifications']['deputyRule'] })}>
                {(['acute_or_active', 'always', 'never'] as const).map((r) => <option key={r} value={r}>{t(`${k}.deputy.${r}`)}</option>)}
              </Select>
            </Field>
            <Field label={t(`${k}.fallback`)} hint={t(`${k}.fallbackHint`)}>
              <ListInput value={n.fallbackEmails} placeholder="support-lead@firma.example" onChange={(v) => update((d) => { d.notifications.fallbackEmails = v })} />
            </Field>
          </div>
        </>
      )}

      <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4 dark:border-slate-800">
        <Button size="sm" variant="secondary" icon={<Send />} loading={testing} disabled={mailTransport === 'none'} onClick={testMail}>{t(`${k}.testMail`)}</Button>
        <span className="text-xs text-slate-500 dark:text-slate-400">{t(`${k}.testMailHint`)}</span>
      </div>
    </div>
  )
}
