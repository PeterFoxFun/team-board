// Right column of the case detail: support system data, Azure DevOps items, commitment, known errors (UX spec §7).
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { BookOpen, Bug, CalendarClock, ExternalLink, Link2, Paperclip, Pencil, Plus, Search, Sparkles, X } from 'lucide-react'
import CommitmentEditor from '../CommitmentEditor'
import Card from '@/components/ui/Card'
import Button from '@/components/ui/Button'
import Badge from '@/components/ui/Badge'
import IconButton from '@/components/ui/IconButton'
import type { SupportCaseDetail, SupportCaseLink, SupportCaseListItem, SupportCasePatch } from '@/types'
import { absolute, weekdayDate } from '../supportFormat'
import { CommitmentChip } from '../CaseBits'

export function SdpCard({ c, sdpUrl, systemName }: { c: SupportCaseListItem; sdpUrl?: string; systemName: string }) {
  const { t } = useTranslation()
  const rows: Array<[string, string | undefined]> = [
    ['status', c.externalStatus],
    ['group', c.groupName],
    ['technician', c.technicianName],
    ['firstLevel', c.firstTechnicianName],
    ['requester', c.requesterName],
    ['account', c.accountName],
    ['priority', c.priority],
    ['softwareVersion', c.softwareVersion],
    ['fixedIn', c.fixedInVersion],
    ['created', c.externalCreatedAt ? absolute(c.externalCreatedAt) : undefined],
  ]
  return (
    <Card
      title={systemName}
      action={sdpUrl && (
        <a href={sdpUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
          {t('common.open')}<ExternalLink className="h-3 w-3" />
        </a>
      )}
    >
      <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
        {rows.map(([key, value]) => (
          <div key={key} className="contents">
            <dt className="text-slate-500 dark:text-slate-400">{t(`support.sdp.${key}`)}</dt>
            <dd className={`break-words ${value ? 'text-slate-800 dark:text-slate-200' : 'text-slate-400 dark:text-slate-500'}`}>{value || '–'}</dd>
          </div>
        ))}
      </dl>
      {c.hasAttachments && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
          <Paperclip className="h-3 w-3" />{t('support.sdp.attachmentsStay')}
        </p>
      )}
    </Card>
  )
}

interface AzureCardProps {
  detail: SupportCaseDetail
  canWrite: boolean
  onCreateBug: () => void
  /** True after "Bug anlegen" was clicked in this visit → show the follow-up hint */
  bugFormOpened: boolean
  onDetect: () => Promise<void>
  onLink: (ref: string) => Promise<void>
  onUnlink: (link: SupportCaseLink) => Promise<void>
}

export function AzureCard({ detail, canWrite, onCreateBug, bugFormOpened, onDetect, onLink, onUnlink }: AzureCardProps) {
  const { t } = useTranslation()
  const [entering, setEntering] = useState(false)
  const [ref, setRef] = useState('')
  const [busy, setBusy] = useState<'detect' | 'link' | null>(null)
  const items = detail.links.filter((l) => l.kind === 'azure_workitem')
  const c = detail.case
  const canCreate = canWrite && detail.azure.prefillAvailable && (c.type === 'bug' || c.type === 'other')

  async function detect() {
    setBusy('detect')
    try { await onDetect() } finally { setBusy(null) }
  }

  async function link() {
    const v = ref.trim().replace(/^#/, '')
    if (!/^\d{1,9}$/.test(v)) return
    setBusy('link')
    try {
      await onLink(v)
      setRef('')
      setEntering(false)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Card title={t('support.azure.title')}>
      {items.length === 0 ? (
        <p className="text-[13px] text-slate-500 dark:text-slate-400">
          {detail.azure.connected ? t('support.azure.noneFound', { id: c.displayId }) : t('support.azure.notConnected')}
        </p>
      ) : (
        <ul className="space-y-3">
          {items.map((l) => {
            const Icon = /feature|story|backlog/i.test(l.workItemType ?? '') ? Sparkles : Bug
            return (
              <li key={l.id} className="flex items-start gap-2 text-[13px]">
                <Icon className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-1.5">
                    {l.url ? (
                      <a href={l.url} target="_blank" rel="noopener noreferrer" className="font-mono text-xs text-indigo-600 hover:underline dark:text-indigo-400">{l.ref}</a>
                    ) : <span className="font-mono text-xs text-slate-600 dark:text-slate-300">{l.ref}</span>}
                    <span className="truncate text-slate-800 dark:text-slate-200">{l.title ?? ''}</span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 dark:text-slate-400">
                    {l.state && <Badge variant="outline" label={l.state} />}
                    {l.assignedTo && <span>{l.assignedTo}</span>}
                    {l.iterationPath && <span className="truncate">· {l.iterationPath.split('\\').pop()}</span>}
                    {l.autoDetected && <span>· {t('support.azure.autoDetected')}</span>}
                  </div>
                </div>
                {canWrite && <IconButton size="xs" icon={<X />} label={t('support.azure.unlink', { id: l.ref })} onClick={() => void onUnlink(l)} />}
              </li>
            )
          })}
        </ul>
      )}

      {bugFormOpened && items.length === 0 && (
        <p className="mt-3 rounded-lg bg-indigo-50/60 px-3 py-2 text-xs text-indigo-900 dark:bg-indigo-500/10 dark:text-indigo-200">{t('support.azure.afterCreate')}</p>
      )}

      {canWrite && (
        <div className="mt-3 flex flex-wrap gap-2">
          {canCreate && items.length === 0 && (
            <Button variant="secondary" size="xs" icon={<ExternalLink />} onClick={onCreateBug}>{t('support.azure.createBug')}</Button>
          )}
          {detail.azure.connected && (
            <Button variant="ghost" size="xs" icon={<Search />} loading={busy === 'detect'} onClick={detect}>{t('support.azure.searchNow')}</Button>
          )}
          {!entering && <Button variant="ghost" size="xs" icon={<Link2 />} onClick={() => setEntering(true)}>{t('support.azure.enterId')}</Button>}
        </div>
      )}
      {entering && (
        <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); void link() }}>
          <input
            className="form-input h-8 flex-1 font-mono text-xs"
            value={ref}
            onChange={(e) => setRef(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Escape') setEntering(false) }}
            placeholder="4711"
            inputMode="numeric"
            aria-label={t('support.azure.idLabel')}
            autoFocus
          />
          <Button type="submit" variant="secondary" size="sm" loading={busy === 'link'} disabled={!/^#?\d{1,9}$/.test(ref.trim())}>{t('support.azure.link')}</Button>
        </form>
      )}
    </Card>
  )
}

export function CommitmentCard({ c, canWrite, editing, onEdit, onSave, onInform }: {
  c: SupportCaseListItem
  canWrite: boolean
  editing: boolean
  onEdit: (open: boolean) => void
  onSave: (data: NonNullable<SupportCasePatch['commitment']> | null) => Promise<void>
  /** "Date moved" → reply dialog with the template date_changed */
  onInform: () => void
}) {
  const { t } = useTranslation()
  const cm = c.commitment
  return (
    <Card
      title={t('support.case.commitment')}
      action={canWrite && cm && !editing ? <Button size="xs" variant="ghost" icon={<Pencil />} onClick={() => onEdit(true)}>{t('common.edit')}</Button> : undefined}
    >
      {editing ? (
        <CommitmentEditor idPrefix="side-cm" commitment={cm} onCancel={() => onEdit(false)} onSave={onSave} />
      ) : cm ? (
        <div className="space-y-1.5 text-[13px]">
          <CommitmentChip c={c} />
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {cm.communicatedAt
              ? t('support.commitment.communicated', { date: weekdayDate(cm.communicatedAt), name: cm.communicatedBy ?? '' })
              : t('support.commitment.notCommunicated')}
          </p>
          {cm.dateMoved && (
            <div role="status" className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
              <p className="flex items-start gap-1.5"><CalendarClock className="mt-px h-3.5 w-3.5 shrink-0" />{t('support.commitment.movedHint')}</p>
              {canWrite && <Button size="xs" variant="secondary" className="mt-2" onClick={onInform}>{t('support.commitment.inform')}</Button>}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-[13px] text-slate-500 dark:text-slate-400">{t('support.commitment.none')}</p>
          {canWrite && <Button size="xs" variant="subtle" icon={<Plus />} onClick={() => onEdit(true)}>{t('support.commitment.set')}</Button>}
        </div>
      )}
    </Card>
  )
}

/**
 * Known errors linked to the case (3.4). "Record as known error" opens the existing known error
 * form, prefilled with subject and ticket number; after saving, the form links it back to this case.
 */
export function KnownErrorsCard({ c, links, canCreate, canUnlink, onUnlink }: {
  c: SupportCaseListItem
  links: SupportCaseLink[]
  /** Write access to the known error database */
  canCreate: boolean
  /** Write access to the cockpit */
  canUnlink: boolean
  onUnlink: (l: SupportCaseLink) => void
}) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const items = links.filter((l) => l.kind === 'known_error')
  if (items.length === 0 && !canCreate) return null

  function create() {
    const q = new URLSearchParams({ new: '1', title: c.subject, ticket: c.displayId, fromCase: c.id })
    navigate(`/known-errors?${q.toString()}`)
  }

  return (
    <Card title={t('support.knownErrors.title')} icon={<BookOpen />}>
      {items.length > 0 && (
        <ul className="mb-3 space-y-1.5">
          {items.map((l) => (
            <li key={l.id} className="flex items-center gap-2 text-sm">
              <Link to={`/known-errors/${l.ref}`} className="min-w-0 flex-1 truncate text-slate-800 hover:underline dark:text-slate-200">{l.title || l.ref}</Link>
              {canUnlink && (
                <IconButton size="xs" icon={<X />} label={t('support.knownErrors.unlink')} onClick={() => onUnlink(l)} />
              )}
            </li>
          ))}
        </ul>
      )}
      {items.length === 0 && <p className="mb-3 text-sm text-slate-500 dark:text-slate-400">{t('support.knownErrors.none')}</p>}
      {canCreate && (
        <Button variant="secondary" size="xs" icon={<Plus />} onClick={create}>{t('support.knownErrors.create')}</Button>
      )}
    </Card>
  )
}
