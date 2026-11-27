// Tab "Fälle": toolbar with filters (kept in the URL), board with 7 lanes and list (UX spec §6).
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { AlertTriangle, Filter, List, Mail, Siren, SquareKanban, Wrench, Inbox, CalendarClock } from 'lucide-react'
import SearchInput from '@/components/ui/SearchInput'
import Chip from '@/components/ui/Chip'
import Select from '@/components/ui/Select'
import Tabs from '@/components/ui/Tabs'
import Button from '@/components/ui/Button'
import EmptyState from '@/components/ui/EmptyState'
import Skeleton from '@/components/ui/Skeleton'
import { useStore } from '@/store'
import { useSupportStore, type DoneRange } from '@/store/support'
import type { SupportCaseListItem, SupportCaseType, SupportLane } from '@/types'
import { CASE_TYPES, LANE_ORDER, compareByLane } from './supportMeta'
import { commitmentChipState } from './supportFormat'
import CaseBoard from './CaseBoard'
import CaseList from './CaseList'

export type CaseFlagFilter = 'acute' | 'reply' | 'unread' | 'due' | 'overdue' | 'privateHotfix'
const FLAG_FILTERS: Array<{ key: CaseFlagFilter; icon?: React.ReactNode }> = [
  { key: 'acute', icon: <Siren /> },
  { key: 'reply', icon: <Mail /> },
  { key: 'unread', icon: <Inbox /> },
  { key: 'due', icon: <CalendarClock /> },
  { key: 'overdue', icon: <AlertTriangle /> },
  { key: 'privateHotfix', icon: <Wrench /> },
]

/** Params that belong to the cases tab (everything else in the URL is kept) */
export const CASE_FILTER_PARAMS = ['lane', 'type', 'q', 'flags', 'support', 'done', 'view'] as const

const listParam = (v: string | null) => (v ? v.split(',').filter(Boolean) : [])

function matchesFlag(c: SupportCaseListItem, f: CaseFlagFilter): boolean {
  switch (f) {
    case 'acute': return c.isAcute
    case 'reply': return c.newReply
    case 'unread': return c.unreadCount > 0
    case 'privateHotfix': return c.isPrivateHotfix
    case 'due': { const s = commitmentChipState(c); return s === 'due' || s === 'overdue' }
    case 'overdue': return commitmentChipState(c) === 'overdue'
  }
}

interface CasesTabProps {
  canWrite: boolean
}

export default function CasesTab({ canWrite }: CasesTabProps) {
  const { t } = useTranslation()
  const [params, setParams] = useSearchParams()
  const members = useStore((s) => s.members)
  const cases = useSupportStore((s) => s.cases)
  const casesError = useSupportStore((s) => s.casesError)
  const loadCases = useSupportStore((s) => s.loadCases)
  const storeRange = useSupportStore((s) => s.casesDoneRange)

  const lane = (LANE_ORDER as string[]).includes(params.get('lane') ?? '') ? params.get('lane') as SupportLane : null
  const types = listParam(params.get('type')).filter((x): x is SupportCaseType => (CASE_TYPES as string[]).includes(x))
  const flags = listParam(params.get('flags')).filter((x): x is CaseFlagFilter => FLAG_FILTERS.some((f) => f.key === x))
  const support = params.get('support') ?? 'all'
  const done: DoneRange = params.get('done') === 'all' ? 'all' : params.get('done') === '60' ? '60' : '14'
  const view = params.get('view') === 'list' ? 'list' : 'board'
  const urlQuery = params.get('q') ?? ''
  const [query, setQuery] = useState(urlQuery)

  // Load on first visit and when the "done" range changes
  useEffect(() => {
    if (!cases || storeRange !== done) void loadCases(done)
  }, [done]) // eslint-disable-line react-hooks/exhaustive-deps

  // Search: type freely, write to the URL after a short pause (keeps history clean)
  useEffect(() => setQuery(urlQuery), [urlQuery])
  useEffect(() => {
    if (query === urlQuery) return
    const h = window.setTimeout(() => setParam('q', query.trim() || null), 250)
    return () => window.clearTimeout(h)
  }, [query]) // eslint-disable-line react-hooks/exhaustive-deps

  function setParam(key: string, value: string | null) {
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      if (value) next.set(key, value)
      else next.delete(key)
      return next
    }, { replace: true })
  }

  const toggleIn = (key: string, list: string[], v: string) =>
    setParam(key, (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]).join(',') || null)

  function resetFilters() {
    setQuery('')
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      for (const k of ['lane', 'type', 'q', 'flags', 'support']) next.delete(k)
      return next
    }, { replace: true })
  }

  const filtered = useMemo(() => {
    if (!cases) return []
    const q = urlQuery.trim().toLowerCase().replace(/^#/, '')
    return cases
      .filter((c) => !lane || c.lane === lane)
      .filter((c) => types.length === 0 || types.includes(c.type))
      .filter((c) => flags.every((f) => matchesFlag(c, f)))
      .filter((c) => support === 'all' || (support === 'none' ? c.supportMemberIds.length === 0 : c.supportMemberIds.includes(support)))
      .filter((c) => !q || [c.displayId, c.subject, c.requesterName, c.accountName, c.technicianName]
        .some((v) => v?.toLowerCase().includes(q)))
      .sort(compareByLane)
  }, [cases, lane, types.join(), flags.join(), support, urlQuery]) // eslint-disable-line react-hooks/exhaustive-deps

  const anyFilter = !!lane || types.length > 0 || flags.length > 0 || support !== 'all' || !!urlQuery
  const supportMembers = useMemo(() => {
    const ids = new Set(cases?.flatMap((c) => c.supportMemberIds) ?? [])
    return members.filter((m) => ids.has(m.id))
  }, [cases, members])

  return (
    <div>
      {/* Toolbar */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchInput
          value={query}
          onChange={setQuery}
          size="sm"
          placeholder={t('support.cases.searchPlaceholder')}
          aria-label={t('support.cases.searchPlaceholder')}
          className="w-full sm:w-72"
        />
        <span className="ml-1 text-xs text-slate-500 dark:text-slate-400">{t('support.cases.type')}</span>
        {CASE_TYPES.map((ty) => (
          <Chip key={ty} active={types.includes(ty)} onClick={() => toggleIn('type', types, ty)} aria-pressed={types.includes(ty)}>
            {t(`support.typeShort.${ty}`)}
          </Chip>
        ))}
        <span className="ml-1 text-xs text-slate-500 dark:text-slate-400">{t('support.cases.flag')}</span>
        {FLAG_FILTERS.map((f) => (
          <Chip key={f.key} active={flags.includes(f.key)} icon={f.icon} onClick={() => toggleIn('flags', flags, f.key)} aria-pressed={flags.includes(f.key)}>
            {t(`support.cases.flagFilter.${f.key}`)}
          </Chip>
        ))}
        <div className="ml-auto flex flex-wrap items-center gap-2">
          {lane && (
            <Chip active onClick={() => setParam('lane', null)} aria-label={t('support.cases.removeLane')}>
              {t('support.cases.laneFilter', { lane: t(`support.lane.${lane}`) })} ✕
            </Chip>
          )}
          {anyFilter && (
            <Button variant="ghost" size="xs" icon={<Filter />} onClick={resetFilters}>{t('support.cases.resetFilters')}</Button>
          )}
          <Select size="sm" value={support} onChange={(e) => setParam('support', e.target.value === 'all' ? null : e.target.value)} aria-label={t('support.cases.support')}>
            <option value="all">{t('support.cases.supportAll')}</option>
            <option value="none">{t('support.cases.supportNone')}</option>
            {supportMembers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </Select>
          <Select size="sm" value={done} onChange={(e) => setParam('done', e.target.value === '14' ? null : e.target.value)} aria-label={t('support.cases.doneRange')}>
            <option value="14">{t('support.cases.done14')}</option>
            <option value="60">{t('support.cases.done60')}</option>
            <option value="all">{t('support.cases.doneAll')}</option>
          </Select>
          <Tabs<'board' | 'list'>
            variant="segmented"
            size="sm"
            aria-label={t('support.cases.view')}
            value={view}
            onChange={(v) => setParam('view', v === 'board' ? null : v)}
            items={[
              { value: 'board', label: t('support.cases.board'), icon: SquareKanban },
              { value: 'list', label: t('support.cases.list'), icon: List },
            ]}
          />
        </div>
      </div>

      {!cases && casesError ? (
        <div className="surface">
          <EmptyState
            icon={<AlertTriangle />}
            title={t('support.cases.loadError')}
            action={<Button variant="secondary" onClick={() => loadCases(done)}>{t('common.retry')}</Button>}
          />
        </div>
      ) : !cases ? (
        <div className="flex gap-3 overflow-hidden">
          {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-80 min-w-[248px] flex-1 rounded-xl" />)}
        </div>
      ) : filtered.length === 0 && anyFilter ? (
        <div className="surface">
          <EmptyState
            icon={<Filter />}
            title={t('support.cases.noMatch')}
            action={<Button variant="secondary" onClick={resetFilters}>{t('support.cases.resetFilters')}</Button>}
          />
        </div>
      ) : view === 'board' ? (
        <CaseBoard cases={filtered} lanes={lane ? [lane] : LANE_ORDER} canWrite={canWrite} members={members} />
      ) : (
        <CaseList cases={filtered} members={members} />
      )}
    </div>
  )
}
