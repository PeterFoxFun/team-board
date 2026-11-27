import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CheckCircle2, XCircle, ChevronRight } from 'lucide-react'
import type { SupportConnectionTestResult } from '@/types'

/** Inline result of "test connection": plain-language message, details collapsible */
export default function ConnectionTestResult({ result }: { result: SupportConnectionTestResult }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const d = result.details
  const sample = d?.sample ?? []

  const text = result.code === 'connected'
    ? t('support.settings.test.connected', { count: d?.count ?? 0, groups: (d?.groups ?? []).join(', '), system: d?.system ?? '' })
    : t(`support.settings.test.${result.code}`)

  return (
    <div
      role="status"
      className={`rounded-lg px-3 py-2.5 text-sm ${result.ok
        ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300'
        : 'bg-red-50 text-red-700 dark:bg-red-500/10 dark:text-red-300'}`}
    >
      <div className="flex items-start gap-2">
        {result.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0" />}
        <div className="min-w-0 flex-1">
          <p className="font-medium">{text}</p>
          {(sample.length > 0 || !result.ok) && (
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              className="mt-1 inline-flex items-center gap-1 text-xs font-medium opacity-80 hover:opacity-100"
              aria-expanded={open}
            >
              <ChevronRight className={`h-3.5 w-3.5 transition-transform ${open ? 'rotate-90' : ''}`} />
              {result.ok ? t('support.settings.test.showSample', { count: sample.length }) : t('common.details')}
            </button>
          )}
        </div>
      </div>
      {open && result.ok && sample.length > 0 && (
        <ul className="mt-2 divide-y divide-emerald-200/60 rounded-md bg-white/70 text-slate-700 dark:divide-slate-800 dark:bg-slate-900/60 dark:text-slate-300">
          {sample.map((r) => (
            <li key={r.displayId} className="flex items-center gap-3 px-3 py-1.5">
              <span className="font-mono text-xs text-slate-500">#{r.displayId}</span>
              <span className="min-w-0 flex-1 truncate">{r.subject}</span>
              {r.status && <span className="shrink-0 text-xs text-slate-500">{r.status}</span>}
            </li>
          ))}
        </ul>
      )}
      {open && !result.ok && <p className="mt-2 break-words font-mono text-xs opacity-80">{result.message}</p>}
    </div>
  )
}
