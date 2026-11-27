// Dialog "Find support" (UX spec §10, Modal md): pick skills → members by level (skill matrix),
// absence in the current sprint and running cases → add as support, optionally with the internal
// mail "Can you support?" (template ask_colleague).
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { CalendarOff, Users } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import Button from '@/components/ui/Button'
import Chip from '@/components/ui/Chip'
import SearchInput from '@/components/ui/SearchInput'
import EmptyState from '@/components/ui/EmptyState'
import Skeleton from '@/components/ui/Skeleton'
import Avatar from '@/components/ui/Avatar'
import SkillLevelBadge from '@/components/ui/SkillLevelBadge'
import { supportApi } from '@/api/client'
import { toast } from '@/store/toast'
import type { SkillLevel, SupportCaseListItem, SupportFindSupportResponse } from '@/types'

interface Props {
  c: SupportCaseListItem
  open: boolean
  onClose: () => void
  onDone: () => void
}

export default function FindSupportDialog({ c, open, onClose, onDone }: Props) {
  const { t } = useTranslation()
  const [skillIds, setSkillIds] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [data, setData] = useState<SupportFindSupportResponse | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [sendMail, setSendMail] = useState(true)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setSkillIds(c.skillIds ?? [])
    setPicked([])
    setNote('')
    setQuery('')
  }, [open, c.id, c.skillIds])

  useEffect(() => {
    if (!open) return
    let cancelled = false
    supportApi.findSupport(c.id, skillIds)
      .then((r) => { if (!cancelled) setData(r) })
      .catch(() => { if (!cancelled) toast.error(t('support.findSupport.loadError')) })
    return () => { cancelled = true }
  }, [open, c.id, skillIds, t])

  const skills = useMemo(() => (data?.skills ?? []).filter((s) => !query || s.name.toLowerCase().includes(query.toLowerCase())), [data, query])
  const toggleSkill = (id: string) => setSkillIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]))

  async function submit() {
    setBusy(true)
    try {
      await supportApi.patchCase(c.id, { supportMemberIds: [...new Set([...c.supportMemberIds, ...picked])] })
      if (sendMail) {
        // Rendered template; the free text {{note}} is replaced by what the user typed (or dropped)
        const o = await supportApi.mailOptions(c.id, 'ask_colleague')
        const body = (o.template?.body ?? '').replace(/\{\{\s*note\s*\}\}\n?/, note.trim() ? `${note.trim()}\n` : '')
        await supportApi.mailSend(c.id, {
          channel: 'internal', templateKey: 'ask_colleague', recipients: picked.map((id) => `member:${id}`), body, subject: o.template?.subject, laneAfter: null,
        })
        toast.success(t('support.findSupport.mailSent'))
      } else {
        toast.success(t('support.findSupport.added'))
      }
      onDone()
      onClose()
    } catch {
      toast.error(t('support.findSupport.failed'))
    } finally {
      setBusy(false)
    }
  }

  const footer = (
    <>
      <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
      <Button variant="primary" loading={busy} disabled={picked.length === 0} onClick={submit}>
        {sendMail ? t('support.findSupport.addAndAsk', { count: picked.length }) : t('support.findSupport.add', { count: picked.length })}
      </Button>
    </>
  )

  return (
    <Modal isOpen={open} onClose={onClose} title={t('support.findSupport.title')} icon={<Users />} size="md" footer={footer}>
      {!data ? (
        <div className="space-y-2"><Skeleton className="h-9" /><Skeleton className="h-12" /><Skeleton className="h-12" /></div>
      ) : (
        <div className="space-y-4">
          <div>
            <div className="section-label mb-1.5">{t('support.findSupport.skills')}</div>
            {data.skills.length === 0 ? (
              <p className="text-sm text-slate-500 dark:text-slate-400">
                {t('support.findSupport.noSkills')}{' '}
                <Link to="/kompetenzen" className="font-medium text-indigo-600 hover:underline dark:text-indigo-400">{t('support.findSupport.addToCatalog')}</Link>
              </p>
            ) : (
              <>
                {data.skills.length > 8 && <SearchInput value={query} onChange={setQuery} placeholder={t('support.findSupport.searchSkill')} className="mb-2" />}
                <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                  {skills.map((s) => <Chip key={s.id} size="sm" active={skillIds.includes(s.id)} aria-pressed={skillIds.includes(s.id)} onClick={() => toggleSkill(s.id)}>{s.name}</Chip>)}
                </div>
                {query && skills.length === 0 && (
                  <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {t('support.findSupport.skillMissing')}{' '}
                    <Link to="/kompetenzen" className="font-medium text-indigo-600 hover:underline dark:text-indigo-400">{t('support.findSupport.addToCatalog')}</Link>
                  </p>
                )}
              </>
            )}
          </div>

          {data.candidates.length === 0 ? (
            <EmptyState compact icon={<Users />} title={t('support.findSupport.nobody')} />
          ) : (
            <ul className="max-h-72 divide-y divide-slate-100 overflow-y-auto rounded-lg border border-slate-200 dark:divide-slate-800 dark:border-slate-700">
              {data.candidates.map((m) => (
                <li key={m.memberId}>
                  <label className={`flex items-center gap-3 px-3 py-2 ${m.supporting ? 'opacity-60' : 'cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800/40'}`}>
                    <input type="checkbox" disabled={m.supporting} checked={m.supporting || picked.includes(m.memberId)} onChange={() => togglePick(m.memberId)} />
                    <Avatar name={m.name} color={m.avatarColor} size="xs" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-slate-800 dark:text-slate-200">{m.name}</span>
                      <span className="flex flex-wrap items-center gap-x-2 text-xs text-slate-500 dark:text-slate-400">
                        {m.supporting && <span>{t('support.findSupport.alreadySupporting')}</span>}
                        {m.onDuty && <span>{t('support.findSupport.onDuty')}</span>}
                        <span>{t('support.findSupport.openCases', { count: m.openCases })}</span>
                        {m.daysOff > 0 && <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400"><CalendarOff className="h-3 w-3" />{t('support.findSupport.absent', { days: m.daysOff, total: m.workingDays })}</span>}
                      </span>
                    </span>
                    {skillIds.length > 0 && <SkillLevelBadge level={Math.min(5, Math.max(0, m.maxLevel)) as SkillLevel} />}
                  </label>
                </li>
              ))}
            </ul>
          )}

          <div className="space-y-2">
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
              <input type="checkbox" checked={sendMail} onChange={(e) => setSendMail(e.target.checked)} />
              {t('support.findSupport.sendMail')}
            </label>
            {sendMail && (
              <textarea rows={3} className="form-textarea text-[13px]" value={note} maxLength={2000} placeholder={t('support.findSupport.notePlaceholder')}
                onChange={(e) => setNote(e.target.value)} aria-label={t('support.findSupport.note')} />
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}
