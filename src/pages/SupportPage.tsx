import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Headset, Settings, Link2, LayoutDashboard, SquareKanban, Handshake, FlaskConical, Inbox, AlertTriangle,
  RefreshCw, Plus, CalendarX2, ChevronDown, RotateCcw,
} from 'lucide-react'
import Page from '@/components/ui/Page'
import PageHeader from '@/components/ui/PageHeader'
import Tabs from '@/components/ui/Tabs'
import Button from '@/components/ui/Button'
import IconButton from '@/components/ui/IconButton'
import EmptyState from '@/components/ui/EmptyState'
import ReadOnlyBanner from '@/components/ui/ReadOnlyBanner'
import Skeleton from '@/components/ui/Skeleton'
import Avatar from '@/components/ui/Avatar'
import DropdownMenu from '@/components/ui/DropdownMenu'
import Modal from '@/components/ui/Modal'
import Field from '@/components/ui/Field'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import SetupWizard from '@/components/support/SetupWizard'
import SupportSwitch from '@/components/support/SupportSwitch'
import OverviewTab from '@/components/support/OverviewTab'
import CasesTab from '@/components/support/CasesTab'
import AddCaseDialog from '@/components/support/AddCaseDialog'
import { absolute, ago, weekdayDate } from '@/components/support/supportFormat'
import { supportApi } from '@/api/client'
import { useSupportStore } from '@/store/support'
import { useAuthStore } from '@/store/auth'
import { usePagePermission } from '@/hooks/usePagePermission'
import { toast } from '@/store/toast'
import type { SupportSettingsResponse, SupportSummary } from '@/types'

const TABS = ['overview', 'cases', 'handover'] as const
type SupportTab = typeof TABS[number]

/** Demo events offered in the menu – the scenarios of the acceptance list (07_UMSETZUNGSPLAN.md) */
const DEMO_SCENARIOS = [
  'new_queue_request', 'inbound_reply:12410', 'reassign_away:12355', 'azure_create:12388', 'azure_resolved:4711',
  'sync_error_on', 'sync_error_off',
] as const

/** Link to the public dashboard, so colleagues can point to whoever is on duty */
function publicDashboardUrl(): string {
  return `${window.location.origin}${import.meta.env.BASE_URL.replace(/\/?$/, '/')}#/public-dashboard`
}

function systemLabel(s: SupportSettingsResponse, t: (k: string, o?: Record<string, unknown>) => string): string {
  if (s.config.connection.kind === 'mock') return t('support.header.systemDemo')
  try {
    return t('support.header.systemSdp', { host: new URL(s.config.connection.baseUrl).host })
  } catch {
    return 'ServiceDesk Plus'
  }
}

export default function SupportPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const teamId = useAuthStore((s) => s.currentTeamId)
  const user = useAuthStore((s) => s.user)
  const { canWrite, isReadOnly } = usePagePermission('support')
  const settings = useSupportStore((s) => s.settings)
  const settingsLoading = useSupportStore((s) => s.settingsLoading)
  const settingsError = useSupportStore((s) => s.settingsError)
  const loadSettings = useSupportStore((s) => s.loadSettings)
  const applyDemo = useSupportStore((s) => s.applyDemo)
  const overview = useSupportStore((s) => s.overview)
  const overviewError = useSupportStore((s) => s.overviewError)
  const loadOverview = useSupportStore((s) => s.loadOverview)
  const reloadAll = useSupportStore((s) => s.reloadAll)
  const syncing = useSupportStore((s) => s.syncing)
  const sync = useSupportStore((s) => s.sync)
  const summaryResp = useSupportStore((s) => s.summary)
  const [params, setParams] = useSearchParams()
  const [wizardOpen, setWizardOpen] = useState(false)
  const [demoLoading, setDemoLoading] = useState(false)
  const [addOpen, setAddOpen] = useState(false)

  const tabParam = params.get('tab') as SupportTab | null
  const tab: SupportTab = tabParam && TABS.includes(tabParam) ? tabParam : 'overview'
  const ready = !!settings && settings.configured
  const isAdmin = !!settings?.isAdmin
  const summary: SupportSummary | null = overview?.summary ?? (summaryResp && summaryResp.configured ? summaryResp : null)

  useEffect(() => {
    if (teamId) void loadSettings(teamId)
  }, [teamId, loadSettings])

  // The overview carries the summary (header, banners) – load it once the cockpit is set up
  useEffect(() => {
    if (ready) void loadOverview()
  }, [ready, teamId, loadOverview])

  function setTab(v: SupportTab) {
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      if (v === 'overview') next.delete('tab')
      else next.set('tab', v)
      return next
    }, { replace: true })
  }

  /** Switches to the cases tab with the given filter only */
  function openCases(filter: Record<string, string>) {
    const next = new URLSearchParams({ tab: 'cases', ...filter })
    setParams(next)
  }

  async function copyDutyLink() {
    try {
      await navigator.clipboard.writeText(publicDashboardUrl())
      toast.success(t('support.header.dutyLinkCopied'))
    } catch {
      toast.error(t('support.header.copyFailed'))
    }
  }

  async function startDemo() {
    setDemoLoading(true)
    try {
      await applyDemo()
      toast.success(t('support.setup.demoApplied'))
    } catch {
      toast.error(t('common.saveError'))
    } finally {
      setDemoLoading(false)
    }
  }

  async function refresh() {
    try {
      const r = await sync()
      if (r.throttled) toast.info(t('support.sync.throttled'))
      else if (r.started && r.ok === false) toast.error(t('support.sync.failed'))
      else toast.success(t('support.sync.done'))
    } catch {
      toast.error(t('support.sync.failed'))
    }
  }

  const header = (
    <PageHeader
      icon={Headset}
      title={t('support.title')}
      subtitle={ready && summary ? <DutyLine summary={summary} canWrite={canWrite} /> : ready ? systemLabel(settings, t) : t('support.subtitle')}
      actions={
        <>
          <Button variant="secondary" size="sm" icon={<Link2 />} onClick={copyDutyLink} title={t('support.header.dutyLinkHint')}>
            {t('support.header.dutyLink')}
          </Button>
          {ready && canWrite && (
            <>
              <Button variant="secondary" size="sm" icon={<RefreshCw />} loading={syncing} onClick={refresh}>{t('support.header.refresh')}</Button>
              <Button variant="secondary" size="sm" icon={<Plus />} onClick={() => setAddOpen(true)}>{t('support.header.addCase')}</Button>
            </>
          )}
          {canWrite && (
            <IconButton variant="secondary" size="sm" icon={<Settings />} label={t('support.header.settings')} onClick={() => navigate('/support/settings')} />
          )}
        </>
      }
    >
      {ready && (
        <Tabs<SupportTab>
          aria-label={t('support.tabs.label')}
          value={tab}
          onChange={setTab}
          items={[
            { value: 'overview', label: t('support.tabs.overview'), icon: LayoutDashboard },
            { value: 'cases',    label: t('support.tabs.cases'),    icon: SquareKanban, count: summary?.counts.open },
            { value: 'handover', label: t('support.tabs.handover'), icon: Handshake },
          ]}
        />
      )}
    </PageHeader>
  )

  // ── First load ──
  if (!settings && settingsLoading) {
    return (
      <Page size="full">
        <div className="mx-auto max-w-7xl">
          {header}
          <OverviewSkeleton />
        </div>
      </Page>
    )
  }

  // ── Loading failed ──
  if (!settings) {
    return (
      <Page size="full">
        <div className="mx-auto max-w-7xl">
          {header}
          <div className="surface">
            <EmptyState
              icon={<AlertTriangle />}
              title={t('support.loadError')}
              action={<Button variant="secondary" onClick={() => teamId && loadSettings(teamId)}>{t('common.retry')}</Button>}
            />
            {settingsError && <ErrorDetails text={settingsError} />}
          </div>
        </div>
      </Page>
    )
  }

  return (
    <Page size="full">
      <div className={tab === 'cases' ? '' : 'mx-auto max-w-7xl'}>
        <div className={tab === 'cases' ? 'mx-auto max-w-7xl' : ''}>{header}</div>

        {!ready ? (
          <div className="surface">
            <EmptyState
              icon={<Headset />}
              title={t('support.setup.emptyTitle')}
              description={isAdmin ? t('support.setup.emptyAdmin') : t('support.setup.emptyUser')}
              action={isAdmin && (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button variant="secondary" icon={<FlaskConical />} loading={demoLoading} onClick={startDemo}>{t('support.setup.demo')}</Button>
                  <Button variant="primary" onClick={() => setWizardOpen(true)}>{t('support.setup.start')}</Button>
                </div>
              )}
            />
          </div>
        ) : (
          <div className="space-y-6">
            <Banners settings={settings} summary={summary} isAdmin={isAdmin} canWrite={canWrite} onRetry={refresh} retrying={syncing} onChanged={reloadAll} />
            {isReadOnly && <ReadOnlyBanner />}
            {tab === 'overview' && (
              overview ? (
                <OverviewTab overview={overview} canWrite={canWrite} myMemberId={user?.memberId} openCases={openCases} />
              ) : overviewError ? (
                <div className="surface">
                  <EmptyState
                    icon={<AlertTriangle />}
                    title={t('support.overview.loadError')}
                    action={<Button variant="secondary" onClick={() => loadOverview()}>{t('common.retry')}</Button>}
                  />
                </div>
              ) : <OverviewSkeleton />
            )}
            {tab === 'cases' && <CasesTab canWrite={canWrite} />}
            {tab === 'handover' && <TabPlaceholder tab={tab} />}
          </div>
        )}
      </div>

      {wizardOpen && <SetupWizard isOpen={wizardOpen} onClose={() => setWizardOpen(false)} settings={settings} />}
      {addOpen && <AddCaseDialog isOpen={addOpen} onClose={() => setAddOpen(false)} />}
    </Page>
  )
}

// ─── Header: duty line ────────────────────────────────────────────────────────

function DutyLine({ summary, canWrite }: { summary: SupportSummary; canWrite: boolean }) {
  const { t } = useTranslation()
  const loadOverview = useSupportStore((s) => s.loadOverview)
  const [busy, setBusy] = useState(false)
  const { duty, sync } = summary

  async function toggleDeputy(active: boolean) {
    setBusy(true)
    try {
      await supportApi.setDeputyActive(active)
      await loadOverview()
    } catch {
      toast.error(t('common.saveError'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <span className="mt-1 block space-y-1.5">
      <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-sm text-slate-500 dark:text-slate-400">
        {duty.current ? (
          <>
            <Avatar name={duty.current.name} color={duty.current.avatarColor} size="2xs" />
            <span className="font-medium text-slate-700 dark:text-slate-200">{duty.current.name}</span>
            <span>· {t('support.duty.until', { date: weekdayDate(duty.current.endDate) })}</span>
          </>
        ) : (
          <span>{t('support.duty.nobody')}</span>
        )}
        {duty.deputy && (
          <>
            <span>· {t('support.duty.deputy')}</span>
            <Avatar name={duty.deputy.name} color={duty.deputy.avatarColor} size="2xs" />
            <span className="text-slate-700 dark:text-slate-200">{duty.deputy.name}</span>
            {duty.deputy.mostlyAbsent && <span className="text-amber-600 dark:text-amber-400">({t('support.duty.mostlyAbsent')})</span>}
          </>
        )}
      </span>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
        {duty.deputy && (
          canWrite ? (
            <SupportSwitch
              variant="plain"
              checked={duty.deputyActive}
              onChange={(v) => void toggleDeputy(v)}
              disabled={busy}
              label={t('support.duty.deputyActive')}
            />
          ) : duty.deputyActive ? <span>{t('support.duty.deputyActive')}</span> : null
        )}
        {duty.deputy && <span aria-hidden>·</span>}
        <span className="inline-flex items-center gap-1" title={absolute(sync.lastSuccessAt)}>
          <RefreshCw className={`h-3 w-3 ${sync.running ? 'animate-spin' : ''}`} />
          {sync.lastSuccessAt
            ? t('support.header.syncedAt', { ago: ago(t, sync.lastSuccessAt), system: t(`support.system.${summary.system}`) })
            : t('support.header.neverSynced')}
        </span>
      </span>
    </span>
  )
}

// ─── Banners (UX spec §4, in this priority) ──────────────────────────────────

function Banners({ settings, summary, isAdmin, canWrite, onRetry, retrying, onChanged }: {
  settings: SupportSettingsResponse
  summary: SupportSummary | null
  isAdmin: boolean
  canWrite: boolean
  onRetry: () => void
  retrying: boolean
  onChanged: () => Promise<void>
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [detailsOpen, setDetailsOpen] = useState(false)
  const syncError = summary?.sync.error ? summary.sync : null
  const noDuty = summary && !summary.duty.current
  const isMock = settings.config.connection.kind === 'mock'
  const dryRun = !isMock && settings.config.connection.writeEnabled && settings.config.connection.dryRun

  return (
    <div className="space-y-3 empty:hidden">
      {syncError && (
        <div role="alert" className="rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <div className="flex flex-wrap items-center gap-3">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">
              {t('support.sync.error', { system: t(`support.system.${summary!.system}`), time: absolute(syncError.errorSince ?? syncError.lastRunAt) })}
            </span>
            <Button variant="ghost" size="xs" onClick={() => setDetailsOpen((o) => !o)} aria-expanded={detailsOpen}>{t('common.details')}</Button>
            {canWrite && <Button variant="secondary" size="xs" icon={<RefreshCw />} loading={retrying} onClick={onRetry}>{t('support.sync.retry')}</Button>}
          </div>
          {detailsOpen && <p className="mt-2 break-words pl-7 font-mono text-xs opacity-80">{syncError.error}</p>}
        </div>
      )}
      {noDuty && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <CalendarX2 className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">{t('support.noDuty')}</span>
          <Button variant="secondary" size="xs" onClick={() => navigate('/rotation')}>{t('support.planRotation')}</Button>
        </div>
      )}
      {isMock && <DemoBanner simulationAvailable={!!summary?.simulationAvailable} isAdmin={isAdmin} canWrite={canWrite} onChanged={onChanged} />}
      {dryRun && (
        <div role="status" className="flex items-center gap-3 rounded-xl bg-slate-100 px-3.5 py-2.5 text-sm text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
          <FlaskConical className="h-4 w-4 shrink-0 text-slate-500" />
          <span>{t('support.banner.dryRun')}</span>
        </div>
      )}
    </div>
  )
}

function DemoBanner({ simulationAvailable, isAdmin, canWrite, onChanged }: { simulationAvailable: boolean; isAdmin: boolean; canWrite: boolean; onChanged: () => Promise<void> }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [customOpen, setCustomOpen] = useState(false)
  const [custom, setCustom] = useState('')
  const [resetOpen, setResetOpen] = useState(false)
  const [busy, setBusy] = useState(false)

  async function run(scenario: string) {
    setBusy(true)
    try {
      await supportApi.simulate(scenario)
      await onChanged()
      toast.success(t('support.demo.applied'))
      setCustomOpen(false)
    } catch {
      toast.error(t('support.demo.failed'))
    } finally {
      setBusy(false)
    }
  }

  async function reset() {
    setBusy(true)
    try {
      await supportApi.resetDemo()
      await onChanged()
      toast.success(t('support.demo.resetDone'))
    } catch {
      toast.error(t('support.demo.failed'))
    } finally {
      setBusy(false)
      setResetOpen(false)
    }
  }

  return (
    <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-slate-100 px-3.5 py-2.5 text-sm text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
      <FlaskConical className="h-4 w-4 shrink-0 text-slate-500" />
      <span className="min-w-0 flex-1">{t('support.banner.demo')}</span>
      {simulationAvailable && canWrite && (
        <DropdownMenu
          width="w-72"
          trigger={(p) => <Button {...p} variant="ghost" size="xs" loading={busy} iconRight={<ChevronDown />}>{t('support.demo.event')}</Button>}
          items={[
            { type: 'label', label: t('support.demo.eventHint') },
            ...DEMO_SCENARIOS.map((s) => ({ label: t(`support.demo.scenario.${s.replace(/:.*/, '')}`, { arg: s.split(':')[1] ?? '' }), onClick: () => void run(s) })),
            { type: 'divider' as const },
            { label: t('support.demo.custom'), onClick: () => setCustomOpen(true) },
            isAdmin && { label: t('support.demo.reset'), icon: <RotateCcw />, onClick: () => setResetOpen(true) },
          ]}
        />
      )}
      {isAdmin && (
        <Button variant="ghost" size="xs" onClick={() => navigate('/support/settings')}>{t('support.banner.connectReal')}</Button>
      )}

      <Modal
        isOpen={customOpen}
        onClose={() => setCustomOpen(false)}
        title={t('support.demo.custom')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCustomOpen(false)}>{t('common.cancel')}</Button>
            <Button variant="primary" loading={busy} disabled={!custom.trim()} onClick={() => run(custom.trim())}>{t('support.demo.run')}</Button>
          </>
        }
      >
        <Field label={t('support.demo.scenarioLabel')} htmlFor="demo-scenario" hint={t('support.demo.scenarioHint')}>
          <input
            id="demo-scenario"
            className="form-input font-mono"
            value={custom}
            onChange={(e) => setCustom(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && custom.trim()) void run(custom.trim()) }}
            placeholder="status_change:12398:Open"
            autoFocus
          />
        </Field>
      </Modal>

      <ConfirmDialog
        isOpen={resetOpen}
        onClose={() => setResetOpen(false)}
        onConfirm={reset}
        title={t('support.demo.resetTitle')}
        message={t('support.demo.resetMessage')}
        confirmLabel={t('support.demo.reset')}
        variant="danger"
      />
    </div>
  )
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function OverviewSkeleton() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-20 w-full rounded-xl" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-xl" />)}
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-2 lg:col-span-2">
          {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-14 rounded-lg" />)}
        </div>
        <Skeleton className="h-48 rounded-xl" />
      </div>
    </div>
  )
}

/** Technical details stay folded away (never raw errors in the main text) */
function ErrorDetails({ text }: { text: string }) {
  const { t } = useTranslation()
  return (
    <details className="border-t border-slate-100 px-5 py-3 text-xs text-slate-500 dark:border-slate-800 dark:text-slate-400">
      <summary className="cursor-pointer select-none">{t('common.details')}</summary>
      <p className="mt-2 break-words font-mono">{text}</p>
    </details>
  )
}

/** Empty state of a tab until its content is built (handover: phase 3) */
function TabPlaceholder({ tab }: { tab: SupportTab }) {
  const { t } = useTranslation()
  const icon = { overview: <Inbox />, cases: <SquareKanban />, handover: <Handshake /> }[tab]
  return (
    <div className="surface">
      <EmptyState icon={icon} title={t(`support.empty.${tab}.title`)} description={t(`support.empty.${tab}.description`)} />
    </div>
  )
}
