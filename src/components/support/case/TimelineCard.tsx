// Timeline of a case, newest first: mails (loaded live, never stored), board activity and team notes.
// Entries newer than the last visit get a left bar + "Neu" (UX spec §7).
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Activity, AlertTriangle, ChevronDown, ChevronRight, ExternalLink, FlaskConical, History, MoreHorizontal, Paperclip, Pencil, Trash2,
} from 'lucide-react'
import Card from '@/components/ui/Card'
import Button from '@/components/ui/Button'
import Badge from '@/components/ui/Badge'
import Tabs from '@/components/ui/Tabs'
import Avatar from '@/components/ui/Avatar'
import Skeleton from '@/components/ui/Skeleton'
import DropdownMenu from '@/components/ui/DropdownMenu'
import ConfirmDialog from '@/components/ui/ConfirmDialog'
import MentionInput, { renderWithMentions } from '@/components/ui/MentionInput'
import { useStore } from '@/store'
import { useAuthStore } from '@/store/auth'
import { useSupportStore } from '@/store/support'
import type { SupportCaseType, SupportConversation, SupportEvent, SupportNote } from '@/types'
import { absolute, ago, eventText } from '../supportFormat'

type TimelineFilter = 'all' | 'mails' | 'notes' | 'activity'

export type ConversationState = { kind: 'loading' } | { kind: 'error' } | { kind: 'ok'; items: SupportConversation[] }

type Entry =
  | { kind: 'mail'; at: string; id: string; mail: SupportConversation }
  | { kind: 'note'; at: string; id: string; note: SupportNote }
  | { kind: 'event'; at: string; id: string; event: SupportEvent }

/** Events that are shown as mail or note entries instead */
const HIDDEN_EVENTS = new Set(['inbound_mail', 'note_added'])

interface TimelineCardProps {
  caseType: SupportCaseType
  conversations: ConversationState
  events: SupportEvent[]
  notes: SupportNote[]
  lastReadAt: string | null
  sdpUrl?: string
  canWrite: boolean
  onRetryConversations: () => void
  onAddNote: (content: string) => Promise<void>
  onUpdateNote: (id: string, content: string) => Promise<void>
  onDeleteNote: (id: string) => Promise<void>
}

export default function TimelineCard(props: TimelineCardProps) {
  const { caseType, conversations, events, notes, lastReadAt, sdpUrl, canWrite, onRetryConversations, onAddNote } = props
  const { t } = useTranslation()
  const members = useStore((s) => s.members)
  const [filter, setFilter] = useState<TimelineFilter>('all')
  const [draft, setDraft] = useState('')
  const [saving, setSaving] = useState(false)

  const entries = useMemo(() => {
    const list: Entry[] = []
    if (conversations.kind === 'ok' && (filter === 'all' || filter === 'mails')) {
      for (const m of conversations.items) list.push({ kind: 'mail', at: m.sentAt, id: `m-${m.id}`, mail: m })
    }
    if (filter === 'all' || filter === 'notes') for (const n of notes) list.push({ kind: 'note', at: n.createdAt, id: `n-${n.id}`, note: n })
    if (filter === 'all' || filter === 'activity') {
      for (const e of events) if (!HIDDEN_EVENTS.has(e.kind)) list.push({ kind: 'event', at: e.createdAt, id: `e-${e.id}`, event: e })
    }
    return list.sort((a, b) => b.at.localeCompare(a.at))
  }, [conversations, events, notes, filter])

  const isNew = (at: string) => !!lastReadAt && at > lastReadAt

  async function saveNote() {
    if (!draft.trim()) return
    setSaving(true)
    try {
      await onAddNote(draft.trim())
      setDraft('')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Card
      padding={false}
      icon={<History />}
      title={t('support.timeline.title')}
      action={
        <Tabs<TimelineFilter>
          variant="pills"
          size="sm"
          aria-label={t('support.timeline.filter')}
          value={filter}
          onChange={setFilter}
          items={[
            { value: 'all', label: t('support.timeline.all') },
            { value: 'mails', label: t('support.timeline.mails') },
            { value: 'notes', label: t('support.timeline.notes') },
            { value: 'activity', label: t('support.timeline.activity') },
          ]}
        />
      }
    >
      <div className="px-5 pb-4 pt-3">
        {canWrite && (filter === 'all' || filter === 'notes') && (
          <div className="mb-2 space-y-2">
            <MentionInput
              value={draft}
              onChange={setDraft}
              members={members}
              rows={2}
              placeholder={t('support.timeline.notePlaceholder')}
              onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void saveNote() } }}
            />
            {draft.trim() && (
              <div className="flex justify-end gap-2">
                <Button variant="ghost" size="xs" onClick={() => setDraft('')}>{t('common.cancel')}</Button>
                <Button variant="secondary" size="xs" loading={saving} onClick={saveNote}>{t('support.timeline.saveNote')}</Button>
              </div>
            )}
          </div>
        )}

        {(filter === 'all' || filter === 'mails') && conversations.kind === 'loading' && (
          <div className="space-y-3 py-3">
            {[0, 1].map((i) => (
              <div key={i} className="flex gap-3">
                <Skeleton className="h-8 w-8 rounded-full" />
                <div className="flex-1 space-y-2"><Skeleton className="h-3 w-1/3" /><Skeleton className="h-3 w-full" /><Skeleton className="h-3 w-2/3" /></div>
              </div>
            ))}
          </div>
        )}
        {(filter === 'all' || filter === 'mails') && conversations.kind === 'error' && (
          <div className="my-2 flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">{t('support.timeline.conversationError')}</span>
            <Button variant="secondary" size="xs" onClick={onRetryConversations}>{t('common.retry')}</Button>
            {sdpUrl && <Button variant="ghost" size="xs" icon={<ExternalLink />} onClick={() => window.open(sdpUrl, '_blank', 'noopener')}>{t('support.case.openInSdp')}</Button>}
          </div>
        )}

        {entries.length === 0 && conversations.kind !== 'loading' ? (
          <p className="py-6 text-center text-sm text-slate-500 dark:text-slate-400">{t('support.timeline.empty')}</p>
        ) : (
          <ol>
            {entries.map((e) => {
              const fresh = isNew(e.at)
              if (e.kind === 'event') return <EventRow key={e.id} event={e.event} caseType={caseType} fresh={fresh} />
              if (e.kind === 'note') return <NoteRow key={e.id} note={e.note} fresh={fresh} {...props} />
              return <MailRow key={e.id} mail={e.mail} fresh={fresh} />
            })}
          </ol>
        )}
      </div>
    </Card>
  )
}

const rowCls = (fresh: boolean) =>
  `border-t border-slate-100 first:border-t-0 dark:border-slate-800 ${fresh ? '-ml-3.5 border-l-2 border-l-indigo-500 pl-3' : ''}`

function NewBadge() {
  const { t } = useTranslation()
  return <Badge variant="indigo" label={t('support.timeline.new')} />
}

function Initials({ name }: { name: string }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('') || '?'
  return (
    <span aria-hidden className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-slate-200 text-xs font-semibold text-slate-600 dark:bg-slate-700 dark:text-slate-300">
      {initials}
    </span>
  )
}

function MailRow({ mail, fresh }: { mail: SupportConversation; fresh: boolean }) {
  const { t } = useTranslation()
  const settings = useSupportStore((s) => s.settings)
  const [quoted, setQuoted] = useState(false)
  const name = mail.from?.name || mail.from?.email || t('support.timeline.unknownSender')
  const role = senderRole(mail, settings?.config)

  return (
    <li className={`flex gap-3 py-3 ${rowCls(fresh)}`}>
      <Initials name={name} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-slate-800 dark:text-slate-200">{name}</span>
          <Badge variant="outline" label={t(`support.timeline.role.${role}`)} />
          {fresh && <NewBadge />}
          <span className="ml-auto text-xs text-slate-400 dark:text-slate-500" title={absolute(mail.sentAt)}>{ago(t, mail.sentAt)}</span>
        </div>
        {mail.subject && <p className="truncate text-xs text-slate-500 dark:text-slate-400">{mail.subject}</p>}
        {mail.direction === 'out' && mail.to.length > 0 && (
          <p className="truncate text-xs text-slate-500 dark:text-slate-400">{t('support.timeline.to', { to: mail.to.map((p) => p.name || p.email).join(', ') })}</p>
        )}
        {mail.bodyText && <p className="mt-1.5 whitespace-pre-line break-words text-[13px] text-slate-700 dark:text-slate-300">{mail.bodyText}</p>}
        {quoted && mail.quotedText && (
          <p className="mt-2 whitespace-pre-line break-words border-l-2 border-slate-200 pl-3 text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">{mail.quotedText}</p>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
          {mail.quotedText && (
            <button type="button" className="inline-flex items-center gap-1 hover:text-slate-800 dark:hover:text-slate-200" onClick={() => setQuoted((q) => !q)} aria-expanded={quoted}>
              {quoted ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
              {quoted ? t('support.timeline.hideQuoted') : t('support.timeline.showQuoted')}
            </button>
          )}
          {mail.hasAttachments && (
            <span className="inline-flex items-center gap-1"><Paperclip className="h-3 w-3" />{t('support.timeline.attachments')}</span>
          )}
          {mail.webUrl && (
            <a href={mail.webUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-indigo-600 hover:underline dark:text-indigo-400">
              {t('support.timeline.viewInSdp')}<ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      </div>
    </li>
  )
}

/** Who wrote a mail: our team account / dev address = team, other internal addresses = support, external = customer */
function senderRole(mail: SupportConversation, cfg?: { queue: { teamAccount: { email: string } }; mail: { internalDomains: string[] }; inquiryDetection: { conversationScan: { devAddresses: string[] } } }): 'team' | 'support' | 'customer' | 'system' {
  if (mail.direction === 'system') return 'system'
  const email = mail.from?.email?.toLowerCase() ?? ''
  if (!cfg || !email) return mail.direction === 'out' ? 'team' : 'support'
  const own = [cfg.queue.teamAccount.email, ...cfg.inquiryDetection.conversationScan.devAddresses].map((x) => x.toLowerCase())
  if (own.includes(email)) return 'team'
  const domain = email.split('@')[1] ?? ''
  if (cfg.mail.internalDomains.some((d) => d.toLowerCase().replace(/^@/, '') === domain)) return 'support'
  return mail.direction === 'out' ? 'team' : 'customer'
}

function EventRow({ event, caseType, fresh }: { event: SupportEvent; caseType: SupportCaseType; fresh: boolean }) {
  const { t } = useTranslation()
  const actor = event.actorType === 'user' && event.actorName ? event.actorName : t(`support.timeline.actor.${event.actorType}`)
  return (
    <li className={`flex items-center gap-2 py-2 text-xs text-slate-500 dark:text-slate-400 ${rowCls(fresh)}`}>
      <Activity className="h-3 w-3 shrink-0" />
      <span className="min-w-0 flex-1">
        {eventText(t, event, caseType)}
        <span className="text-slate-400 dark:text-slate-500"> · {actor}</span>
      </span>
      {event.kind === 'command_executed' && event.data?.dryRun === true && <Badge variant="default" icon={<FlaskConical />} label={t('support.timeline.dryRun')} />}
      {fresh && <NewBadge />}
      <span className="shrink-0 text-slate-400 dark:text-slate-500" title={absolute(event.createdAt)}>{ago(t, event.createdAt)}</span>
    </li>
  )
}

function NoteRow({ note, fresh, canWrite, onUpdateNote, onDeleteNote }: { note: SupportNote; fresh: boolean } & TimelineCardProps) {
  const { t } = useTranslation()
  const members = useStore((s) => s.members)
  const allMembers = useStore((s) => s.allMembers)
  const user = useAuthStore((s) => s.user)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(note.content)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const mine = !!user && (note.userId === user.id || user.role === 'admin')
  const author = allMembers.find((m) => m.name === note.authorName)

  async function save() {
    if (!text.trim()) return
    setBusy(true)
    try {
      await onUpdateNote(note.id, text.trim())
      setEditing(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className={`flex gap-3 py-3 ${rowCls(fresh)}`}>
      {author ? <Avatar name={author.name} color={author.avatarColor} size="sm" /> : <Initials name={note.authorName} />}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-slate-800 dark:text-slate-200">{note.authorName}</span>
          <Badge variant="default" label={t('support.timeline.teamNote')} />
          {fresh && <NewBadge />}
          <span className="ml-auto text-xs text-slate-400 dark:text-slate-500" title={absolute(note.createdAt)}>{ago(t, note.createdAt)}</span>
          {canWrite && mine && !editing && (
            <DropdownMenu
              width="w-40"
              trigger={(p) => <button {...p} type="button" aria-label={t('common.moreActions')} className="rounded p-0.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800"><MoreHorizontal className="h-4 w-4" /></button>}
              items={[
                { label: t('common.edit'), icon: <Pencil />, onClick: () => { setText(note.content); setEditing(true) } },
                { label: t('common.delete'), icon: <Trash2 />, danger: true, onClick: () => setConfirm(true) },
              ]}
            />
          )}
        </div>
        {editing ? (
          <div className="mt-1.5 space-y-2">
            <MentionInput value={text} onChange={setText} members={members} rows={3} autoFocus
              onKeyDown={(e) => { if (e.key === 'Escape') setEditing(false) }} />
            <div className="flex justify-end gap-2">
              <Button variant="ghost" size="xs" onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
              <Button variant="secondary" size="xs" loading={busy} onClick={save}>{t('common.save')}</Button>
            </div>
          </div>
        ) : (
          <div className="mt-1 break-words text-[13px] text-slate-700 dark:text-slate-300">{renderWithMentions(note.content, allMembers)}</div>
        )}
      </div>
      <ConfirmDialog
        isOpen={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={async () => { await onDeleteNote(note.id); setConfirm(false) }}
        title={t('support.timeline.deleteNoteTitle')}
        message={t('support.timeline.deleteNoteMessage')}
        confirmLabel={t('common.delete')}
        variant="danger"
      />
    </li>
  )
}
