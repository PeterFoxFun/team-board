// Dialog "Run command" (UX spec §9, Modal lg). Phase 2 = guided mode: every step in the support system
// has a deep link, a copy value and an "done" checkbox; the board sends its own mails and applies the
// local effects after "All steps done". Each row shows before → after.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, CheckCircle2, ChevronDown, Copy, ExternalLink, Info, Play, XCircle } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import Button from '@/components/ui/Button'
import Badge from '@/components/ui/Badge'
import Field from '@/components/ui/Field'
import Skeleton from '@/components/ui/Skeleton'
import { ApiError, supportApi } from '@/api/client'
import { toast } from '@/store/toast'
import { MarkedText } from './ReplyDialog'
import { LANE_META } from './supportMeta'
import type { SupportCaseListItem, SupportCommandId, SupportCommandOverrides, SupportCommandPreview, SupportCommandResult, SupportCommandStep, SupportLane } from '@/types'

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

  const load = useCallback(async (o: SupportCommandOverrides) => {
    if (!commandId) return
    setLoadError(false)
    try {
      setPreview(await supportApi.commandPreview(caseId, commandId, o))
    } catch {
      setLoadError(true)
    }
  }, [caseId, commandId])

  useEffect(() => {
    if (!commandId) return
    setPreview(null)
    setResult(null)
    setConfirmed([])
    setBodies({})
    setSkip([])
    setVersion('')
    setConfirmPlaceholders(false)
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

  async function execute() {
    if (!commandId) return
    setBusy(true)
    try {
      const r = await supportApi.commandExecute(caseId, commandId, { confirmedSteps: confirmed, overrides: overrides(), confirmPlaceholders })
      setResult(r)
      onDone(r.case)
      toast.success(t('support.command.done'))
    } catch (err) {
      const code = err instanceof ApiError ? err.code : undefined
      if (err instanceof ApiError && code === 'step_failed') setResult(err.data as SupportCommandResult)
      toast.error(t(`support.command.error.${code ?? 'failed'}`, { defaultValue: t('support.command.error.failed') }))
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
  const canRun = !!preview && preview.unmet.length === 0 && allConfirmed && !blocked && (!placeholders || confirmPlaceholders)
  const title = commandId ? `${t(`support.command.name.${commandId}`)} · #${displayId}` : ''

  const footer = result ? (
    <>
      {result.next && <Button variant="secondary" onClick={() => onNext(result.next!)}>{t('support.command.continueWith', { name: t(`support.command.name.${result.next}`) })}</Button>}
      <Button variant="primary" onClick={onClose}>{t('common.close')}</Button>
    </>
  ) : (
    <>
      <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
      <Button variant="primary" icon={<Play />} loading={busy} disabled={!canRun} onClick={execute}>
        {manual.length > 0 ? t('support.command.allDone') : t('support.command.execute')}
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
        <ul className="space-y-1.5">
          {result.results.map((r) => (
            <li key={r.key} className="flex items-center gap-2 text-sm">
              {r.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-500" /> : <XCircle className="h-4 w-4 text-red-500" />}
              <span className="text-slate-800 dark:text-slate-200">{stepLabel(t, steps.find((s) => s.key === r.key))}</span>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                {r.skipped ? t('support.command.skipped') : r.error ? t(`support.command.error.${r.error}`, { defaultValue: r.error }) : r.status ? t(`support.command.status.${r.status}`, { defaultValue: '' }) : ''}
              </span>
            </li>
          ))}
          <li className="pt-2 text-xs text-slate-500 dark:text-slate-400">
            {t('support.command.resultLane', { lane: t(LANE_META[result.case.lane].labelKey) })}
          </li>
        </ul>
      ) : (
        <div className="space-y-4">
          <p className="flex items-start gap-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
            <Info className="mt-px h-3.5 w-3.5 shrink-0" />
            <span>
              <strong className="font-medium">{t('support.command.modeGuided')}</strong>{' – '}
              {t(`support.command.reason.${preview.reasonIfManual ?? 'not_supported'}`)}
              {preview.stale && ` ${t('support.command.stale')}`}
            </span>
          </p>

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

function StepRow({ index, step, active, confirmed, body, onConfirm, onSkip, onBody }: {
  index: number; step: SupportCommandStep; active: boolean; confirmed: boolean; body?: string
  onConfirm: (v: boolean) => void; onSkip: (v: boolean) => void; onBody: (text: string) => void
}) {
  const { t } = useTranslation()
  const [editing, setEditing] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(step.copyValue ?? '')
      toast.success(t('support.reply.copied'))
    } catch {
      toast.error(t('support.header.copyFailed'))
    }
  }

  return (
    <li className={`px-3 py-2.5 ${active ? '' : 'opacity-60'}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">{index}</span>
        <span className="min-w-0 flex-1 text-sm text-slate-800 dark:text-slate-200">{stepLabel(t, step)}</span>
        <Badge size="sm" variant={step.mode === 'manual' ? 'warning' : step.mode === 'board' ? 'indigo' : 'default'} label={t(`support.command.mode.${step.mode}`)} />
      </div>
      {(step.before !== undefined || step.after) && step.kind !== 'mail' && (
        <div className="ml-7 mt-1 flex flex-wrap items-center gap-1.5 text-xs">
          {step.before !== undefined && <span className="text-slate-500 dark:text-slate-400">{step.kind === 'local' && step.before ? t(LANE_META[step.before as SupportLane].labelKey) : step.before}</span>}
          {step.before !== undefined && <span className="text-slate-400">→</span>}
          <span className="font-medium text-slate-800 dark:text-slate-200">{step.kind === 'local' && step.after ? t(LANE_META[step.after as SupportLane].labelKey) : step.after}</span>
        </div>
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
        {step.mode === 'manual' && step.deepLink && (
          <Button size="xs" variant="secondary" icon={<ExternalLink />} onClick={() => window.open(step.deepLink, '_blank', 'noopener')}>{t('support.case.openInSdp')}</Button>
        )}
        {step.mode === 'manual' && step.copyValue && (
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
