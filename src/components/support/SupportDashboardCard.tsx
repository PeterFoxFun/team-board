// Dashboard card "Support-Dienst" (UX spec §16): who is on duty, deputy and four counters.
// Uses the summary that the layout already polls for the sidebar badge – no extra request.
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { CalendarClock, Headset } from 'lucide-react'
import Card from '@/components/ui/Card'
import Avatar from '@/components/ui/Avatar'
import Button from '@/components/ui/Button'
import Skeleton from '@/components/ui/Skeleton'
import { useAuthStore } from '@/store/auth'
import { useSupportStore } from '@/store/support'
import { timeOfDay, weekdayDate } from './supportFormat'

export default function SupportDashboardCard({ openLink }: { openLink: ReactNode }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const allowed = useAuthStore((s) => s.isAllowed('support'))
  const isAdmin = useAuthStore((s) => s.user?.role === 'admin')
  const summary = useSupportStore((s) => s.summary)

  if (!allowed) return null
  if (summary && !summary.configured) {
    if (!isAdmin) return null
    return (
      <Card title={t('support.title')} icon={<Headset />}>
        <p className="text-sm text-slate-500 dark:text-slate-400">{t('support.dashboard.notSetUp')}</p>
        <Button variant="secondary" size="sm" className="mt-3" onClick={() => navigate('/support')}>{t('support.setup.start')}</Button>
      </Card>
    )
  }

  return (
    <Card title={t('support.title')} icon={<Headset />} action={openLink}>
      {!summary ? (
        <div className="space-y-3"><Skeleton className="h-10 w-full" /><Skeleton className="h-12 w-full" /></div>
      ) : (
        <>
          {summary.duty.current ? (
            <div className="flex items-center gap-3">
              <Avatar name={summary.duty.current.name} color={summary.duty.current.avatarColor} size="sm" />
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-slate-900 dark:text-slate-100">{summary.duty.current.name}</p>
                <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                  {t('support.duty.until', { date: weekdayDate(summary.duty.current.endDate) })}
                  {summary.duty.deputy && ` · ${t('support.duty.deputyName', { name: summary.duty.deputy.name })}`}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-sm text-amber-700 dark:text-amber-300">{t('support.noDuty')}</p>
          )}
          {summary.meeting?.today && (
            <button
              type="button"
              onClick={() => navigate('/support')}
              className="mt-3 flex w-full items-center gap-2 rounded-lg bg-sky-50 px-3 py-2 text-left text-xs text-sky-800 hover:bg-sky-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:bg-sky-500/10 dark:text-sky-200 dark:hover:bg-sky-500/15"
            >
              <CalendarClock className="h-3.5 w-3.5 shrink-0" />
              <span className="min-w-0 flex-1">{t('support.dashboard.meetingToday', { time: timeOfDay(summary.meeting.at) })}</span>
              <span className="shrink-0 font-medium">{t('support.dashboard.meetingPrepare')}</span>
            </button>
          )}
          <dl className="mt-4 grid grid-cols-4 gap-2 text-center">
            {([
              ['newForMe', summary.counts.newForMe],
              ['us', summary.counts.us],
              ['acute', summary.counts.acute],
              ['due', summary.counts.commitmentsDue + summary.counts.commitmentsOverdue],
            ] as const).map(([key, n]) => (
              <div key={key} className="flex flex-col-reverse rounded-lg bg-slate-50 px-1 py-2 dark:bg-slate-800/50">
                <dt className="truncate text-2xs text-slate-500 dark:text-slate-400">{t(`support.dashboard.${key}`)}</dt>
                <dd className={`text-lg font-semibold tabular-nums ${key === 'acute' && n > 0 ? 'text-red-600 dark:text-red-400' : 'text-slate-900 dark:text-slate-100'}`}>{n}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </Card>
  )
}
