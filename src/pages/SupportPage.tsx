import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import {
  Headset, Settings, Link2, LayoutDashboard, SquareKanban, Presentation, Handshake, Rocket, FlaskConical, Inbox, AlertTriangle,
} from 'lucide-react'
import Page from '@/components/ui/Page'
import PageHeader from '@/components/ui/PageHeader'
import Tabs from '@/components/ui/Tabs'
import Button from '@/components/ui/Button'
import IconButton from '@/components/ui/IconButton'
import EmptyState from '@/components/ui/EmptyState'
import ReadOnlyBanner from '@/components/ui/ReadOnlyBanner'
import Skeleton from '@/components/ui/Skeleton'
import SetupWizard from '@/components/support/SetupWizard'
import { useSupportStore } from '@/store/support'
import { useAuthStore } from '@/store/auth'
import { usePagePermission } from '@/hooks/usePagePermission'
import { toast } from '@/store/toast'
import type { SupportSettingsResponse } from '@/types'

const TABS = ['overview', 'cases', 'meeting', 'handover', 'releases'] as const
type SupportTab = typeof TABS[number]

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
  const { canWrite, isReadOnly } = usePagePermission('support')
  const settings = useSupportStore((s) => s.settings)
  const settingsLoading = useSupportStore((s) => s.settingsLoading)
  const settingsError = useSupportStore((s) => s.settingsError)
  const loadSettings = useSupportStore((s) => s.loadSettings)
  const applyDemo = useSupportStore((s) => s.applyDemo)
  const [params, setParams] = useSearchParams()
  const [wizardOpen, setWizardOpen] = useState(false)
  const [demoLoading, setDemoLoading] = useState(false)

  const tabParam = params.get('tab') as SupportTab | null
  const tab: SupportTab = tabParam && TABS.includes(tabParam) ? tabParam : 'overview'

  useEffect(() => {
    if (teamId) void loadSettings(teamId)
  }, [teamId, loadSettings])

  function setTab(v: SupportTab) {
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      if (v === 'overview') next.delete('tab')
      else next.set('tab', v)
      return next
    }, { replace: true })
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

  const ready = !!settings && settings.configured
  const isAdmin = !!settings?.isAdmin

  const header = (
    <PageHeader
      icon={Headset}
      title={t('support.title')}
      subtitle={ready ? systemLabel(settings, t) : t('support.subtitle')}
      actions={
        <>
          <Button variant="secondary" size="sm" icon={<Link2 />} onClick={copyDutyLink} title={t('support.header.dutyLinkHint')}>
            {t('support.header.dutyLink')}
          </Button>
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
            { value: 'cases',    label: t('support.tabs.cases'),    icon: SquareKanban },
            { value: 'meeting',  label: t('support.tabs.meeting'),  icon: Presentation },
            { value: 'handover', label: t('support.tabs.handover'), icon: Handshake },
            { value: 'releases', label: t('support.tabs.releases'), icon: Rocket },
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
          <Skeleton className="h-20 w-full rounded-xl" />
          <div className="mt-4 grid grid-cols-4 gap-4">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24 rounded-xl" />)}
          </div>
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
              description={settingsError ?? undefined}
              action={<Button variant="secondary" onClick={() => teamId && loadSettings(teamId)}>{t('common.retry')}</Button>}
            />
          </div>
        </div>
      </Page>
    )
  }

  return (
    <Page size="full">
      <div className="mx-auto max-w-7xl">
        {header}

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
            {settings.config.connection.kind === 'mock' && (
              <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-slate-100 px-3.5 py-2.5 text-sm text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                <FlaskConical className="h-4 w-4 shrink-0 text-slate-500" />
                <span className="min-w-0 flex-1">{t('support.banner.demo')}</span>
                {isAdmin && (
                  <Button variant="ghost" size="xs" onClick={() => navigate('/support/settings')}>{t('support.banner.connectReal')}</Button>
                )}
              </div>
            )}
            {isReadOnly && <ReadOnlyBanner />}
            <TabPlaceholder tab={tab} />
          </div>
        )}
      </div>

      {wizardOpen && <SetupWizard isOpen={wizardOpen} onClose={() => setWizardOpen(false)} settings={settings} />}
    </Page>
  )
}

/** Empty states of the tabs until their content is built (phases 1–3) */
function TabPlaceholder({ tab }: { tab: SupportTab }) {
  const { t } = useTranslation()
  const icon = { overview: <Inbox />, cases: <SquareKanban />, meeting: <Presentation />, handover: <Handshake />, releases: <Rocket /> }[tab]
  return (
    <div className="surface">
      <EmptyState icon={icon} title={t(`support.empty.${tab}.title`)} description={t(`support.empty.${tab}.description`)} />
    </div>
  )
}
