// Inquiry sources (UX spec §15.3): conversation scan, marker field, plus the admin diagnosis
// "Check ticket", which shows which fields a known inquiry ticket has (never its contents).
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Search, X } from 'lucide-react'
import Field from '@/components/ui/Field'
import Button from '@/components/ui/Button'
import Badge from '@/components/ui/Badge'
import SupportSwitch from '../SupportSwitch'
import ListInput from './ListInput'
import { ApiError, supportApi } from '@/api/client'
import type { DraftUpdate } from './draft'
import type { SupportDiagnosis, SupportTeamSettings } from '@/types'

interface Props { draft: SupportTeamSettings; update: DraftUpdate; isAdmin: boolean }

const YesNo = ({ ok, label }: { ok: boolean; label: string }) => (
  <li className="flex items-center gap-2 text-[13px] text-slate-700 dark:text-slate-300">
    {ok ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <X className="h-3.5 w-3.5 text-slate-400" />}
    {label}
  </li>
)

export default function InquirySection({ draft, update, isAdmin }: Props) {
  const { t } = useTranslation()
  const k = 'support.settings.inquiry'
  const scan = draft.inquiryDetection.conversationScan
  const marker = draft.inquiryDetection.marker
  const [ticket, setTicket] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SupportDiagnosis | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function diagnose() {
    setBusy(true)
    setError(null)
    try {
      setResult(await supportApi.diagnose(ticket.trim()))
    } catch (err) {
      setResult(null)
      setError(t(`${k}.diagnoseError.${err instanceof ApiError && err.code ? err.code : 'error'}`, { defaultValue: t(`${k}.diagnoseError.error`) }))
    } finally {
      setBusy(false)
    }
  }

  const active = [scan.enabled && t(`${k}.sourceScan`), marker.enabled && t(`${k}.sourceMarker`)].filter(Boolean)

  return (
    <div className="space-y-5">
      <p className="text-[13px] text-slate-600 dark:text-slate-300">
        {active.length > 0 ? t(`${k}.activeSources`, { list: active.join(', ') }) : t(`${k}.noSource`)}
      </p>

      <div className="space-y-3">
        <SupportSwitch checked={scan.enabled} onChange={(v) => update((d) => { d.inquiryDetection.conversationScan.enabled = v })}
          label={t(`${k}.scan`)} hint={t(`${k}.scanHint`)} />
        {scan.enabled && (
          <Field label={t(`${k}.devAddresses`)} hint={t(`${k}.devAddressesHint`)}>
            <ListInput value={scan.devAddresses} placeholder="entwicklung@firma.example" onChange={(v) => update((d) => { d.inquiryDetection.conversationScan.devAddresses = v })} />
          </Field>
        )}
      </div>

      <div className="space-y-3">
        <SupportSwitch checked={marker.enabled} onChange={(v) => update((d) => { d.inquiryDetection.marker.enabled = v })}
          label={t(`${k}.marker`)} hint={t(`${k}.markerHint`)} />
        {marker.enabled && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t(`${k}.markerField`)} htmlFor="si-marker-field" hint={t(`${k}.markerFieldHint`)}>
              <input id="si-marker-field" className="form-input font-mono text-xs" value={marker.field} placeholder="udf_pick_1301"
                onChange={(e) => update((d) => { d.inquiryDetection.marker.field = e.target.value.trim() })} />
            </Field>
            <Field label={t(`${k}.markerValue`)} htmlFor="si-marker-value">
              <input id="si-marker-value" className="form-input" value={marker.value} placeholder="Team Phoenix"
                onChange={(e) => update((d) => { d.inquiryDetection.marker.value = e.target.value })} />
            </Field>
          </div>
        )}
      </div>

      {isAdmin && (
        <div className="rounded-lg border border-slate-200 p-4 dark:border-slate-700">
          <div className="text-sm font-medium text-slate-800 dark:text-slate-200">{t(`${k}.diagnose`)}</div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{t(`${k}.diagnoseHint`)}</p>
          <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (ticket.trim()) void diagnose() }}>
            <input className="form-input h-8 w-40 text-[13px]" value={ticket} placeholder="12401" onChange={(e) => setTicket(e.target.value)} aria-label={t(`${k}.ticketNumber`)} />
            <Button type="submit" size="sm" variant="secondary" icon={<Search />} loading={busy} disabled={!ticket.trim()}>{t(`${k}.diagnoseRun`)}</Button>
          </form>
          {error && <p className="mt-2 text-xs text-red-600 dark:text-red-400">{error}</p>}
          {result && !result.found && <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{t(`${k}.notFound`)}</p>}
          {result?.found && (
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <div>
                <div className="section-label mb-1">{t(`${k}.conversations`)}</div>
                {result.conversations ? (
                  <ul className="space-y-0.5">
                    <YesNo ok={result.conversations.withRecipients} label={t(`${k}.withRecipients`, { value: t(result.conversations.withRecipients ? 'common.yes' : 'common.no') })} />
                    <YesNo ok={result.conversations.withCc} label={t(`${k}.withCc`)} />
                    <YesNo ok={result.conversations.withContentUrl} label={t(`${k}.withContentUrl`)} />
                    <li className="text-xs text-slate-500 dark:text-slate-400">{t(`${k}.conversationCount`, { count: result.conversations.count })}</li>
                  </ul>
                ) : <p className="text-xs text-slate-500 dark:text-slate-400">{t(`${k}.noConversations`)}</p>}
                <div className="section-label mb-1 mt-3">{t(`${k}.possibleSources`)}</div>
                <div className="flex flex-wrap gap-1.5">
                  <Badge size="sm" variant={result.sources.conversationScan.possible ? 'success' : 'default'} label={`${t(`${k}.sourceScan`)}: ${t(result.sources.conversationScan.possible ? 'common.yes' : 'common.no')}`} />
                  <Badge size="sm" variant={result.sources.marker.possible ? 'success' : 'default'} label={`${t(`${k}.sourceMarker`)}: ${t(result.sources.marker.possible ? 'common.yes' : 'common.no')}`} />
                </div>
              </div>
              <div>
                <div className="section-label mb-1">{t(`${k}.fields`)}</div>
                <ul className="space-y-0.5">
                  {result.fields.map((f) => <YesNo key={f.key} ok={f.present} label={f.key} />)}
                </ul>
                {result.udfKeys.length > 0 && <p className="mt-2 break-words font-mono text-xs text-slate-500 dark:text-slate-400">{t(`${k}.udfKeys`)}: {result.udfKeys.join(', ')}</p>}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
