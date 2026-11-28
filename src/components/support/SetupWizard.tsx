import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Headset, Check } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import Button from '@/components/ui/Button'
import { toast } from '@/store/toast'
import { useSupportStore } from '@/store/support'
import { useAuthStore } from '@/store/auth'
import { ApiError } from '@/api/client'
import ConnectionSection from './settings/ConnectionSection'
import TeamMappingSection from './settings/TeamMappingSection'
import MailSection from './settings/MailSection'
import { useSettingsDraft } from './settings/draft'
import type { SupportSettingsResponse } from '@/types'

const STEPS = ['connection', 'team', 'mail'] as const
type Step = typeof STEPS[number]

interface SetupWizardProps {
  isOpen: boolean
  onClose: () => void
  settings: SupportSettingsResponse
}

/** First-time setup in three steps (connection → team mapping → mail). Saved once at the end. */
export default function SetupWizard({ isOpen, onClose, settings }: SetupWizardProps) {
  const { t } = useTranslation()
  const teamId = useAuthStore((s) => s.currentTeamId)
  const saveSettings = useSupportStore((s) => s.saveSettings)
  const loadSettings = useSupportStore((s) => s.loadSettings)
  const { draft, update, applyPartial } = useSettingsDraft(settings)
  const [step, setStep] = useState<Step>('connection')
  const [saving, setSaving] = useState(false)
  const idx = STEPS.indexOf(step)

  async function finish() {
    if (!draft) return
    setSaving(true)
    try {
      const saved = await saveSettings(draft)
      if (saved.configured) toast.success(t('support.setup.done'))
      else toast.warning(t('support.setup.savedIncomplete'))
      if (saved.secretsCleared?.includes('sdpToken')) toast.warning(t('support.settings.connection.tokenCleared'))
      onClose()
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined
      toast.error(code === 'invalid_base_url' ? t('support.settings.errors.invalidBaseUrl') : t('common.saveError'))
    } finally {
      setSaving(false)
    }
  }

  if (!draft) return null

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="lg"
      icon={<Headset />}
      title={t('support.setup.title')}
      description={t('support.setup.description')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} className="mr-auto">{t('support.setup.later')}</Button>
          {idx > 0 && <Button variant="secondary" onClick={() => setStep(STEPS[idx - 1])}>{t('common.back')}</Button>}
          {idx < STEPS.length - 1
            ? <Button variant="primary" onClick={() => setStep(STEPS[idx + 1])}>{t('support.setup.next')}</Button>
            : <Button variant="primary" icon={<Check />} loading={saving} onClick={finish}>{t('support.setup.finish')}</Button>}
        </>
      }
    >
      <ol className="mb-5 flex flex-wrap items-center gap-2 text-xs font-medium" aria-label={t('support.setup.steps')}>
        {STEPS.map((s, i) => (
          <li key={s} className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setStep(s)}
              aria-current={s === step ? 'step' : undefined}
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 transition-colors ${
                s === step
                  ? 'bg-indigo-50 text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300'
                  : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
              }`}
            >
              <span className={`flex h-4 w-4 items-center justify-center rounded-full text-2xs ${
                i < idx ? 'bg-emerald-500 text-white' : s === step ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-600 dark:bg-slate-700 dark:text-slate-300'
              }`}>
                {i < idx ? <Check className="h-2.5 w-2.5" /> : i + 1}
              </span>
              {t(`support.settings.sections.${s}`)}
            </button>
            {i < STEPS.length - 1 && <span className="text-slate-300 dark:text-slate-600" aria-hidden>›</span>}
          </li>
        ))}
      </ol>

      {step === 'connection' && (
        <ConnectionSection draft={draft} update={update} applyPartial={applyPartial} settings={settings}
          onSecretStored={() => { if (teamId) void loadSettings(teamId) }} />
      )}
      {step === 'team' && <TeamMappingSection draft={draft} update={update} />}
      {step === 'mail' && <MailSection draft={draft} update={update} />}
    </Modal>
  )
}
