import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plug, Users, Mail, Lock, Settings as SettingsIcon, Search, Bell, FileText, CalendarClock, Archive } from 'lucide-react'
import Page from '@/components/ui/Page'
import PageHeader from '@/components/ui/PageHeader'
import Card from '@/components/ui/Card'
import Button from '@/components/ui/Button'
import EmptyState from '@/components/ui/EmptyState'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import Skeleton from '@/components/ui/Skeleton'
import ReadOnlyBanner from '@/components/ui/ReadOnlyBanner'
import ConnectionSection from '@/components/support/settings/ConnectionSection'
import TeamMappingSection from '@/components/support/settings/TeamMappingSection'
import MailSection from '@/components/support/settings/MailSection'
import InquirySection from '@/components/support/settings/InquirySection'
import NotificationsSection from '@/components/support/settings/NotificationsSection'
import MeetingSection from '@/components/support/settings/MeetingSection'
import TemplatesSection from '@/components/support/settings/TemplatesSection'
import RetentionSection from '@/components/support/settings/RetentionSection'
import { useSettingsDraft } from '@/components/support/settings/draft'
import { useSupportStore } from '@/store/support'
import { useAuthStore } from '@/store/auth'
import { usePagePermission } from '@/hooks/usePagePermission'
import { useUnsavedChanges } from '@/hooks/useUnsavedChanges'
import { toast } from '@/store/toast'
import { ApiError } from '@/api/client'
import { formatDateShort } from '@/utils/date'

// Sections of phases 0–4 plus retention (SEC-15); checklists follow with their phase
const SECTIONS = [
  { id: 'connection', icon: Plug },
  { id: 'team', icon: Users },
  { id: 'inquiry', icon: Search },
  { id: 'mail', icon: Mail },
  { id: 'meeting', icon: CalendarClock },
  { id: 'notifications', icon: Bell },
  { id: 'retention', icon: Archive },
  { id: 'templates', icon: FileText },
] as const

export default function SupportSettingsPage() {
  const { t } = useTranslation()
  const teamId = useAuthStore((s) => s.currentTeamId)
  const { canWrite } = usePagePermission('support')
  const settings = useSupportStore((s) => s.settings)
  const loadSettings = useSupportStore((s) => s.loadSettings)
  const saveSettings = useSupportStore((s) => s.saveSettings)
  const { draft, update, applyPartial, dirty, reset } = useSettingsDraft(settings)
  const { isBlocked, confirmLeave, cancelLeave, guardedNavigate } = useUnsavedChanges(dirty)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (teamId) void loadSettings(teamId)
  }, [teamId, loadSettings])

  async function save() {
    if (!draft) return
    setSaving(true)
    try {
      const saved = await saveSettings(draft)
      toast.success(t('common.saved'))
      if (saved.secretsCleared?.includes('sdpToken')) toast.warning(t('support.settings.connection.tokenCleared'))
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined
      toast.error(
        code === 'admin_only' ? t('support.settings.errors.adminOnly')
          : code === 'invalid_base_url' ? t('support.settings.errors.invalidBaseUrl')
            : t('common.saveError'),
      )
    } finally {
      setSaving(false)
    }
  }

  const back = { onClick: () => guardedNavigate('/support'), label: t('support.title') }

  if (!canWrite) {
    return (
      <Page>
        <PageHeader back={back} icon={SettingsIcon} title={t('support.settings.title')} />
        <div className="surface">
          <EmptyState icon={<Lock />} title={t('support.settings.noPermission')} description={t('support.settings.noPermissionHint')} />
        </div>
      </Page>
    )
  }

  if (!settings || !draft) {
    return (
      <Page>
        <PageHeader back={back} icon={SettingsIcon} title={t('support.settings.title')} />
        <div className="space-y-4">
          <Skeleton className="h-48 w-full rounded-xl" />
          <Skeleton className="h-64 w-full rounded-xl" />
        </div>
      </Page>
    )
  }

  // Deny-by-default on the server (settings.ts TEAM_EDITABLE_PATHS is empty): only admins change settings,
  // team members with write access see them read-only and work on the cases.
  const readOnly = !settings.isAdmin
  const subtitle = settings.updatedAt
    ? t('support.settings.lastChanged', { name: settings.updatedBy ?? '–', date: formatDateShort(settings.updatedAt) })
    : t('support.settings.notSavedYet')

  return (
    <Page>
      <PageHeader
        back={back}
        icon={SettingsIcon}
        title={t('support.settings.title')}
        subtitle={subtitle}
        actions={readOnly ? undefined : (
          <>
            {dirty && <Button variant="secondary" size="sm" onClick={reset}>{t('support.settings.discard')}</Button>}
            <Button variant="primary" size="sm" loading={saving} disabled={!dirty} onClick={save}>{t('common.save')}</Button>
          </>
        )}
      />

      {readOnly && <ReadOnlyBanner className="mb-6" note={t('support.settings.adminOnlyNote')} />}

      <div className="grid gap-6 lg:grid-cols-[190px_minmax(0,1fr)]">
        <nav aria-label={t('support.settings.sectionsLabel')} className="hidden lg:block">
          <ul className="sticky top-6 space-y-0.5">
            {SECTIONS.map(({ id, icon: Icon }) => (
              <li key={id}>
                <button
                  type="button"
                  onClick={() => document.getElementById(`support-settings-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-sm font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-100"
                >
                  <Icon className="h-4 w-4 text-slate-400" />
                  {t(`support.settings.sections.${id}`)}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="space-y-6">
          {/* A disabled fieldset disables every control of the sections at once (read-only for non-admins) */}
          <fieldset disabled={readOnly} className="min-w-0 space-y-6">
            <div id="support-settings-connection" className="scroll-mt-6">
              <Card title={t('support.settings.sections.connection')} subtitle={t('support.settings.sectionHints.connection')} icon={<Plug />}>
                <ConnectionSection draft={draft} update={update} applyPartial={applyPartial} settings={settings}
                  onSecretStored={() => { if (teamId) void loadSettings(teamId) }} />
              </Card>
            </div>
            <div id="support-settings-team" className="scroll-mt-6">
              <Card title={t('support.settings.sections.team')} subtitle={t('support.settings.sectionHints.team')} icon={<Users />}>
                <TeamMappingSection draft={draft} update={update} disabled={readOnly} />
              </Card>
            </div>
            <div id="support-settings-inquiry" className="scroll-mt-6">
              <Card title={t('support.settings.sections.inquiry')} subtitle={t('support.settings.sectionHints.inquiry')} icon={<Search />}>
                <InquirySection draft={draft} update={update} isAdmin={settings.isAdmin} />
              </Card>
            </div>
            <div id="support-settings-mail" className="scroll-mt-6">
              <Card title={t('support.settings.sections.mail')} subtitle={t('support.settings.sectionHints.mail')} icon={<Mail />}>
                <MailSection draft={draft} update={update} disabled={readOnly} />
              </Card>
            </div>
            <div id="support-settings-meeting" className="scroll-mt-6">
              <Card title={t('support.settings.sections.meeting')} subtitle={t('support.settings.sectionHints.meeting')} icon={<CalendarClock />}>
                <MeetingSection draft={draft} update={update} />
              </Card>
            </div>
            <div id="support-settings-notifications" className="scroll-mt-6">
              <Card title={t('support.settings.sections.notifications')} subtitle={t('support.settings.sectionHints.notifications')} icon={<Bell />}>
                <NotificationsSection draft={draft} update={update} mailTransport={settings.mailTransport} />
              </Card>
            </div>
            <div id="support-settings-retention" className="scroll-mt-6">
              <Card title={t('support.settings.sections.retention')} subtitle={t('support.settings.sectionHints.retention')} icon={<Archive />}>
                <RetentionSection draft={draft} update={update} lastRun={settings.retentionRun} />
              </Card>
            </div>
          </fieldset>
          <div id="support-settings-templates" className="scroll-mt-6">
            <Card title={t('support.settings.sections.templates')} subtitle={t('support.settings.sectionHints.templates')} icon={<FileText />}>
              <TemplatesSection readOnly={readOnly} />
            </Card>
          </div>
        </div>
      </div>

      <ConfirmDialog
        isOpen={isBlocked}
        onClose={cancelLeave}
        onConfirm={confirmLeave}
        title={t('confirmDialog.unsavedTitle')}
        message={t('confirmDialog.unsavedMessage')}
        confirmLabel={t('confirmDialog.unsavedLeave')}
        variant="warning"
      />
    </Page>
  )
}
