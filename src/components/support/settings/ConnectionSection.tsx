import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock, Plug, FlaskConical, ShieldCheck, AlertTriangle } from 'lucide-react'
import Field from '@/components/ui/Field'
import Select from '@/components/ui/Select'
import Button from '@/components/ui/Button'
import { supportApi, ApiError } from '@/api/client'
import { toast } from '@/store/toast'
import SupportSwitch from '../SupportSwitch'
import SecretField from './SecretField'
import ConnectionTestResult from './ConnectionTestResult'
import type { DraftUpdate } from './draft'
import type { DeepPartial, SupportConnectionTestResult, SupportSettingsResponse, SupportTeamSettings } from '@/types'

interface ConnectionSectionProps {
  draft: SupportTeamSettings
  update: DraftUpdate
  applyPartial: (p: DeepPartial<SupportTeamSettings>) => void
  settings: SupportSettingsResponse
  /** Reloads the masked secrets after a token was stored */
  onSecretStored: () => void
}

/** Where the token is sent – same rule as secretTarget() on the server ('' = nowhere yet) */
function tokenTarget(c: SupportTeamSettings['connection']): string {
  const url = c.baseUrl.replace(/\/+$/, '')
  return c.kind === 'mock' || !url ? '' : `${c.kind}|${url}`
}

/**
 * System, base URL, token, "test connection" and the write switches.
 * Only admins may change this section: the base URL decides where the authtoken is sent.
 */
export default function ConnectionSection({ draft, update, applyPartial, settings, onSecretStored }: ConnectionSectionProps) {
  const { t } = useTranslation()
  const [testing, setTesting] = useState(false)
  const [result, setResult] = useState<SupportConnectionTestResult | null>(null)
  const isAdmin = settings.isAdmin
  const c = draft.connection
  // The stored token is bound to the saved address: changing it removes the token on save (SEC-08)
  const savedTarget = tokenTarget(settings.config.connection)
  const tokenWillReset = settings.secrets.sdpToken.set && savedTarget !== '' && savedTarget !== tokenTarget(c)

  function changeKind(kind: SupportTeamSettings['connection']['kind']) {
    setResult(null)
    if (kind === 'mock') {
      // Demo data only make sense with the fictional team mapping – fill it in visibly
      applyPartial(settings.presets.demo)
      toast.info(t('support.settings.connection.demoApplied'))
    } else {
      update((d) => { d.connection.kind = kind; d.azure.mock = false })
    }
  }

  async function test() {
    setTesting(true)
    setResult(null)
    try {
      setResult(await supportApi.testConnection(draft))
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined
      toast.error(code === 'throttled' ? t('support.settings.test.throttled') : code === 'admin_only' ? t('support.settings.errors.adminOnly') : t('support.settings.test.error'))
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="space-y-5">
      {!isAdmin && (
        <p className="flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
          <Lock className="h-3.5 w-3.5 shrink-0" />
          {t('support.settings.connection.adminOnly')}
        </p>
      )}

      <Field label={t('support.settings.connection.system')} htmlFor="sc-kind">
        <Select id="sc-kind" value={c.kind} disabled={!isAdmin} onChange={(e) => changeKind(e.target.value as typeof c.kind)}>
          <option value="servicedeskplus">ServiceDesk Plus</option>
          <option value="mock">{t('support.settings.connection.kindMock')}</option>
        </Select>
      </Field>

      {tokenWillReset && (
        <p className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {t('support.settings.connection.tokenWillReset')}
        </p>
      )}

      {c.kind === 'mock' ? (
        <>
          <p className="flex items-start gap-2 rounded-lg bg-slate-100 px-3 py-2 text-sm text-slate-600 dark:bg-slate-800/70 dark:text-slate-300">
            <FlaskConical className="mt-0.5 h-4 w-4 shrink-0" />
            {t('support.settings.connection.mockHint')}
          </p>
          <Field label={t('support.settings.connection.dataset')} htmlFor="sc-dataset" hint={t(`support.settings.connection.datasetHint.${c.mockDataset}`)}>
            <Select id="sc-dataset" value={c.mockDataset} disabled={!isAdmin}
              onChange={(e) => update((d) => { d.connection.mockDataset = e.target.value as typeof c.mockDataset })}>
              <option value="extended">{t('support.settings.connection.datasetExtended')}</option>
              <option value="spec">{t('support.settings.connection.datasetSpec')}</option>
            </Select>
          </Field>
        </>
      ) : (
        <>
          <Field label={t('support.settings.connection.baseUrl')} htmlFor="sc-url" hint={t('support.settings.connection.baseUrlHint')}>
            <input id="sc-url" className="form-input" disabled={!isAdmin} value={c.baseUrl} placeholder="https://servicedesk.firma.local"
              onChange={(e) => update((d) => { d.connection.baseUrl = e.target.value.trim() })} />
          </Field>
          <Field label={t('support.settings.connection.token')} hint={t('support.settings.connection.tokenHint')}>
            <SecretField kind="sdpToken" secret={settings.secrets.sdpToken} isAdmin={isAdmin} keyConfigured={settings.secretKeyConfigured} onStored={onSecretStored} locked={tokenWillReset} />
          </Field>
          <Field label={t('support.settings.connection.urlPattern')} htmlFor="sc-pattern" hint={t('support.settings.connection.urlPatternHint')}>
            <input id="sc-pattern" className="form-input font-mono text-xs" disabled={!isAdmin} value={c.requestUrlPattern}
              onChange={(e) => update((d) => { d.connection.requestUrlPattern = e.target.value })} />
          </Field>
        </>
      )}

      <div className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" icon={<Plug />} loading={testing} onClick={test}>{t('support.settings.test.button')}</Button>
          <span className="text-xs text-slate-500 dark:text-slate-400">{t('support.settings.test.hint')}</span>
        </div>
        {result && <ConnectionTestResult result={result} />}
      </div>

      <WriteActions draft={draft} update={update} isAdmin={isAdmin} writeAllowedForMe={settings.writeAllowedForMe} />
    </div>
  )
}

/**
 * Switches "write actions active" and "test mode" (Phase 4) with the guard rails explained.
 * Part of the connection (admin only), because they decide what the board does with the team account.
 */
function WriteActions({ draft, update, isAdmin, writeAllowedForMe }: { draft: SupportTeamSettings; update: DraftUpdate; isAdmin: boolean; writeAllowedForMe: boolean }) {
  const { t } = useTranslation()
  const c = draft.connection
  const k = 'support.settings.connection.write'
  return (
    <div className="space-y-3 border-t border-slate-100 pt-4 dark:border-slate-800">
      <div>
        <h3 className="text-sm font-semibold text-slate-800 dark:text-slate-200">{t(`${k}.title`)}</h3>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{t(`${k}.intro`)}</p>
      </div>
      <SupportSwitch checked={c.writeEnabled} disabled={!isAdmin} label={t(`${k}.enabled`)} hint={t(`${k}.enabledHint`)}
        onChange={(v) => update((d) => { d.connection.writeEnabled = v })} />
      <SupportSwitch checked={c.dryRun} disabled={!isAdmin || !c.writeEnabled} label={t(`${k}.dryRun`)} hint={t(`${k}.dryRunHint`)}
        onChange={(v) => update((d) => { d.connection.dryRun = v })} />
      <div className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
        <ShieldCheck className="mt-px h-3.5 w-3.5 shrink-0" />
        <div className="space-y-1">
          <p>{t(`${k}.guardrails`)}</p>
          <p>{t(`${k}.recommendation`)}</p>
          {c.writeEnabled && !writeAllowedForMe && <p className="text-amber-700 dark:text-amber-300">{t(`${k}.noPermissionForMe`)}</p>}
        </div>
      </div>
    </div>
  )
}
