// Tab "Übersicht": answers "what do I have to do now?" (UX spec §5).
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import {
  ArrowRight, Bell, Bug, CalendarCheck, CalendarClock, Check, CheckCircle2, ChevronRight, ClipboardCopy, GitBranch, Hourglass,
  Inbox, ListChecks, Mail, Reply, Siren, Undo2, UserCheck,
} from 'lucide-react'
import Card from '@/components/ui/Card'
import StatCard from '@/components/ui/StatCard'
import Button from '@/components/ui/Button'
import Tabs from '@/components/ui/Tabs'
import EmptyState from '@/components/ui/EmptyState'
import Meter from '@/components/dashboard/Meter'
import Badge from '@/components/ui/Badge'
import { supportApi } from '@/api/client'
import { useAuthStore } from '@/store/auth'
import { toast } from '@/store/toast'
import { useSupportStore } from '@/store/support'
import { countWorkingDays } from '@/utils/date'
import { localTodayISO } from '@/utils/sprint'
import type { SupportCaseListItem, SupportOverview } from '@/types'
import { CaseNumber, CommitmentChip, LaneBadge, NewReplyMark, TypeAndFlags, UnreadDot, useNextStepText } from './CaseBits'
import LaneStrip from './LaneStrip'
import { absolute, ago, ageShort, dayMonth, eventText, feedGroup, since, weekdayDate, weekdayDateTime, type FeedFilter } from './supportFormat'
import { copyText, meetingMarkdown } from './supportReport'

interface OverviewTabProps {
  overview: SupportOverview
  canWrite: boolean
  /** Member id of the signed-in user (duty card) */
  myMemberId?: string
  /** Opens the cases tab with the given filter (URL params) */
  openCases: (filter: Record<string, string>) => void
}

export default function OverviewTab({ overview, canWrite, myMemberId, openCases }: OverviewTabProps) {
  const { t } = useTranslation()
  const { summary, laneCounts } = overview
  const acute = overview.acuteCases
  const firstAcute = acute[0]

  if (summary.counts.open === 0 && overview.feed.length === 0) {
    return (
      <div className="surface">
        <EmptyState icon={<Inbox />} title={t('support.overview.emptyTitle')} description={t('support.overview.emptyHint')} />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <LaneStrip laneCounts={laneCounts} onSelect={(lane) => openCases({ lane })} />

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          label={t('support.overview.newForYou')}
          value={summary.counts.newForMe}
          icon={Inbox}
          tone="indigo"
          hint={t('support.overview.newForYouHint')}
          onClick={() => openCases({ flags: 'unread' })}
        />
        <StatCard
          label={t('support.flags.acute')}
          value={summary.counts.acute}
          icon={Siren}
          tone="rose"
          hint={firstAcute ? `#${firstAcute.displayId} · ${since(t, firstAcute.since)}` : t('support.overview.noneAcute')}
          onClick={() => openCases({ flags: 'acute' })}
        />
        <StatCard
          label={t('support.overview.commitmentsDue')}
          value={summary.counts.commitmentsDue + summary.counts.commitmentsOverdue}
          icon={CalendarCheck}
          tone="amber"
          hint={summary.counts.commitmentsOverdue > 0
            ? <span className="text-red-600 dark:text-red-400">{t('support.overview.overdueCount', { count: summary.counts.commitmentsOverdue })}</span>
            : t('support.overview.noneOverdue')}
          onClick={() => openCases({ flags: 'due' })}
        />
        <StatCard
          label={t('support.overview.oldestUs')}
          value={overview.oldestUs ? ageShort(t, overview.oldestUs.since) : '–'}
          icon={Hourglass}
          tone="slate"
          hint={overview.oldestUs ? `#${overview.oldestUs.displayId}${overview.oldestUs.isViewerTopic ? ` · ${t('support.flagsShort.isViewerTopic')}` : ''}` : t('support.overview.noneUs')}
          onClick={() => openCases({ lane: 'us' })}
        />
      </div>

      <div className="grid items-start gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <ActionNeeded overview={overview} canWrite={canWrite} openBoard={() => openCases({})} />
          <NewForYou overview={overview} />
        </div>
        <div className="space-y-6">
          <MeetingCard overview={overview} />
          <CommitmentsCard overview={overview} />
          <DutyCard overview={overview} myMemberId={myMemberId} canWrite={canWrite} />
        </div>
      </div>
    </div>
  )
}

// ─── Action needed ────────────────────────────────────────────────────────────

function ActionNeeded({ overview, canWrite, openBoard }: { overview: SupportOverview; canWrite: boolean; openBoard: () => void }) {
  const { t } = useTranslation()
  const { items, total } = overview.actionNeeded
  return (
    <Card
      padding={false}
      icon={<ListChecks />}
      title={t('support.overview.actionNeeded')}
      subtitle={t('support.overview.actionNeededHint', { count: total })}
      action={
        <Button variant="ghost" size="xs" iconRight={<ArrowRight />} onClick={openBoard}>{t('support.overview.allInBoard')}</Button>
      }
    >
      {items.length === 0 ? (
        <EmptyState compact icon={<CheckCircle2 />} title={t('support.overview.nothingToDo')} />
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {items.map((c) => <ActionRow key={c.id} c={c} canWrite={canWrite} />)}
        </ul>
      )}
    </Card>
  )
}

function ActionRow({ c, canWrite }: { c: SupportCaseListItem; canWrite: boolean }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const nextStep = useNextStepText()(c)
  const unread = c.unreadCount > 0
  const to = `/support/cases/${c.id}`
  // Quick action of the row (hover): bug form, return or reply – the dialogs open on the case page
  const quick: 'bug' | 'return' | 'reply' | null = !canWrite ? null
    : c.nextStepSuggestion === 'azure_bug' && c.azure.length === 0 ? 'bug'
      : c.lane === 'ready_to_return' ? 'return'
        : c.newReply || c.lane === 'us' || c.lane === 'new' ? 'reply' : null

  async function openBugForm(e: React.MouseEvent) {
    e.stopPropagation()
    // Open the tab synchronously (popup blockers), then point it to the prefilled URL
    const win = window.open('', '_blank')
    try {
      const { url } = await supportApi.prefillUrl(c.id)
      if (win) { win.opener = null; win.location.href = url } else window.open(url, '_blank', 'noopener')
    } catch {
      win?.close()
      toast.error(t('support.azure.prefillError'))
    }
  }

  return (
    <li
      className="group flex cursor-pointer items-start gap-3 px-5 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/40"
      onClick={() => navigate(to)}
    >
      <span className="mt-1.5"><UnreadDot unread={unread} /></span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <Link to={to} onClick={(e) => e.stopPropagation()} className="rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500">
            <CaseNumber displayId={c.displayId} />
          </Link>
          <TypeAndFlags c={c} compact />
          <LaneBadge lane={c.lane} />
          <NewReplyMark c={c} />
          <span className="ml-auto flex items-center gap-2">
            <CommitmentChip c={c} />
            <span className="whitespace-nowrap text-xs text-slate-400 dark:text-slate-500" title={absolute(c.laneChangedAt)}>{since(t, c.laneChangedAt)}</span>
          </span>
        </div>
        <div className={`mt-1 truncate text-sm text-slate-800 dark:text-slate-200 ${unread ? 'font-medium' : ''}`}>{c.subject}</div>
        {nextStep && (
          <div className="mt-0.5 flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
            <ArrowRight className="h-3 w-3 shrink-0" />
            <span className="truncate">{nextStep}</span>
          </div>
        )}
      </div>
      <div className="flex w-24 shrink-0 justify-end self-center">
        {quick ? (
          <Button
            variant="subtle"
            size="xs"
            icon={quick === 'bug' ? <Bug /> : quick === 'return' ? <Undo2 /> : <Reply />}
            className="opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
            onClick={(e) => {
              if (quick === 'bug') return void openBugForm(e)
              e.stopPropagation()
              navigate(quick === 'return' ? `${to}?command=return_to_first_level` : `${to}?reply=1`)
            }}
          >
            {quick === 'bug' ? t('support.azure.createBug') : quick === 'return' ? t('support.overview.quickReturn') : t('support.reply.title')}
          </Button>
        ) : (
          <ChevronRight className="h-4 w-4 text-slate-300 transition-colors group-hover:text-slate-500 dark:text-slate-600" aria-hidden />
        )}
      </div>
    </li>
  )
}

// ─── New for you ──────────────────────────────────────────────────────────────

function NewForYou({ overview }: { overview: SupportOverview }) {
  const { t } = useTranslation()
  const markAllRead = useSupportStore((s) => s.markAllRead)
  const [filter, setFilter] = useState<FeedFilter>('all')
  const [busy, setBusy] = useState(false)

  const rows = useMemo(() => overview.feed
    .map((g) => ({ ...g, events: g.events.filter((e) => filter === 'all' || feedGroup(e.kind) === filter) }))
    .filter((g) => g.events.length > 0), [overview.feed, filter])

  async function readAll() {
    setBusy(true)
    try {
      await markAllRead()
    } catch {
      toast.error(t('common.saveError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card
      padding={false}
      icon={<Bell />}
      title={t('support.overview.newForYou')}
      subtitle={t('support.overview.newForYouSubtitle')}
      action={
        <div className="flex items-center gap-2">
          <Tabs<FeedFilter>
            variant="pills"
            size="sm"
            aria-label={t('support.overview.feedFilter')}
            value={filter}
            onChange={setFilter}
            items={[
              { value: 'all', label: t('support.overview.feed.all') },
              { value: 'mails', label: t('support.overview.feed.mails') },
              { value: 'status', label: t('support.overview.feed.status') },
              { value: 'actions', label: t('support.overview.feed.actions') },
            ]}
          />
          {overview.feed.length > 0 && (
            <Button variant="ghost" size="xs" icon={<Check />} loading={busy} onClick={readAll}>{t('support.overview.markAllRead')}</Button>
          )}
        </div>
      }
    >
      {rows.length === 0 ? (
        <EmptyState compact icon={<CheckCircle2 />} title={t('support.overview.allCaughtUp')} />
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.map(({ case: c, events }) => {
            const latest = events[0]
            const Icon = latest.kind === 'inbound_mail' ? Mail : latest.kind === 'acute_set' || c.isAcute ? Siren
              : latest.kind.startsWith('azure') ? GitBranch : latest.kind === 'case_created' ? Inbox : Bell
            const danger = latest.kind === 'acute_set'
            return (
              <li key={c.id}>
                <Link
                  to={`/support/cases/${c.id}`}
                  className="flex items-start gap-3 px-5 py-2.5 hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none dark:hover:bg-slate-800/40 dark:focus-visible:bg-slate-800/40"
                >
                  <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${danger ? 'bg-red-50 text-red-600 dark:bg-red-500/10 dark:text-red-300' : 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400'}`}>
                    <Icon className="h-3.5 w-3.5" />
                  </span>
                  <div className="min-w-0 flex-1 text-sm text-slate-700 dark:text-slate-300">
                    <div className="flex items-baseline gap-2">
                      <CaseNumber displayId={c.displayId} />
                      <span className="min-w-0 truncate">{eventText(t, latest, c.type)}</span>
                    </div>
                    <div className="truncate text-xs text-slate-500 dark:text-slate-400">
                      {c.subject}
                      {events.length > 1 && ` · ${t('support.overview.moreEvents', { count: events.length - 1 })}`}
                    </div>
                  </div>
                  <span className="shrink-0 whitespace-nowrap text-xs text-slate-400 dark:text-slate-500" title={absolute(latest.createdAt)}>{ago(t, latest.createdAt)}</span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

// ─── Right column ─────────────────────────────────────────────────────────────

/** Next meeting, cases changed since the last one and "copy status" (UX spec §12: one click, no dialog) */
function MeetingCard({ overview }: { overview: SupportOverview }) {
  const { t } = useTranslation()
  const teamName = useAuthStore((s) => s.teams.find((tm) => tm.id === s.currentTeamId)?.name ?? '')
  const [busy, setBusy] = useState(false)
  const m = overview.meeting

  async function copyStatus() {
    setBusy(true)
    try {
      // Always fresh from the server: the overview may be a few minutes old
      const status = await supportApi.meetingStatus()
      if (await copyText(meetingMarkdown(t, status, teamName))) toast.success(t('support.overview.meetingCopied'))
      else toast.error(t('support.header.copyFailed'))
    } catch {
      toast.error(t('support.overview.meetingCopyFailed'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card
      icon={<CalendarClock />}
      title={t('support.overview.meeting')}
      subtitle={m ? weekdayDateTime(m.current) : t('support.overview.noMeeting')}
      action={m?.today ? <Badge variant="info" label={t('support.overview.meetingToday')} /> : undefined}
    >
      {m ? (
        <>
          <p className="text-sm text-slate-700 dark:text-slate-300">
            {t('support.overview.meetingChanged', { count: m.changedCount, date: weekdayDateTime(m.windowStart) })}
          </p>
          <Button variant="secondary" size="sm" className="mt-3" icon={<ClipboardCopy />} loading={busy} onClick={copyStatus}>
            {t('support.overview.meetingCopy')}
          </Button>
        </>
      ) : (
        <p className="text-sm text-slate-500 dark:text-slate-400">{t('support.overview.noMeetingHint')}</p>
      )}
    </Card>
  )
}

function CommitmentsCard({ overview }: { overview: SupportOverview }) {
  const { t } = useTranslation()
  const list = overview.commitments
  return (
    <Card padding={false} icon={<CalendarCheck />} title={t('support.overview.commitments')}>
      {list.length === 0 ? (
        <p className="px-5 py-4 text-sm text-slate-500 dark:text-slate-400">{t('support.overview.noCommitments')}</p>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">
          {list.map((g) => (
            <li key={g.version} className="px-5 py-3">
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-medium text-slate-900 dark:text-slate-100">{g.version}</span>
                <span className="ml-auto">
                  <CommitmentChip c={{ lane: 'us', commitment: { version: g.version, date: g.date, dateMoved: false } }} />
                </span>
              </div>
              <div className="mt-1 space-y-0.5">
                {g.cases.map((c) => (
                  <Link key={c.id} to={`/support/cases/${c.id}`} className="flex gap-1.5 truncate text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200">
                    <CaseNumber displayId={c.displayId} />
                    <span className="truncate">{c.subject}</span>
                  </Link>
                ))}
              </div>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}

function DutyCard({ overview, myMemberId, canWrite }: { overview: SupportOverview; myMemberId?: string; canWrite: boolean }) {
  const { t } = useTranslation()
  const loadOverview = useSupportStore((s) => s.loadOverview)
  const [busy, setBusy] = useState(false)
  const duty = overview.summary.duty
  const cur = duty.current
  const isDuty = !!cur && cur.memberId === myMemberId
  const isDeputy = !!duty.deputy && duty.deputy.memberId === myMemberId
  if (!cur || (!isDuty && !isDeputy)) return null

  const today = localTodayISO()
  const total = Math.max(1, countWorkingDays(cur.startDate, cur.endDate))
  const done = Math.min(total, countWorkingDays(cur.startDate, today))

  async function takeOver() {
    setBusy(true)
    try {
      await supportApi.ackHandover()
      toast.success(t('support.duty.tookOver'))
      await loadOverview()
    } catch {
      toast.error(t('common.saveError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card
      icon={<UserCheck />}
      title={isDuty ? t('support.duty.yourDuty') : t('support.duty.yourDeputy')}
      subtitle={`${dayMonth(cur.startDate)} – ${dayMonth(cur.endDate)}`}
    >
      <div className="flex justify-between text-xs text-slate-500 dark:text-slate-400">
        <span>{t('support.duty.dayOf', { day: done, total })}</span>
        <span>{t('support.duty.daysLeft', { count: total - done })}</span>
      </div>
      <Meter value={(done / total) * 100} size="sm" className="mt-1.5" label={t('support.duty.dayOf', { day: done, total })} />
      {isDuty && (duty.handoverAcked ? (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="h-3.5 w-3.5" />
          {t('support.duty.ackedAt', { date: weekdayDateTime(duty.handoverAckAt) })}
        </p>
      ) : canWrite ? (
        <Button variant="primary" size="sm" className="mt-3" icon={<UserCheck />} loading={busy} onClick={takeOver}>{t('support.duty.takeOver')}</Button>
      ) : null)}
      {duty.next && (
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">{t('support.duty.next', { name: duty.next.name, date: weekdayDate(duty.next.startDate) })}</p>
      )}
    </Card>
  )
}
