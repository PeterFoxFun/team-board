// Checklist of a case (evaluated playbook): done steps muted with their source, the current step
// highlighted with its action, future steps folded away (UX spec §7, progressive disclosure).
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Bug, Check, ChevronDown, ChevronRight, CircleDot, Info, ListChecks } from 'lucide-react'
import Card from '@/components/ui/Card'
import Button from '@/components/ui/Button'
import Meter from '@/components/dashboard/Meter'
import type { SupportCaseType, SupportEvaluatedChecklist, SupportEvaluatedStep } from '@/types'
import { absolute, dayMonth } from '../supportFormat'

interface ChecklistCardProps {
  checklist: SupportEvaluatedChecklist
  canWrite: boolean
  /** Prefilled Azure link can be built (step action azure_prefill) */
  prefillAvailable: boolean
  onToggle: (step: string, done: boolean) => Promise<void>
  onCheck: (step: string, check: string, done: boolean) => Promise<void>
  onCreateBug: () => void
  /** Runs a step action: compose:<template>, command:<id>, findSupport, markPrivateHotfixReady */
  onAction: (action: string) => void
}

/** Step actions the UI can run (phase 2: mails, guided commands, find support, private hotfix ready) */
export const SUPPORTED_STEP_ACTIONS = new Set(['azure_prefill', 'compose', 'command', 'findSupport', 'markPrivateHotfixReady'])

export function isSupportedAction(action?: string): action is string {
  return !!action && SUPPORTED_STEP_ACTIONS.has(action.split(':')[0])
}

type TFn = ReturnType<typeof useTranslation>['t']

/** Button label of a step action ("Answer", "Bug registered", …) */
export function stepActionLabel(t: TFn, action: string): string {
  const [kind, arg] = action.split(':')
  if (kind === 'compose') return t('support.action.compose', { template: t(`support.templates.${arg}`) })
  if (kind === 'command') return t(`support.command.name.${arg}`)
  if (kind === 'findSupport') return t('support.findSupport.title')
  if (kind === 'markPrivateHotfixReady') return t('support.case.hotfixReady')
  return t('support.azure.createBug')
}

export default function ChecklistCard({ checklist, canWrite, prefillAvailable, onToggle, onCheck, onCreateBug, onAction }: ChecklistCardProps) {
  const { t } = useTranslation()
  const [showFuture, setShowFuture] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const { steps, progress, type } = checklist
  const currentIdx = steps.findIndex((s) => s.current)
  // Future = open steps after the current one; they stay folded until asked for
  const isFuture = (s: SupportEvaluatedStep, i: number) => currentIdx >= 0 && i > currentIdx && !s.done
  const future = steps.filter(isFuture)

  async function run(key: string, fn: () => Promise<void>) {
    setBusy(key)
    try { await fn() } finally { setBusy(null) }
  }

  const label = (s: SupportEvaluatedStep) => t(`support.playbook.${type}.steps.${s.key}`, { defaultValue: s.label })
  const hint = (s: SupportEvaluatedStep) => t(`support.playbook.${type}.hints.${s.key}`, { defaultValue: '' })

  return (
    <Card
      padding={false}
      icon={<ListChecks />}
      title={t('support.checklist.title', { type: t(`support.playbook.${type}.title`) })}
      subtitle={t('support.checklist.progress', { done: progress.done, total: progress.total })}
      action={<Meter value={progress.total ? (progress.done / progress.total) * 100 : 0} className="w-36" label={t('support.checklist.progress', { done: progress.done, total: progress.total })} />}
    >
      <ul className="space-y-0.5 p-3">
        {steps.map((s, i) => {
          if (isFuture(s, i) && !showFuture) return null
          const busyHere = busy === s.key
          const tickable = canWrite && s.kind !== 'info' && !(s.done && s.auto)
          return (
            <li
              key={s.key}
              className={[
                'flex items-start gap-2.5 rounded-lg px-2.5 py-2 text-[13px]',
                s.current ? 'bg-indigo-50/50 ring-1 ring-indigo-200 dark:bg-indigo-500/10 dark:ring-indigo-500/30' : '',
                s.done ? 'text-slate-500 dark:text-slate-400' : 'text-slate-700 dark:text-slate-200',
              ].join(' ')}
            >
              <StepMarker step={s} tickable={tickable} busy={busyHere} label={label(s)} onToggle={() => run(s.key, () => onToggle(s.key, !s.done))} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-2">
                  <span className={s.current ? 'font-medium text-slate-900 dark:text-slate-100' : ''}>{label(s)}</span>
                  {s.optional && <span className="text-2xs uppercase tracking-wide text-slate-400">{t('common.optional')}</span>}
                </div>
                {s.current && hint(s) && <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{hint(s)}</p>}
                {s.checks && s.checks.length > 0 && (
                  <ul className="mt-1.5 space-y-1">
                    {s.checks.map((c) => (
                      <li key={c.key}>
                        <label className={`inline-flex items-center gap-2 text-xs ${canWrite ? 'cursor-pointer' : ''}`}>
                          <input
                            type="checkbox"
                            className="h-3.5 w-3.5 rounded border-slate-300 accent-indigo-600"
                            checked={c.done}
                            disabled={!canWrite || busy !== null}
                            onChange={(e) => void run(`${s.key}.${c.key}`, () => onCheck(s.key, c.key, e.target.checked))}
                          />
                          <span className={c.done ? 'text-slate-500 line-through decoration-slate-300 dark:text-slate-400 dark:decoration-slate-600' : ''}>
                            {t(`support.playbook.${type}.checks.${c.key}`, { defaultValue: c.label })}
                          </span>
                        </label>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <StepAside step={s} type={type} canWrite={canWrite} prefillAvailable={prefillAvailable} onCreateBug={onCreateBug} onAction={onAction} />
            </li>
          )
        })}
        {future.length > 0 && (
          <li>
            <button
              type="button"
              onClick={() => setShowFuture((v) => !v)}
              aria-expanded={showFuture}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-slate-500 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-slate-400 dark:hover:bg-slate-800/40"
            >
              {showFuture ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
              {showFuture ? t('support.checklist.hideFuture') : t('support.checklist.moreSteps', { count: future.length })}
            </button>
          </li>
        )}
      </ul>
    </Card>
  )
}

function StepMarker({ step, tickable, busy, label, onToggle }: { step: SupportEvaluatedStep; tickable: boolean; busy: boolean; label: string; onToggle: () => void }) {
  const { t } = useTranslation()
  if (step.kind === 'info') return <Info className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" aria-label={t('support.checklist.info')} />
  if (!tickable) {
    if (step.done) return <Check className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" aria-label={t('support.checklist.done')} />
    return step.current
      ? <CircleDot className="mt-0.5 h-4 w-4 shrink-0 text-indigo-500" aria-label={t('support.checklist.current')} />
      : <span className="mt-0.5 h-4 w-4 shrink-0 rounded-full border border-slate-300 dark:border-slate-600" aria-hidden />
  }
  return (
    <input
      type="checkbox"
      className="mt-0.5 h-4 w-4 shrink-0 rounded border-slate-300 accent-indigo-600"
      checked={step.done}
      disabled={busy}
      onChange={onToggle}
      aria-label={step.done ? t('support.checklist.undo', { step: label }) : t('support.checklist.tick', { step: label })}
    />
  )
}

/** Right side of a step: source of a completed step or the action of the current one */
function StepAside({ step, type, canWrite, prefillAvailable, onCreateBug, onAction }: {
  step: SupportEvaluatedStep; type: SupportCaseType; canWrite: boolean; prefillAvailable: boolean; onCreateBug: () => void; onAction: (action: string) => void
}) {
  const { t } = useTranslation()
  if (step.done) {
    const text = step.auto && step.source
      ? t(`support.checklist.source.${step.source.kind}`, {
        ref: step.source.kind === 'lane' && step.source.ref ? t(`support.lane.${step.source.ref}`) : step.source.ref ?? '',
        defaultValue: t('support.checklist.source.auto'),
      })
      : step.by ? `${step.by}${step.at ? ` · ${dayMonth(step.at)}` : ''}` : ''
    return text ? <span className="shrink-0 text-xs text-slate-400 dark:text-slate-500" title={absolute(step.at)}>{text}</span> : null
  }
  if (step.current && canWrite && step.action === 'azure_prefill' && prefillAvailable && type !== 'inquiry') {
    return <Button variant="subtle" size="xs" icon={<Bug />} onClick={onCreateBug}>{t('support.azure.createBug')}</Button>
  }
  // Current step (or an optional one with its own action): run it from here
  if (canWrite && (step.current || step.optional) && step.action !== 'azure_prefill' && isSupportedAction(step.action)) {
    return <Button variant="subtle" size="xs" onClick={() => onAction(step.action!)}>{stepActionLabel(t, step.action)}</Button>
  }
  return null
}
