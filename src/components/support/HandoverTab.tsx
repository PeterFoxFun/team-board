// Tab "Übergabe" (UX spec §13): built automatically from the current state – nothing to fill in.
// Deliberately calm "paper": one surface, one line per case, sections only when not empty.
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { AlertTriangle, CheckCircle2, ClipboardCopy, Handshake, Mail, UserCheck } from 'lucide-react'
import Button from '@/components/ui/Button'
import EmptyState from '@/components/ui/EmptyState'
import Skeleton from '@/components/ui/Skeleton'
import { ApiError, supportApi } from '@/api/client'
import { useAuthStore } from '@/store/auth'
import { useSupportStore } from '@/store/support'
import { toast } from '@/store/toast'
import type { SupportHandover, SupportHandoverCommitment, SupportReportItem } from '@/types'
import { CaseNumber, CommitmentChip, LaneDot, TypeAndFlags } from './CaseBits'
import ReplyDialog from './ReplyDialog'
import { ageShort, weekdayDateTime } from './supportFormat'
import { copyText, handoverMarkdown, handoverTitle, reportNextStep } from './supportReport'

export default function HandoverTab({ canWrite }: { canWrite: boolean }) {
  const { t } = useTranslation()
  const teamName = useAuthStore((s) => s.teams.find((tm) => tm.id === s.currentTeamId)?.name ?? '')
  const loadOverview = useSupportStore((s) => s.loadOverview)
  const [data, setData] = useState<SupportHandover | null>(null)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [mailOpen, setMailOpen] = useState(false)

  const load = useCallback(async () => {
    setError(false)
    try {
      setData(await supportApi.handover())
    } catch {
      setError(true)
    }
  }, [])

  useEffect(() => { void load() }, [load])

  async function takeOver() {
    setBusy(true)
    try {
      await supportApi.ackHandover()
      toast.success(t('support.duty.tookOver'))
      await Promise.all([load(), loadOverview()])
    } catch (err) {
      toast.error(err instanceof ApiError && err.code === 'not_on_duty' ? t('support.handover.notOnDuty') : t('common.saveError'))
    } finally {
      setBusy(false)
    }
  }

  async function copy() {
    if (!data) return
    if (await copyText(handoverMarkdown(t, data, teamName))) toast.success(t('support.handover.copied'))
    else toast.error(t('support.header.copyFailed'))
  }

  if (error) {
    return (
      <div className="surface">
        <EmptyState icon={<AlertTriangle />} title={t('support.handover.loadError')}
          action={<Button variant="secondary" onClick={() => void load()}>{t('common.retry')}</Button>} />
      </div>
    )
  }
  if (!data) {
    return (
      <div className="surface mx-auto max-w-5xl space-y-3 p-5">
        <Skeleton className="h-6 w-2/3" /><Skeleton className="h-4 w-1/3" /><Skeleton className="h-24" /><Skeleton className="h-24" />
      </div>
    )
  }

  const duty = data.duty
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      {/* Head: who hands over to whom, acknowledgement or the one primary action */}
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900 dark:text-slate-100">
            <Handshake className="h-5 w-5 shrink-0 text-slate-400" />
            <span className="min-w-0">{handoverTitle(t, data)}</span>
          </h2>
          {duty.current && (duty.handoverAcked ? (
            <p className="mt-1 flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {t('support.handover.acked', { name: duty.handoverAckBy || duty.current.name, date: weekdayDateTime(duty.handoverAckAt) })}
            </p>
          ) : (
            <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
              {data.isOnDuty ? t('support.handover.pendingYou') : t('support.handover.pending', { name: duty.current.name })}
            </p>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" icon={<ClipboardCopy />} onClick={copy}>{t('support.handover.copy')}</Button>
          {canWrite && (
            <Button variant="secondary" size="sm" icon={<Mail />} onClick={() => setMailOpen(true)}>{t('support.handover.inform')}</Button>
          )}
          {canWrite && data.canAck && (
            <Button variant="primary" size="sm" icon={<UserCheck />} loading={busy} onClick={takeOver}>{t('support.duty.takeOver')}</Button>
          )}
        </div>
      </div>

      <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
        {t('support.handover.live', { date: weekdayDateTime(data.generatedAt) })}
      </p>

      {data.sections.length === 0 && data.commitments.length === 0 ? (
        <div className="surface">
          <EmptyState compact icon={<CheckCircle2 />} title={t('support.handover.emptyTitle')} description={t('support.handover.emptyHint')} />
        </div>
      ) : (
        <>
          {data.sections.map((s) => (
            <section key={s.key} aria-labelledby={`handover-${s.key}`}>
              <SectionHead id={`handover-${s.key}`} label={t(`support.report.handoverSection.${s.key}`)} count={s.items.length} />
              <ul className="surface divide-y divide-slate-100 overflow-hidden dark:divide-slate-800">
                {s.items.map((i) => <HandoverRow key={i.id} item={i} />)}
              </ul>
            </section>
          ))}
          {data.commitments.length > 0 && (
            <section aria-labelledby="handover-commitments">
              <SectionHead id="handover-commitments" label={t('support.report.handoverSection.commitments')} count={data.commitments.length} />
              <ul className="surface divide-y divide-slate-100 overflow-hidden dark:divide-slate-800">
                {data.commitments.map((c) => <CommitmentRow key={c.version} c={c} />)}
              </ul>
            </section>
          )}
        </>
      )}

      {mailOpen && (
        <ReplyDialog open={mailOpen} title={t('support.handover.mailTitle')} initialTemplate="duty_change" onClose={() => setMailOpen(false)} />
      )}
    </div>
  )
}

function SectionHead({ id, label, count }: { id: string; label: string; count: number }) {
  return (
    <h3 id={id} className="mb-1.5 flex items-center gap-2 px-1">
      <span className="section-label">{label}</span>
      <span className="text-xs tabular-nums text-slate-400 dark:text-slate-500">{count}</span>
    </h3>
  )
}

/** One line per case: number · subject · → next step · commitment · age. Click → detail. */
function HandoverRow({ item }: { item: SupportReportItem }) {
  const { t } = useTranslation()
  const step = reportNextStep(t, item)
  return (
    <li>
      <Link
        to={`/support/cases/${item.id}`}
        className="flex items-center gap-3 px-4 py-2 text-sm hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none dark:hover:bg-slate-800/50 dark:focus-visible:bg-slate-800/50"
      >
        <LaneDot lane={item.lane} />
        <CaseNumber displayId={item.displayId} className="w-14 shrink-0" />
        <span className="flex min-w-0 flex-1 items-center gap-2">
          {(item.isAcute || item.isPrivateHotfix) && <span className="shrink-0"><TypeAndFlags c={{ ...item, isViewerTopic: false, needsCustomerDocument: false }} compact /></span>}
          <span className="truncate text-slate-800 dark:text-slate-200">{item.subject}</span>
        </span>
        <span className="hidden w-64 shrink-0 truncate text-xs text-slate-500 dark:text-slate-400 md:block">{step ? `→ ${step}` : ''}</span>
        <span className="w-24 shrink-0 text-right">{item.commitment ? <CommitmentChip c={item} /> : <span className="text-xs text-slate-300 dark:text-slate-600">–</span>}</span>
        <span className="w-16 shrink-0 text-right text-xs tabular-nums text-slate-400 dark:text-slate-500">{ageShort(t, item.since)}</span>
      </Link>
    </li>
  )
}

function CommitmentRow({ c }: { c: SupportHandoverCommitment }) {
  const { t } = useTranslation()
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-sm">
      <span className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100">{c.version}</span>
      <CommitmentChip c={{ lane: 'us', commitment: { version: c.version, date: c.date, dateMoved: c.dateMoved } }} />
      <span className="flex min-w-0 flex-1 flex-wrap gap-x-2">
        {c.cases.map((x) => (
          <Link key={x.id} to={`/support/cases/${x.id}`} title={x.subject} className="rounded hover:underline focus-visible:underline focus-visible:outline-none">
            <CaseNumber displayId={x.displayId} />
          </Link>
        ))}
      </span>
      <span className={`text-xs ${c.communicated ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-500 dark:text-slate-400'}`}>
        {c.communicated ? t('support.report.communicated') : t('support.report.notCommunicated')}
      </span>
    </li>
  )
}
