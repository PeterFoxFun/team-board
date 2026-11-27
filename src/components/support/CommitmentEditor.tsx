// Commitment form (version as free text, date, "already communicated") – used in the state card and
// the commitment card of the case detail. Changing a communicated commitment marks it as "date moved";
// the commitment card then proposes the template "date change".
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import Button from '@/components/ui/Button'
import Field from '@/components/ui/Field'
import type { SupportCasePatch, SupportCommitment } from '@/types'

interface Props {
  commitment?: SupportCommitment
  onSave: (data: NonNullable<SupportCasePatch['commitment']> | null) => Promise<void>
  onCancel: () => void
  idPrefix: string
}

export default function CommitmentEditor({ commitment, onSave, onCancel, idPrefix }: Props) {
  const { t } = useTranslation()
  const [version, setVersion] = useState(commitment?.version ?? '')
  const [date, setDate] = useState(commitment?.date ?? '')
  const [communicated, setCommunicated] = useState(!!commitment?.communicatedAt)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setVersion(commitment?.version ?? '')
    setDate(commitment?.date ?? '')
    setCommunicated(!!commitment?.communicatedAt)
  }, [commitment])

  const moves = !!commitment?.communicatedAt && (version.trim() !== commitment.version || date !== (commitment.date ?? ''))

  async function save(clear = false) {
    setBusy(true)
    try {
      await onSave(clear ? null : { version: version.trim(), date: date || undefined, communicated })
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (version.trim()) void save() }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onCancel() } }}>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('support.commitment.version')} htmlFor={`${idPrefix}-version`}>
          <input id={`${idPrefix}-version`} className="form-input h-8 text-[13px]" value={version} maxLength={60} autoFocus placeholder="12.3"
            onChange={(e) => setVersion(e.target.value)} />
        </Field>
        <Field label={t('support.commitment.date')} htmlFor={`${idPrefix}-date`}>
          <input id={`${idPrefix}-date`} type="date" className="form-input h-8 text-[13px]" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-[13px] text-slate-700 dark:text-slate-300">
        <input type="checkbox" checked={communicated} onChange={(e) => setCommunicated(e.target.checked)} />
        {t('support.commitment.alreadyCommunicated')}
      </label>
      {moves && <p className="text-xs text-amber-700 dark:text-amber-300">{t('support.commitment.willMove')}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="xs" variant="secondary" loading={busy} disabled={!version.trim()}>{t('common.save')}</Button>
        <Button type="button" size="xs" variant="ghost" onClick={onCancel}>{t('common.cancel')}</Button>
        {commitment && <Button type="button" size="xs" variant="ghost" className="ml-auto text-red-600 dark:text-red-400" onClick={() => void save(true)}>{t('support.commitment.clear')}</Button>}
      </div>
    </form>
  )
}
