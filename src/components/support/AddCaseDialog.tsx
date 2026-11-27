// Dialog "Fall hinzufügen": paste a ticket number, mail subject or mail text → live detection →
// preview from the support system → type → add. Existing cases are offered to open (UX spec §11).
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { CheckCircle2, Plus, Search, AlertTriangle } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import Button from '@/components/ui/Button'
import Field from '@/components/ui/Field'
import Select from '@/components/ui/Select'
import Spinner from '@/components/ui/Spinner'
import { ApiError, supportApi } from '@/api/client'
import { useSupportStore } from '@/store/support'
import { toast } from '@/store/toast'
import type { SupportCaseType, SupportLookupResult } from '@/types'
import { CASE_TYPES } from './supportMeta'

type LookupState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'no_id' }
  | { kind: 'error' }
  | { kind: 'found'; result: SupportLookupResult }

export default function AddCaseDialog({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const reloadAll = useSupportStore((s) => s.reloadAll)
  const [input, setInput] = useState('')
  const [state, setState] = useState<LookupState>({ kind: 'idle' })
  const [type, setType] = useState<SupportCaseType>('inquiry')
  const [saving, setSaving] = useState(false)
  const seq = useRef(0)

  // Live detection: debounce, and ignore answers to older inputs
  useEffect(() => {
    const text = input.trim()
    if (!text) { setState({ kind: 'idle' }); return }
    const mine = ++seq.current
    setState({ kind: 'loading' })
    const h = window.setTimeout(async () => {
      try {
        const result = await supportApi.lookupCase(text)
        if (mine !== seq.current) return
        setState({ kind: 'found', result })
        setType(result.suggestedType)
      } catch (err) {
        if (mine !== seq.current) return
        setState({ kind: err instanceof ApiError && err.code === 'no_id' ? 'no_id' : 'error' })
      }
    }, 400)
    return () => window.clearTimeout(h)
  }, [input])

  const found = state.kind === 'found' ? state.result : null
  const canAdd = !!found && !found.existingCaseId && !!found.request

  async function add() {
    if (!found) return
    setSaving(true)
    try {
      const { case: c } = await supportApi.createCase(input.trim(), type)
      toast.success(t('support.add.added', { id: c.displayId }))
      void reloadAll()
      onClose()
      navigate(`/support/cases/${c.id}`)
    } catch (err) {
      if (err instanceof ApiError && err.code === 'exists') {
        const existing = (err.data as { existingCaseId?: string } | null)?.existingCaseId
        if (existing) { onClose(); navigate(`/support/cases/${existing}`); return }
      }
      toast.error(t('support.add.failed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size="md"
      icon={<Plus />}
      title={t('support.add.title')}
      description={t('support.add.description')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
          {found?.existingCaseId ? (
            <Button variant="primary" onClick={() => { onClose(); navigate(`/support/cases/${found.existingCaseId}`) }}>{t('common.open')}</Button>
          ) : (
            <Button variant="primary" icon={<Plus />} loading={saving} disabled={!canAdd} onClick={add}>{t('support.add.submit')}</Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <Field label={t('support.add.inputLabel')} htmlFor="add-case-input">
          <textarea
            id="add-case-input"
            className="form-textarea min-h-[120px] font-mono text-xs"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={t('support.add.placeholder')}
            autoFocus
          />
        </Field>

        <div aria-live="polite" className="min-h-[3rem]">
          {state.kind === 'loading' && (
            <p className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400"><Spinner />{t('support.add.searching')}</p>
          )}
          {state.kind === 'no_id' && (
            <p className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400"><Search className="h-4 w-4" />{t('support.add.noId')}</p>
          )}
          {state.kind === 'error' && (
            <p className="flex items-center gap-2 text-sm text-amber-700 dark:text-amber-300"><AlertTriangle className="h-4 w-4" />{t('support.add.lookupError')}</p>
          )}
          {found && (
            <div className="space-y-3">
              <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-300">
                <CheckCircle2 className="h-4 w-4" />
                {t('support.add.detected', { id: found.displayId })}
              </p>
              {found.request ? (
                <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5 rounded-lg bg-slate-50 p-3 text-sm dark:bg-slate-800/50">
                  <dt className="text-slate-500 dark:text-slate-400">{t('support.add.subject')}</dt>
                  <dd className="text-slate-800 dark:text-slate-200">{found.request.subject}</dd>
                  <dt className="text-slate-500 dark:text-slate-400">{t('support.sdp.technician')}</dt>
                  <dd className="text-slate-800 dark:text-slate-200">{found.request.technician ?? '–'}</dd>
                  <dt className="text-slate-500 dark:text-slate-400">{t('support.sdp.group')}</dt>
                  <dd className="text-slate-800 dark:text-slate-200">{found.request.groupName ?? '–'}</dd>
                  <dt className="text-slate-500 dark:text-slate-400">{t('support.sdp.status')}</dt>
                  <dd className="text-slate-800 dark:text-slate-200">{found.request.status ?? '–'}</dd>
                </dl>
              ) : (
                <p className="text-sm text-amber-700 dark:text-amber-300">{t('support.add.notFound')}</p>
              )}
              {found.existingCaseId ? (
                <p className="text-sm text-slate-600 dark:text-slate-300">{t('support.add.exists')}</p>
              ) : found.request && (
                <Field label={t('support.case.type')} htmlFor="add-case-type" hint={t(`support.add.typeHint.${found.suggestedType === 'bug' ? 'ours' : 'notOurs'}`)}>
                  <Select id="add-case-type" value={type} onChange={(e) => setType(e.target.value as SupportCaseType)}>
                    {CASE_TYPES.map((ty) => <option key={ty} value={ty}>{t(`support.type.${ty}`)}</option>)}
                  </Select>
                </Field>
              )}
            </div>
          )}
        </div>
      </div>
    </Modal>
  )
}
