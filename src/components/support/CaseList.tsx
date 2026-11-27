// List view of the cases tab: rows with dividers, sortable columns (UX spec §6.3).
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { ArrowDown, ArrowUp } from 'lucide-react'
import Badge from '@/components/ui/Badge'
import AvatarStack from '@/components/dashboard/AvatarStack'
import type { SupportCaseListItem, TeamMember } from '@/types'
import { LANE_META } from './supportMeta'
import { absolute, ago, ageShort } from './supportFormat'
import { CaseNumber, CommitmentChip, LaneBadge, NewReplyMark, TypeAndFlags, UnreadDot, useNextStepText } from './CaseBits'

type SortKey = 'lane' | 'nr' | 'since' | 'activity'

const activityOf = (c: SupportCaseListItem) => c.lastConversationAt ?? c.externalUpdatedAt ?? c.updatedAt

const COMPARE: Record<SortKey, (a: SupportCaseListItem, b: SupportCaseListItem) => number> = {
  // Default: lane order, then the case waiting longest first
  lane: (a, b) => LANE_META[a.lane].order - LANE_META[b.lane].order || a.laneChangedAt.localeCompare(b.laneChangedAt),
  nr: (a, b) => a.displayId.localeCompare(b.displayId, undefined, { numeric: true }),
  since: (a, b) => a.laneChangedAt.localeCompare(b.laneChangedAt),
  activity: (a, b) => activityOf(a).localeCompare(activityOf(b)),
}

export default function CaseList({ cases, members }: { cases: SupportCaseListItem[]; members: TeamMember[] }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const nextStepText = useNextStepText()
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' }>({ key: 'lane', dir: 'asc' })

  const rows = useMemo(() => {
    const list = [...cases].sort(COMPARE[sort.key])
    return sort.dir === 'desc' ? list.reverse() : list
  }, [cases, sort])

  function header(key: SortKey | null, label: string, className = '') {
    if (!key) return <th scope="col" className={`px-3 py-2.5 ${className}`}>{label}</th>
    const active = sort.key === key
    return (
      <th scope="col" className={`px-3 py-2.5 ${className}`} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
        <button
          type="button"
          className="inline-flex items-center gap-1 uppercase tracking-wider hover:text-slate-700 dark:hover:text-slate-200"
          onClick={() => setSort((s) => ({ key, dir: s.key === key && s.dir === 'asc' ? 'desc' : 'asc' }))}
        >
          {label}
          {active && (sort.dir === 'asc' ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />)}
        </button>
      </th>
    )
  }

  if (rows.length === 0) {
    return <div className="surface px-5 py-10 text-center text-sm text-slate-500 dark:text-slate-400">{t('support.cases.noCases')}</div>
  }

  return (
    <div className="surface scrollbar-thin overflow-x-auto">
      <table className="w-full min-w-[1100px] text-left text-[13px]">
        <thead className="border-b border-slate-200 bg-slate-50 text-2xs font-semibold uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-900/60 dark:text-slate-400">
          <tr>
            <th scope="col" className="w-6 px-3 py-2.5"><span className="sr-only">{t('support.case.unread')}</span></th>
            {header('nr', t('support.list.nr'))}
            {header(null, t('support.list.type'))}
            {header(null, t('support.list.subject'))}
            {header('lane', t('support.case.ballAt'))}
            {header('since', t('support.list.since'))}
            {header(null, t('support.case.nextStep'))}
            {header(null, t('support.case.commitment'))}
            {header(null, t('support.list.sdpStatus'))}
            {header(null, t('support.list.technician'))}
            {header(null, t('support.list.support'))}
            {header('activity', t('support.list.activity'))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map((c) => {
            const unread = c.unreadCount > 0
            const people = members.filter((m) => c.supportMemberIds.includes(m.id))
            return (
              <tr
                key={c.id}
                tabIndex={0}
                onClick={() => navigate(`/support/cases/${c.id}`)}
                onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/support/cases/${c.id}`) }}
                className="h-11 cursor-pointer hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none dark:hover:bg-slate-800/40 dark:focus-visible:bg-slate-800/40"
              >
                <td className="px-3"><UnreadDot unread={unread} /></td>
                <td className="whitespace-nowrap px-3"><CaseNumber displayId={c.displayId} /></td>
                <td className="px-3"><div className="flex flex-wrap gap-1"><TypeAndFlags c={c} compact /></div></td>
                <td className={`max-w-[320px] px-3 ${unread ? 'font-medium' : ''}`}>
                  <div className="flex items-center gap-2">
                    <span className="truncate text-slate-800 dark:text-slate-200">{c.subject}</span>
                    <NewReplyMark c={c} />
                  </div>
                </td>
                <td className="whitespace-nowrap px-3"><LaneBadge lane={c.lane} /></td>
                <td className="whitespace-nowrap px-3 text-slate-500 dark:text-slate-400" title={absolute(c.laneChangedAt)}>{ageShort(t, c.laneChangedAt)}</td>
                <td className="max-w-[240px] truncate px-3 text-slate-500 dark:text-slate-400">{nextStepText(c) || '–'}</td>
                <td className="whitespace-nowrap px-3">{c.commitment ? <CommitmentChip c={c} /> : <span className="text-slate-400">–</span>}</td>
                <td className="whitespace-nowrap px-3">{c.externalStatus ? <Badge variant="outline" label={c.externalStatus} /> : '–'}</td>
                <td className="max-w-[160px] truncate px-3 text-slate-500 dark:text-slate-400">{c.technicianName ?? '–'}</td>
                <td className="px-3">{people.length > 0 ? <AvatarStack people={people} size="2xs" max={3} /> : <span className="text-slate-400">–</span>}</td>
                <td className="whitespace-nowrap px-3 text-slate-500 dark:text-slate-400" title={absolute(activityOf(c))}>{ago(t, activityOf(c))}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
