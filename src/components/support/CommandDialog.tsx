// Dialog "Run command" (UX spec §9, Modal lg). Each row shows before → after.
// - Guided: every step in the support system has a deep link, a copy value and a "done" checkbox; the board
//   sends its own mails and applies the local effects after "All steps done".
// - Automatic (Phase 4, only when writing is enabled and the user may write): the board writes status,
//   assignment and field via the team account. The user can still pick "guided". Steps the system cannot do
//   automatically stay guided inside the command. In test mode the writes are only logged.
// - Conflict (409): the ticket changed since the preview → red hint + "Reload", no execution.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, ChevronDown, Copy, ExternalLink, FlaskConical, Info, Play, RefreshCw, XCircle } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import Button from '@/components/ui/Button'
import Badge from '@/components/ui/Badge'
import Field from '@/components/ui/Field'
import Skeleton from '@/components/ui/Skeleton'
import { ApiError, supportApi } from '@/api/client'
import { toast } from '@/store/toast'
import { MarkedText } from './ReplyDialog'
import { LANE_META } from './supportMeta'
import { absolute } from './supportFormat'
import type {
  SupportCaseListItem, SupportCommandConflict, SupportCommandId, SupportCommandMode, SupportCommandOverrides, SupportCommandPreview,
  SupportCommandResult, SupportCommandStep, SupportLane,
} from '@/types'

interface CommandDialogProps {
  caseId: string
  displayId: string
  commandId: SupportCommandId | null
  /** Current commitment of the case (prefills the commitment fields) */
  commitment?: { version: string; date?: string } | null
  onClose: () => void
  /** Case changed (result arrived) */
  onDone: (c: SupportCaseListItem) => void
  /** Proposed follow-up command, e.g. notify_hotfix → return_to_first_level */
  onNext: (id: SupportCommandId) => void
}

const isWrite = (s?: SupportCommandStep) => s?.kind === 'setField' || s?.kind === 'assign' || s?.kind === 'setStatus'

export default function CommandDialog({ caseId, displayId, commandId, commitment, onClose, onDone, onNext }: CommandDialogProps) {
  const { t } = useTranslation()
  const [preview, setPreview] = useState<SupportCommandPreview | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [confirmed, setConfirmed] = useState<string[]>([])
  const [bodies, setBodies] = useState<Record<string, string>>({})
  const [skip, setSkip] = useState<string[]>([])
  const [cmVersion, setCmVersion] = useState('')
  const [cmDate, setCmDate] = useState('')
  const [version, setVersion] = useState('')
  const [confirmPlaceholders, setConfirmPlaceholders] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<SupportCommandResult | null>(null)
  const [conflict, setConflict] = useState<SupportCommandConflict | null>(null)
  // Mode the user picked (undefined = the server's default: automatic when available)
  const [requestedMode, setRequestedMode] = useState<SupportCommandMode | undefined>(undefined)
  const modeRef = useRef<SupportCommandMode | undefined>(undefined)
  modeRef.current = requestedMode
  const timer = useRef<ReturnType<typeof setTimeout>>()
  // Read on open only: the case is reloaded after execution and must not reset the result view
  const commitmentRef = useRef(commitment)
  commitmentRef.current = commitment

  const overrides = useCallback((): SupportCommandOverrides => ({
    bodies,
    skip,
    ...(version.trim() ? { version: version.trim() } : {}),
    ...(cmVersion.trim() ? { commitment: { version: cmVersion.trim(), ...(cmDate ? { date: cmDate } : {}) } } : {}),
  }), [bodies, skip, version, cmVersion, cmDate])

  const load = useCallback(async (o: SupportCommandOverrides, mode?: SupportCommandMode) => {
    if (!commandId) return
    setLoadError(false)
    try {
      setPreview(await supportApi.commandPreview(caseId, commandId, o, mode ?? modeRef.current))
    } catch {
      setLoadError(true)
    }
  }, [caseId, commandId])

  useEffect(() => {
    if (!commandId) return
    setPreview(null)
    setResult(null)
    setConflict(null)
    setConfirmed([])
    setBodies({})
    setSkip([])
    setVersion('')
    setConfirmPlaceholders(false)
    setRequestedMode(undefined)
    modeRef.current = undefined
    const cm = commitmentRef.current
    setCmVersion(cm?.version ?? '')
    setCmDate(cm?.date ?? '')
    void load(cm?.version ? { commitment: { version: cm.version, date: cm.date } } : {})
  }, [commandId, load])

  // Values typed into the dialog change the mail texts → refresh the preview (debounced)
  function scheduleReload(next: SupportCommandOverrides) {
    clearTimeout(timer.current)
    timer.current = setTimeout(() => void load(next), 400)
  }
  useEffect(() => () => clearTimeout(timer.current), [])

  function switchMode(mode: SupportCommandMode) {
    setRequestedMode(mode)
    setConfirmed([])
    void load(overrides(), mode)
  }

  /** After a conflict: fresh preview; ticked manual steps stay ticked – they were done in the support system */
  function reload() {
    setConflict(null)
    void load(overrides())
  }

  async function execute() {
    if (!commandId || !preview) return
    setBusy(true)
    try {
      const r = await supportApi.commandExecute(caseId, commandId, {
        mode: preview.mode, expectedExternalUpdatedAt: preview.expectedExternalUpdatedAt,
        confirmedSteps: confirmed, overrides: overrides(), confirmPlaceholders,
      })
      setResult(r)
      onDone(r.case)
      toast.success(t(r.dryRun ? 'support.command.doneDryRun' : 'support.command.done'))
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined
      const data = err instanceof ApiError ? (err.data as Record<string, unknown> | undefined) : undefined
      if (code === 'conflict') {
        setConflict((data?.conflict as SupportCommandConflict | undefined) ?? { updatedAt: null })
        if (data?.case) onDone(data.case as SupportCaseListItem)
        return
      }
      if (code === 'step_failed') setResult(data as unknown as SupportCommandResult)
      if (code === 'mode_unavailable') void load(overrides())
      const minutes = Math.max(1, Math.ceil(Number(data?.retryAfterSec ?? 60) / 60))
      toast.error(t(`support.command.error.${code ?? 'failed'}`, { minutes, defaultValue: t('support.command.error.failed') }))
    } finally {
      setBusy(false)
    }
  }

  const active = (s: SupportCommandStep) => !(s.optional && skip.includes(s.key))
  const steps = preview?.steps ?? []
  const manual = steps.filter((s) => s.mode === 'manual' && active(s))
  const allConfirmed = manual.every((s) => confirmed.includes(s.key))
  const placeholders = steps.some((s) => active(s) && (s.mail?.missingPlaceholders.length ?? 0) > 0)
  const blocked = steps.find((s) => active(s) && s.mail?.blocked)
  const canRun = !!preview && !conflict && preview.unmet.length === 0 && allConfirmed && !blocked && (!placeholders || confirmPlaceholders)
  const title = commandId ? `${t(`support.command.name.${commandId}`)} · #${displayId}` : ''
  const api = preview?.mode === 'api'
  const touchesSystem = steps.some((s) => s.mode === 'api' || s.mode === 'manual')

  const footer = result ? (
    <>
      {result.next && <Button variant="secondary" onClick={() => onNext(result.next!)}>{t('support.command.continueWith', { name: t(`support.command.name.${result.next}`) })}</Button>}
      <Button variant="primary" onClick={onClose}>{t('common.close')}</Button>
    </>
  ) : (
    <>
      <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
      <Button variant="primary" icon={<Play />} loading={busy} disabled={!canRun} onClick={execute}>
        {api ? t(preview?.dryRun ? 'support.command.executeDryRun' : 'support.command.execute') : manual.length > 0 ? t('support.command.allDone') : t('support.command.execute')}
      </Button>
    </>
  )

  return (
    <Modal isOpen={!!commandId} onClose={onClose} title={title} size="lg" footer={footer}>
      {loadError ? (
        <div className="flex items-center gap-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span className="flex-1">{t('support.command.loadError')}</span>
          <Button size="xs" variant="secondary" onClick={() => void load(overrides())}>{t('common.retry')}</Button>
        </div>
      ) : !preview ? (
        <div className="space-y-2"><Skeleton className="h-8" /><Skeleton className="h-14" /><Skeleton className="h-14" /><Skeleton className="h-14" /></div>
      ) : result ? (
        <ResultView result={result} steps={steps} />
      ) : (
        <div className="space-y-4">
          {touchesSystem && (preview.apiAvailable ? (
            <div className="space-y-2">
              <div role="radiogroup" aria-label={t('support.command.modeLabel')}
                className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg bg-slate-50 px-3 py-2 text-sm dark:bg-slate-800/60">
                <span className="text-xs font-medium text-slate-500 dark:text-slate-400">{t('support.command.modeLabel')}</span>
                {(['api', 'manual'] as const).map((m) => (
                  <label key={m} className="flex cursor-pointer items-center gap-1.5 text-slate-700 dark:text-slate-200">
                    <input type="radio" name="cmd-mode" checked={preview.mode === m} onChange={() => switchMode(m)} />
                    {t(m === 'api' ? 'support.command.modeApi' : 'support.command.modeManual')}
                  </label>
                ))}
                {api && !preview.stale && preview.expectedExternalUpdatedAt && !conflict && (
                  <span className="ml-auto inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {t('support.command.unchangedSince', { time: absolute(preview.expectedExternalUpdatedAt) })}
                  </span>
                )}
              </div>
              {api && preview.dryRun && (
                <p className="flex items-start gap-2 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
                  <FlaskConical className="mt-px h-3.5 w-3.5 shrink-0" />
                  {t('support.command.dryRunHint')}
                </p>
              )}
              {!api && <p className="text-xs text-slate-500 dark:text-slate-400">{t('support.command.modeManualHint')}</p>}
              {preview.stale && <p className="text-xs text-amber-700 dark:text-amber-300">{t('support.command.stale')}</p>}
            </div>
          ) : (
            <p className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
              <Info className="mt-px h-3.5 w-3.5 shrink-0" />
              <span>
                <strong className="font-medium">{t('support.command.modeGuided')}</strong>{' – '}
                {t(`support.command.reason.${preview.reasonIfManual ?? 'not_supported'}`)}
                {preview.stale && ` ${t('support.command.stale')}`}
              </span>
            </p>
          ))}

          {conflict && (
            <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span className="min-w-0 flex-1">
                {t('support.command.conflict', {
                  details: [conflict.updatedAt ? absolute(conflict.updatedAt) : null, conflict.status, conflict.technicianName].filter(Boolean).join(', ') || '–',
                })}
              </span>
              <Button size="xs" variant="secondary" icon={<RefreshCw />} onClick={reload}>{t('support.command.reload')}</Button>
            </div>
          )}

          {preview.unmet.length > 0 && (
            <p className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              {preview.unmet.map((u) => t(`support.command.unmet.${u}`)).join(' ')}
            </p>
          )}

          {(preview.usesCommitment || steps.some((s) => s.kind === 'setField')) && (
            <div className="flex flex-wrap items-end gap-3">
              {preview.usesCommitment && (
                <>
                  <Field label={t('support.commitment.version')} htmlFor="cmd-cm-version">
                    <input id="cmd-cm-version" className="form-input w-28" value={cmVersion} maxLength={60}
                      onChange={(e) => { setCmVersion(e.target.value); scheduleReload({ ...overrides(), commitment: e.target.value.trim() ? { version: e.target.value.trim(), date: cmDate || undefined } : undefined }) }} />
                  </Field>
                  <Field label={t('support.commitment.date')} htmlFor="cmd-cm-date">
                    <input id="cmd-cm-date" type="date" className="form-input" value={cmDate}
                      onChange={(e) => { setCmDate(e.target.value); if (cmVersion.trim()) scheduleReload({ ...overrides(), commitment: { version: cmVersion.trim(), date: e.target.value || undefined } }) }} />
                  </Field>
                </>
              )}
              {steps.some((s) => s.kind === 'setField') && (
                <Field label={t('support.command.fixedInVersion')} htmlFor="cmd-version" hint={t('support.command.fixedInVersionHint')}>
                  <input id="cmd-version" className="form-input w-32" value={version} maxLength={60} placeholder={steps.find((s) => s.kind === 'setField')?.after}
                    onChange={(e) => { setVersion(e.target.value); scheduleReload({ ...overrides(), version: e.target.value }) }} />
                </Field>
              )}
            </div>
          )}

          <ol className="divide-y divide-slate-100 rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
            {steps.map((s, i) => (
              <StepRow
                key={s.key}
                index={i + 1}
                step={s}
                dryRun={preview.dryRun}
                active={active(s)}
                confirmed={confirmed.includes(s.key)}
                body={bodies[s.key]}
                onConfirm={(v) => setConfirmed((c) => (v ? [...c, s.key] : c.filter((x) => x !== s.key)))}
                onSkip={(v) => setSkip((sk) => (v ? [...sk, s.key] : sk.filter((x) => x !== s.key)))}
                onBody={(text) => { const next = { ...bodies, [s.key]: text }; setBodies(next); scheduleReload({ ...overrides(), bodies: next }) }}
              />
            ))}
          </ol>

          {blocked && (
            <p className="text-sm text-red-700 dark:text-red-300">{t(`support.command.blocked.${blocked.mail?.blocked}`)}</p>
          )}
          {placeholders && (
            <label className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-500/10 dark:text-red-200">
              <input type="checkbox" className="mt-0.5" checked={confirmPlaceholders} onChange={(e) => setConfirmPlaceholders(e.target.checked)} />
              {t('support.command.placeholdersConfirm')}
            </label>
          )}
          {!allConfirmed && manual.length > 0 && (
            <p className="text-xs text-slate-500 dark:text-slate-400">{t('support.command.confirmHint', { count: manual.length - manual.filter((s) => confirmed.includes(s.key)).length })}</p>
          )}
        </div>
      )}
    </Modal>
  )
}

type TFn = ReturnType<typeof useTranslation>['t']

function stepLabel(t: TFn, s?: SupportCommandStep): string {
  if (!s) return ''
  switch (s.kind) {
    case 'setField': return t('support.command.step.setField')
    case 'assign': return t('support.command.step.assign')
    case 'setStatus': return t('support.command.step.setStatus')
    case 'mail': return t('support.command.step.mail', { to: s.mail?.to.join(', ') || '–', template: t(`support.templates.${s.params.template}`) })
    case 'local':
      if (s.params.lane) return t('support.command.step.lane', { lane: t(LANE_META[s.params.lane as SupportLane].labelKey) })
      if (s.params.acute) return t('support.command.step.acute')
      return t('support.command.step.local')
  }
}

/** Result per step (✓/✗/test mode/unclear) and, after automatic writes, the reloaded ticket */
function ResultView({ result, steps }: { result: SupportCommandResult; steps: SupportCommandStep[] }) {
  const { t } = useTranslation()
  const failed = result.results.some((r) => !r.ok)
  const wroteSomething = result.results.some((r) => r.status === 'sent' && isWrite(steps.find((s) => s.key === r.key)))
  return (
    <div className="space-y-3">
      <ul className="space-y-1.5">
        {result.results.map((r) => {
          const step = steps.find((s) => s.key === r.key)
          const status = r.status === 'sent' && isWrite(step) ? 'written' : r.status
          const icon = r.status === 'unclear'
            ? <AlertTriangle className="h-4 w-4 shrink-0 text-amber-500" />
            : !r.ok ? <XCircle className="h-4 w-4 shrink-0 text-red-500" />
              : r.status === 'dry_run' ? <FlaskConical className="h-4 w-4 shrink-0 text-slate-500" />
                : <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
          return (
            <li key={r.key} className="flex items-center gap-2 text-sm">
              {icon}
              <span className="text-slate-800 dark:text-slate-200">{stepLabel(t, step)}</span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {r.skipped ? t('support.command.skipped')
                  : r.error ? t(`support.command.error.${r.error}`, { defaultValue: t('support.command.error.error') })
                    : status ? t(`support.command.status.${status}`, { defaultValue: '' }) : ''}
              </span>
            </li>
          )
        })}
      </ul>
      {result.mode === 'api' && result.verified && !failed && (
        <p className="text-xs text-slate-600 dark:text-slate-300">
          {t('support.command.verifiedAfter', { status: result.case.externalStatus ?? '–', technician: result.case.technicianName ?? result.case.groupName ?? '–' })}
        </p>
      )}
      {result.dryRun && (
        <p className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300">
          <FlaskConical className="mt-px h-3.5 w-3.5 shrink-0" />{t('support.command.dryRunResult')}
        </p>
      )}
      {failed && wroteSomething && <p className="text-xs text-amber-700 dark:text-amber-300">{t('support.command.partialHint')}</p>}
      <p className="text-xs text-slate-500 dark:text-slate-400">{t('support.command.resultLane', { lane: t(LANE_META[result.case.lane].labelKey) })}</p>
    </div>
  )
}

function StepRow({ index, step, dryRun, active, confirmed, body, onConfirm, onSkip, onBody }: {
  index: number; step: SupportCommandStep; dryRun: boolean; active: boolean; confirmed: boolean; body?: string
  onConfirm: (v: boolean) => void; onSkip: (v: boolean) => void; onBody: (text: string) => void
}) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)
  // In test mode the automatic steps are not done – link and copy value help to do them by hand
  const handHelp = step.mode === 'manual' || (step.mode === 'api' && dryRun)

  async function copy() {
    try {
      await navigator.clipboard.writeText(step.copyValue ?? '')
      toast.success(t('support.reply.copied'))
    } catch {
      toast.error(t('support.header.copyFailed'))
    }
  }

  const badge = step.mode === 'api'
    ? <Badge size="sm" variant={dryRun ? 'default' : 'success'} label={t(dryRun ? 'support.command.mode.apiDryRun' : 'support.command.mode.api')} />
    : <Badge size="sm" variant={step.mode === 'manual' ? 'warning' : step.mode === 'board' ? 'indigo' : 'default'} label={t(`support.command.mode.${step.mode}`)} />

  return (
    <li className={`px-3 py-2.5 ${active ? '' : 'opacity-60'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">{index}</span>
        <span className="min-w-0 flex-1 text-sm text-slate-800 dark:text-slate-200">{stepLabel(t, step)}</span>
        {badge}
      </div>
      {(step.before !== undefined || step.after) && step.kind !== 'mail' && (
        <div className="ml-7 mt-1 flex flex-wrap items-center gap-1.5 text-xs">
          {step.before !== undefined && <span className="text-slate-500 dark:text-slate-400">{step.kind === 'local' && step.before ? t(LANE_META[step.before as SupportLane].labelKey) : step.before}</span>}
          {step.before !== undefined && <span className="text-slate-400">→</span>}
          <span className="font-medium text-slate-800 dark:text-slate-200">{step.kind === 'local' && step.after ? t(LANE_META[step.after as SupportLane].labelKey) : step.after}</span>
        </div>
      )}
      {step.manualReason && (
        <p className="ml-7 mt-1 text-xs text-amber-700 dark:text-amber-300">{t(`support.command.manualReason.${step.manualReason}`)}</p>
      )}
      {step.mail && (
        <div className="ml-7 mt-1 space-y-1.5">
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">{t(`support.reply.channel.${step.mail.channel}`)} · {step.mail.subject}</p>
          <button type="button" onClick={() => setEditing((v) => !v)} aria-expanded={editing}
            className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
            <ChevronDown className={`h-3 w-3 transition-transform ${editing ? 'rotate-180' : ''}`} />
            {t('support.command.editMail')}
          </button>
          {editing ? (
            <textarea rows={8} className="form-textarea font-mono text-xs" value={body ?? step.mail.body} onChange={(e) => onBody(e.target.value)} aria-label={t('support.reply.body')} />
          ) : step.mail.missingPlaceholders.length > 0 && (
            <p className="line-clamp-3 whitespace-pre-wrap text-xs text-slate-600 dark:text-slate-300"><MarkedText text={step.mail.body} /></p>
          )}
        </div>
      )}
      <div className="ml-7 mt-1.5 flex flex-wrap items-center gap-2">
        {handHelp && step.deepLink && (
          <Button size="xs" variant="secondary" icon={<ExternalLink />} onClick={() => window.open(step.deepLink, '_blank', 'noopener')}>{t('support.case.openInSdp')}</Button>
        )}
        {handHelp && step.copyValue && (
          <Button size="xs" variant="ghost" icon={<Copy />} onClick={copy}>{step.kind === 'mail' ? t('support.reply.copyText') : t('support.command.copyValue')}</Button>
        )}
        {step.optional && (
          <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
            <input type="checkbox" checked={active} onChange={(e) => onSkip(!e.target.checked)} />{t('support.command.includeOptional')}
          </label>
        )}
        {step.mode === 'manual' && active && (
          <label className="ml-auto flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200">
            <input type="checkbox" checked={confirmed} onChange={(e) => onConfirm(e.target.checked)} />{t('support.command.stepDone')}
          </label>
        )}
      </div>
    </li>
  )
}
