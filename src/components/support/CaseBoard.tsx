// Board: one column per lane; "done" is collapsed by default (UX spec §6.2).
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { ArrowRight, CheckCheck, ExternalLink, MoreHorizontal, PackageCheck, GitBranch } from 'lucide-react'
import DropdownMenu, { type DropdownItem } from '@/components/ui/DropdownMenu'
import IconButton from '@/components/ui/IconButton'
import AvatarStack from '@/components/dashboard/AvatarStack'
import { useSupportStore } from '@/store/support'
import { toast } from '@/store/toast'
import type { SupportCaseListItem, SupportLane, TeamMember } from '@/types'
import { LANE_META, LANE_ORDER, sdpRequestUrl } from './supportMeta'
import { absolute, ageShort } from './supportFormat'
import { CaseNumber, CommitmentChip, NewReplyMark, TypeAndFlags, UnreadDot, useNextStepText } from './CaseBits'

interface CaseBoardProps {
  cases: SupportCaseListItem[]
  lanes: SupportLane[]
  canWrite: boolean
  members: TeamMember[]
}

export default function CaseBoard({ cases, lanes, canWrite, members }: CaseBoardProps) {
  const { t } = useTranslation()
  const [doneOpen, setDoneOpen] = useState(false)

  return (
    <div className="scrollbar-thin flex gap-3 overflow-x-auto pb-2">
      {lanes.map((lane) => {
        const inLane = cases.filter((c) => c.lane === lane)
        const meta = LANE_META[lane]
        const oldest = inLane.reduce<string | undefined>((m, c) => (!m || c.laneChangedAt < m ? c.laneChangedAt : m), undefined)
        // "Done" stays collapsed unless it is the only lane shown
        if (lane === 'done' && !doneOpen && lanes.length > 1) {
          return (
            <button
              key={lane}
              type="button"
              onClick={() => setDoneOpen(true)}
              title={t('support.cases.expandDone')}
              aria-label={t('support.cases.expandDone')}
              className="flex w-14 shrink-0 flex-col items-center rounded-xl bg-slate-100/60 py-3 text-sm font-medium text-slate-500 hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:bg-slate-900/40 dark:text-slate-400 dark:hover:bg-slate-900/70"
            >
              <span className="flex rotate-180 items-center gap-2 [writing-mode:vertical-rl]">
                <span className={`h-2 w-2 rounded-full ${meta.dotCls}`} />
                {t(meta.labelKey)} · {inLane.length}
              </span>
            </button>
          )
        }
        return (
          <section key={lane} className="flex min-w-[248px] flex-1 flex-col" aria-label={t(meta.labelKey)}>
            <header className="flex items-center gap-2 px-1 pb-2">
              <span className={`h-2 w-2 shrink-0 rounded-full ${meta.dotCls}`} />
              <h3 className="truncate text-[13px] font-semibold text-slate-800 dark:text-slate-200">{t(meta.labelKey)}</h3>
              <span className="rounded-full bg-slate-100 px-1.5 text-2xs font-semibold tabular-nums text-slate-500 dark:bg-slate-800 dark:text-slate-400">{inLane.length}</span>
              <span className="ml-auto whitespace-nowrap text-2xs text-slate-400 dark:text-slate-500">
                {oldest && lane !== 'done' ? t('support.overview.oldest', { age: ageShort(t, oldest) }) : ''}
              </span>
              {lane === 'done' && lanes.length > 1 && (
                <button type="button" onClick={() => setDoneOpen(false)} className="text-2xs text-slate-400 hover:text-slate-600 dark:hover:text-slate-300">
                  {t('support.cases.collapse')}
                </button>
              )}
            </header>
            <div className="scrollbar-thin max-h-[calc(100vh-17rem)] min-h-[12rem] flex-1 space-y-2 overflow-y-auto rounded-xl bg-slate-100/60 p-2 dark:bg-slate-900/40">
              {inLane.length === 0 ? (
                <p className="px-1 py-6 text-center text-xs text-slate-400 dark:text-slate-500">{t('support.cases.emptyLane')}</p>
              ) : (
                inLane.map((c) => <CaseCard key={c.id} c={c} canWrite={canWrite} members={members} />)
              )}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function CaseCard({ c, canWrite, members }: { c: SupportCaseListItem; canWrite: boolean; members: TeamMember[] }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const patchCase = useSupportStore((s) => s.patchCase)
  const markRead = useSupportStore((s) => s.markRead)
  const settings = useSupportStore((s) => s.settings)
  const nextStep = useNextStepText()(c)
  const unread = c.unreadCount > 0
  const people = members.filter((m) => c.supportMemberIds.includes(m.id))
  const azure = c.azure[0]
  const sdpUrl = sdpRequestUrl(settings?.config, c.externalId)

  async function move(lane: SupportLane) {
    try {
      await patchCase(c.id, { lane })
      toast.success(t('support.cases.moved', { lane: t(`support.lane.${lane}`) }))
    } catch {
      toast.error(t('common.saveError'))
    }
  }

  const items: Array<DropdownItem | false> = [
    canWrite && { type: 'label', label: t('support.cases.moveTo') },
    ...LANE_ORDER.filter((l) => l !== c.lane).map((l): DropdownItem | false => canWrite && {
      label: <span className="flex items-center gap-2"><span className={`h-2 w-2 rounded-full ${LANE_META[l].dotCls}`} />{t(LANE_META[l].labelKey)}</span>,
      onClick: () => void move(l),
    }),
    canWrite && { type: 'divider' },
    !!sdpUrl && { label: t('support.case.openInSdp'), icon: <ExternalLink />, onClick: () => window.open(sdpUrl, '_blank', 'noopener') },
    unread && { label: t('support.cases.markRead'), icon: <CheckCheck />, onClick: () => void markRead(c.id).catch(() => toast.error(t('common.saveError'))) },
  ]

  // Line 3: own next step, otherwise what the board knows (Azure item, released version)
  const line3 = c.lane === 'ready_to_return' && c.commitment
    ? { icon: PackageCheck, text: t('support.cases.released', { version: c.commitment.version }) }
    : (c.lane === 'in_development' || c.lane === 'waiting_release') && azure && !c.nextStep
      ? { icon: GitBranch, text: `${azure.type ?? t('support.azure.item')} ${azure.ref}${azure.state ? ` · ${azure.state}` : ''}` }
      : nextStep ? { icon: ArrowRight, text: nextStep } : null

  return (
    <article
      className="surface-interactive group relative cursor-pointer p-3"
      onClick={() => navigate(`/support/cases/${c.id}`)}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) navigate(`/support/cases/${c.id}`) }}
      tabIndex={0}
      aria-label={`#${c.displayId} ${c.subject}`}
    >
      <div className="flex flex-wrap items-center gap-1.5 pr-6">
        {unread && <UnreadDot unread />}
        <CaseNumber displayId={c.displayId} />
        <TypeAndFlags c={c} compact />
        <span className="ml-auto whitespace-nowrap text-xs text-slate-400 dark:text-slate-500" title={absolute(c.laneChangedAt)}>{ageShort(t, c.laneChangedAt)}</span>
      </div>
      {items.some(Boolean) && (
        <div className="absolute right-1.5 top-1.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100" onClick={(e) => e.stopPropagation()}>
          <DropdownMenu
            width="w-60"
            trigger={(p) => <IconButton {...p} size="xs" icon={<MoreHorizontal />} label={t('common.moreActions')} />}
            items={items}
          />
        </div>
      )}
      <p className={`mb-1 mt-1.5 line-clamp-2 text-sm text-slate-800 dark:text-slate-200 ${unread ? 'font-medium' : ''}`}>{c.subject}</p>
      {line3 && (
        <p className="flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
          <line3.icon className="h-3 w-3 shrink-0" />
          <span className="truncate">{line3.text}</span>
        </p>
      )}
      {c.leftTeam && (
        <p className="mt-1 truncate text-xs text-amber-700 dark:text-amber-300">{t('support.case.leftTeam', { now: c.technicianName ?? c.groupName ?? '–' })}</p>
      )}
      {(c.commitment || c.newReply || people.length > 0) && (
        <div className="mt-2 flex items-center gap-2">
          <CommitmentChip c={c} />
          <span className="flex-1" />
          <NewReplyMark c={c} />
          {people.length > 0 && <AvatarStack people={people} size="2xs" max={3} />}
        </div>
      )}
    </article>
  )
}
