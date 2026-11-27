// Small building blocks shared by board, list, overview and detail – so every case shows
// number, type, flags, lane and commitment the same way (UX spec §2).
import { useTranslation } from 'react-i18next'
import { Mail } from 'lucide-react'
import Badge from '@/components/ui/Badge'
import type { SupportCase, SupportCaseListItem, SupportLane } from '@/types'
import { FLAGS, FLAG_META, LANE_META, TYPE_META } from './supportMeta'
import { absolute, commitmentChipState, dayMonth } from './supportFormat'

export function LaneDot({ lane, className = '' }: { lane: SupportLane; className?: string }) {
  return <span aria-hidden className={`inline-block h-2 w-2 shrink-0 rounded-full ${LANE_META[lane].dotCls} ${className}`} />
}

export function LaneBadge({ lane }: { lane: SupportLane }) {
  const { t } = useTranslation()
  return <Badge variant={LANE_META[lane].badge} label={t(LANE_META[lane].labelKey)} />
}

/** "#12388" – monospace ticket number */
export function CaseNumber({ displayId, className = '' }: { displayId: string; className?: string }) {
  return <span className={`font-mono text-xs text-slate-500 dark:text-slate-400 ${className}`}>#{displayId}</span>
}

/** "Neu für dich" dot (8 px) – keeps its space when read so rows stay aligned */
export function UnreadDot({ unread }: { unread: boolean }) {
  const { t } = useTranslation()
  return (
    <span
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${unread ? 'bg-indigo-500' : 'bg-transparent'}`}
      title={unread ? t('support.case.unread') : undefined}
      aria-label={unread ? t('support.case.unread') : undefined}
      role={unread ? 'img' : undefined}
    />
  )
}

/** Type badge followed by the flag badges (acute always directly after the type) */
export function TypeAndFlags({ c, compact = false }: { c: Pick<SupportCase, 'type' | 'isAcute' | 'isPrivateHotfix' | 'isViewerTopic' | 'needsCustomerDocument'>; compact?: boolean }) {
  const { t } = useTranslation()
  const tm = TYPE_META[c.type]
  const TypeIcon = tm.icon
  return (
    <>
      <Badge variant={tm.badge} label={t(compact ? `support.typeShort.${c.type}` : tm.labelKey)} icon={TypeIcon ? <TypeIcon /> : undefined} />
      {FLAGS.filter((f) => c[f] && (!compact || f !== 'needsCustomerDocument')).map((f) => {
        const fm = FLAG_META[f]
        const Icon = fm.icon
        return <Badge key={f} variant={fm.badge} label={t(compact ? `support.flagsShort.${f}` : fm.labelKey)} icon={<Icon />} />
      })}
    </>
  )
}

const CHIP_CLS: Record<string, string> = {
  planned: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  due: 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-300',
  overdue: 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300',
  moved: 'bg-slate-100 text-slate-500 line-through dark:bg-slate-800 dark:text-slate-400',
}

/** Commitment chip "12.3 · 15.12." – neutral, amber (≤ 7 days), red (overdue), struck through (moved) */
export function CommitmentChip({ c }: { c: Pick<SupportCase, 'commitment' | 'lane'> }) {
  const { t } = useTranslation()
  const state = commitmentChipState(c)
  if (state === 'none' || !c.commitment) return null
  const { version, date } = c.commitment
  const title = state === 'moved'
    ? t('support.commitment.moved')
    : date ? `${t(`support.commitment.state.${state}`)} · ${absolute(date).slice(0, 10)}` : t('support.commitment.noDate')
  return (
    <span title={title} className={`inline-flex items-center whitespace-nowrap rounded-md px-1.5 py-px text-xs ${CHIP_CLS[state]}`}>
      {version}{date ? ` · ${dayMonth(date)}` : ''}
    </span>
  )
}

/** "✉ 1" – unread inbound mail */
export function NewReplyMark({ c }: { c: Pick<SupportCaseListItem, 'newReply' | 'unreadCount'> }) {
  const { t } = useTranslation()
  if (!c.newReply) return null
  return (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-indigo-400" title={t('support.case.newReply')}>
      <Mail className="h-3 w-3" />
      {c.unreadCount}
    </span>
  )
}

/** Text of the next step: own entry first, otherwise the checklist suggestion */
export function useNextStepText() {
  const { t } = useTranslation()
  return (c: Pick<SupportCaseListItem, 'nextStep' | 'nextStepSuggestion' | 'type'>): string => {
    if (c.nextStep) return c.nextStep
    if (c.nextStepSuggestion) return t(`support.playbook.${c.type}.steps.${c.nextStepSuggestion}`, { defaultValue: '' })
    return ''
  }
}
