// Mail templates (UX spec §15.8): list, editor with variable chips, live preview on a fictional example
// case, reset to default. Templates are saved on their own (not with the page's "Save"), because they
// live in their own endpoints (PUT/DELETE /support/templates/:key, admin-only). Non-admins can browse them read-only.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RotateCcw } from 'lucide-react'
import Button from '@/components/ui/Button'
import Badge from '@/components/ui/Badge'
import Chip from '@/components/ui/Chip'
import Field from '@/components/ui/Field'
import Skeleton from '@/components/ui/Skeleton'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import { supportApi } from '@/api/client'
import { toast } from '@/store/toast'
import { MarkedText } from '../ReplyDialog'
import type { SupportTemplatesResponse } from '@/types'

const PLACEHOLDER = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g

/** Same rules as the server (templates.ts): free-text and unknown values stay as {{…}} */
function renderExample(text: string, vars: Record<string, unknown>, freeText: string[]): string {
  return text.replace(PLACEHOLDER, (whole, path: string) => {
    if (freeText.includes(path)) return whole
    const v = path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), vars)
    return v === undefined || v === null || v === '' || typeof v === 'object' ? whole : String(v)
  })
}

export default function TemplatesSection({ readOnly = false }: { readOnly?: boolean }) {
  const { t } = useTranslation()
  const [data, setData] = useState<SupportTemplatesResponse | null>(null)
  const [key, setKey] = useState('')
  const [body, setBody] = useState('')
  const [subject, setSubject] = useState('')
  const [busy, setBusy] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const textRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    supportApi.templates().then((r) => { setData(r); if (r.templates[0]) select(r, r.templates[0].key) }).catch(() => toast.error(t('common.loadError')))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function select(d: SupportTemplatesResponse, k: string) {
    const tpl = d.templates.find((x) => x.key === k)
    setKey(k)
    setBody(tpl?.body ?? '')
    setSubject(tpl?.subject ?? '')
  }

  const tpl = data?.templates.find((x) => x.key === key)
  const dirty = !!tpl && (body !== tpl.body || (tpl.subject !== null && subject !== tpl.subject))
  const preview = useMemo(() => (data ? renderExample(body, data.example, data.freeTextVariables) : ''), [body, data])

  function insert(variable: string) {
    const el = textRef.current
    const token = `{{${variable}}}`
    if (!el) { setBody((b) => b + token); return }
    const start = el.selectionStart ?? body.length
    const end = el.selectionEnd ?? body.length
    const next = body.slice(0, start) + token + body.slice(end)
    setBody(next)
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start + token.length, start + token.length) })
  }

  async function save() {
    setBusy(true)
    try {
      const r = await supportApi.saveTemplate(key, body, tpl?.subject !== null ? subject : undefined)
      setData(r)
      toast.success(t('common.saved'))
    } catch {
      toast.error(t('common.saveError'))
    } finally {
      setBusy(false)
    }
  }

  async function reset() {
    setConfirmReset(false)
    setBusy(true)
    try {
      const r = await supportApi.resetTemplate(key)
      setData(r)
      select(r, key)
      toast.success(t('support.settings.templates.resetDone'))
    } catch {
      toast.error(t('common.saveError'))
    } finally {
      setBusy(false)
    }
  }

  if (!data) return <div className="space-y-2"><Skeleton className="h-10" /><Skeleton className="h-48" /></div>

  return (
    <div className="grid gap-5 md:grid-cols-[200px_minmax(0,1fr)]">
      <ul className="space-y-0.5" aria-label={t('support.settings.templates.list')}>
        {data.templates.map((x) => (
          <li key={x.key}>
            <button
              type="button"
              onClick={() => select(data, x.key)}
              aria-current={x.key === key ? 'true' : undefined}
              className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors ${x.key === key
                ? 'bg-indigo-50 font-medium text-indigo-700 dark:bg-indigo-500/10 dark:text-indigo-300'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-400 dark:hover:bg-slate-800/70'}`}
            >
              <span className="min-w-0 flex-1 truncate">{t(`support.templates.${x.key}`)}</span>
              {x.overridden && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" title={t('support.settings.templates.customized')} />}
            </button>
          </li>
        ))}
      </ul>

      {tpl && (
        <div className="min-w-0 space-y-4">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge size="sm" variant="outline" label={t(`support.settings.templates.channel.${tpl.channel}`)} />
            {tpl.laneAfter && <Badge size="sm" variant="outline" label={t('support.settings.templates.laneAfter', { lane: t(`support.lane.${tpl.laneAfter}`) })} />}
            {tpl.communicatesCommitment && <Badge size="sm" variant="info" label={t('support.settings.templates.communicates')} />}
            {tpl.overridden && <Badge size="sm" variant="indigo" label={t('support.settings.templates.customized')} />}
          </div>

          {tpl.subject !== null && (
            <Field label={t('support.reply.subject')} htmlFor="st-subject">
              <input id="st-subject" className="form-input font-mono text-xs" value={subject} maxLength={500} readOnly={readOnly} onChange={(e) => setSubject(e.target.value)} />
            </Field>
          )}
          <Field label={t('support.reply.body')} htmlFor="st-body">
            <textarea id="st-body" ref={textRef} rows={10} className="form-textarea font-mono text-xs" value={body} maxLength={4000} readOnly={readOnly} onChange={(e) => setBody(e.target.value)} />
          </Field>

          <div>
            <div className="section-label mb-1.5">{t('support.settings.templates.variables')}</div>
            <div className="flex flex-wrap gap-1">
              {data.variables.map((v) => <Chip key={v} size="sm" onClick={() => insert(v)} disabled={readOnly} className="disabled:pointer-events-none" title={readOnly ? undefined : t('support.settings.templates.insert')}><span className="font-mono">{v}</span></Chip>)}
            </div>
            <p className="mt-1.5 text-xs text-slate-500 dark:text-slate-400">{t('support.settings.templates.freeTextHint', { list: data.freeTextVariables.join(', ') })}</p>
          </div>

          <div>
            <div className="section-label mb-1.5">{t('support.settings.templates.preview')}</div>
            <div className="whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-[13px] text-slate-800 dark:border-slate-700 dark:bg-slate-800/40 dark:text-slate-200">
              {tpl.subject !== null && <p className="mb-2 font-medium"><MarkedText text={renderExample(subject, data.example, data.freeTextVariables)} /></p>}
              <MarkedText text={preview} />
            </div>
          </div>

          {!readOnly && <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" loading={busy} disabled={!dirty || !body.trim()} onClick={save}>{t('support.settings.templates.save')}</Button>
            {dirty && <Button size="sm" variant="ghost" onClick={() => select(data, key)}>{t('support.settings.discard')}</Button>}
            <Button size="sm" variant="ghost" icon={<RotateCcw />} className="ml-auto" disabled={!tpl.overridden || busy} onClick={() => setConfirmReset(true)}>
              {t('support.settings.templates.reset')}
            </Button>
          </div>}
        </div>
      )}

      <ConfirmDialog
        isOpen={confirmReset}
        onClose={() => setConfirmReset(false)}
        onConfirm={reset}
        title={t('support.settings.templates.resetTitle')}
        message={t('support.settings.templates.resetMessage')}
        confirmLabel={t('support.settings.templates.reset')}
        variant="warning"
      />
    </div>
  )
}
