// Case detail /support/cases/:caseId (UX spec §7): state, checklist, timeline + support system and Azure cards.
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  AlertTriangle, ArrowLeftRight, Bug, CalendarPlus, CheckCircle2, ChevronDown, ExternalLink, Flame, Mail, MoreHorizontal, Package,
  Play, RefreshCw, Reply, SearchX, Undo2, UserPlus, Users, Wrench, XCircle,
} from 'lucide-react'
import Page from '@/components/ui/Page'
import PageHeader from '@/components/ui/PageHeader'
import Button from '@/components/ui/Button'
import Badge from '@/components/ui/Badge'
import Chip from '@/components/ui/Chip'
import Select from '@/components/ui/Select'
import Skeleton from '@/components/ui/Skeleton'
import EmptyState from '@/components/ui/EmptyState'
import DropdownMenu from '@/components/ui/DropdownMenu'
import ReadOnlyBanner from '@/components/ui/ReadOnlyBanner'
import AvatarStack from '@/components/dashboard/AvatarStack'
import ChecklistCard, { isSupportedAction, stepActionLabel } from '@/components/support/case/ChecklistCard'
import ReplyDialog from '@/components/support/ReplyDialog'
import CommandDialog from '@/components/support/CommandDialog'
import FindSupportDialog from '@/components/support/FindSupportDialog'
import CommitmentEditor from '@/components/support/CommitmentEditor'
import TimelineCard, { type ConversationState } from '@/components/support/case/TimelineCard'
import { AzureCard, CommitmentCard, KnownErrorsCard, SdpCard } from '@/components/support/case/SideCards'
import { CaseNumber, CommitmentChip, LaneBadge, TypeAndFlags } from '@/components/support/CaseBits'
import { CASE_TYPES, FLAGS, FLAG_META, LANE_META, LANE_ORDER } from '@/components/support/supportMeta'
import { absolute, since } from '@/components/support/supportFormat'
import { ApiError, supportApi } from '@/api/client'
import { useStore } from '@/store'
import { useAuthStore } from '@/store/auth'
import { useSupportStore } from '@/store/support'
import { usePagePermission } from '@/hooks/usePagePermission'
import { toast } from '@/store/toast'
import type {
  SupportCaseDetail, SupportCasePatch, SupportCaseType, SupportCommandAvailability, SupportCommandId, SupportEvent, SupportFlag, SupportLane,
} from '@/types'

/** Commands in "more actions" (order of the UX spec §7) */
const MENU_COMMANDS: Array<{ id: SupportCommandId; icon: typeof Mail }> = [
  { id: 'take_over', icon: ArrowLeftRight },
  { id: 'mark_waiting_for_dev', icon: Wrench },
  { id: 'request_info', icon: Mail },
  { id: 'answer_inquiry', icon: Reply },
  { id: 'return_to_first_level', icon: Undo2 },
  { id: 'hand_to_release_notes', icon: Package },
  { id: 'notify_hotfix', icon: Package },
  { id: 'redirect_dcm', icon: XCircle },
  { id: 'escalate_acute', icon: Flame },
]

export default function SupportCasePage() {
  const { t } = useTranslation()
  const { caseId = '' } = useParams()
  const navigate = useNavigate()
  const teamId = useAuthStore((s) => s.currentTeamId)
  const { canWrite, isReadOnly } = usePagePermission('support')
  const { canWrite: canWriteKnownErrors } = usePagePermission('known-errors')
  const settings = useSupportStore((s) => s.settings)
  const loadSettings = useSupportStore((s) => s.loadSettings)
  const markRead = useSupportStore((s) => s.markRead)
  const replaceInLists = useSupportStore((s) => s.patchCase)
  const [detail, setDetail] = useState<SupportCaseDetail | null>(null)
  const [error, setError] = useState<'not_found' | 'error' | null>(null)
  const [events, setEvents] = useState<SupportEvent[]>([])
  const [conversations, setConversations] = useState<ConversationState>({ kind: 'loading' })
  const [refreshing, setRefreshing] = useState(false)
  const [bugFormOpened, setBugFormOpened] = useState(false)
  const [commands, setCommands] = useState<SupportCommandAvailability[]>([])
  const [reply, setReply] = useState<{ open: boolean; template?: string }>({ open: false })
  const [command, setCommand] = useState<SupportCommandId | null>(null)
  const [findOpen, setFindOpen] = useState(false)
  /** Where the commitment form is open: in the state card or in the side card */
  const [cmEditor, setCmEditor] = useState<null | 'stand' | 'side'>(null)
  const [searchParams, setSearchParams] = useSearchParams()
  /** lastReadAt of the first load: "Neu" markers stay while the user is on the page */
  const firstReadAt = useRef<string | null | undefined>(undefined)

  useEffect(() => {
    if (teamId && !settings) void loadSettings(teamId)
  }, [teamId, settings, loadSettings])

  const loadDetail = useCallback(async () => {
    try {
      const [d, ev, cmds] = await Promise.all([supportApi.caseDetail(caseId), supportApi.caseEvents(caseId), supportApi.commands(caseId).catch(() => [])])
      setDetail(d)
      setEvents(ev)
      setCommands(cmds)
      setError(null)
      if (firstReadAt.current === undefined) {
        firstReadAt.current = d.lastReadAt
        // Opening the case marks it as read – after loading, not on hover
        if (d.case.unreadCount > 0 || !d.lastReadAt) void markRead(caseId).catch(() => undefined)
      }
    } catch (err) {
      setError(err instanceof ApiError && err.status === 404 ? 'not_found' : 'error')
    }
  }, [caseId, markRead])

  const loadConversations = useCallback(async (fresh = false) => {
    setConversations({ kind: 'loading' })
    try {
      setConversations({ kind: 'ok', items: await supportApi.conversations(caseId, fresh) })
    } catch {
      setConversations({ kind: 'error' })
    }
  }, [caseId])

  useEffect(() => {
    firstReadAt.current = undefined
    setDetail(null)
    setBugFormOpened(false)
    void loadDetail()
    void loadConversations()
  }, [caseId, teamId, loadDetail, loadConversations])

  async function patch(data: SupportCasePatch, successMsg?: string) {
    try {
      await replaceInLists(caseId, data)
      await loadDetail()
      if (successMsg) toast.success(successMsg)
    } catch {
      toast.error(t('common.saveError'))
    }
  }

  async function refresh() {
    setRefreshing(true)
    try {
      await supportApi.refreshCase(caseId)
      await Promise.all([loadDetail(), loadConversations(true)])
      toast.success(t('support.sync.done'))
    } catch {
      toast.error(t('support.case.refreshFailed'))
    } finally {
      setRefreshing(false)
    }
  }

  /** Opens the prefilled Azure DevOps form in a new tab (opened synchronously against popup blockers) */
  async function createBug() {
    const win = window.open('', '_blank')
    try {
      const { url } = await supportApi.prefillUrl(caseId)
      if (win) { win.opener = null; win.location.href = url } else window.open(url, '_blank', 'noopener')
      setBugFormOpened(true)
    } catch {
      win?.close()
      toast.error(t('support.azure.prefillError'))
    }
  }

  /** Runs a step action from the checklist or the header: compose:<template>, command:<id>, … */
  function runAction(action: string) {
    const [kind, arg] = action.split(':')
    if (kind === 'azure_prefill') void createBug()
    else if (kind === 'compose') setReply({ open: true, template: arg })
    else if (kind === 'command') setCommand(arg as SupportCommandId)
    else if (kind === 'findSupport') setFindOpen(true)
    else if (kind === 'markPrivateHotfixReady') void hotfixReady()
  }

  async function hotfixReady() {
    try {
      await supportApi.hotfixReady(caseId)
      await loadDetail()
      toast.success(t('support.case.hotfixReadyDone'))
    } catch {
      toast.error(t('common.saveError'))
    }
  }

  async function saveCommitment(data: NonNullable<SupportCasePatch['commitment']> | null) {
    await patch({ commitment: data }, t('common.saved'))
    setCmEditor(null)
  }

  // Deep links from the overview: ?reply=<template|1> or ?command=<id> open the dialog once
  useEffect(() => {
    if (!detail || !canWrite) return
    const r = searchParams.get('reply')
    const cmd = searchParams.get('command')
    if (!r && !cmd) return
    if (r) setReply({ open: true, template: r === '1' ? undefined : r })
    if (cmd) setCommand(cmd as SupportCommandId)
    const next = new URLSearchParams(searchParams)
    next.delete('reply')
    next.delete('command')
    setSearchParams(next, { replace: true })
  }, [detail, canWrite, searchParams, setSearchParams])

  function goBack() {
    // Back with the filters the user came from (board/list keep them in the URL)
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0
    if (idx > 0) navigate(-1)
    else navigate('/support')
  }

  const back = { onClick: goBack, label: t('support.title') }

  if (error) {
    return (
      <Page size="wide">
        <PageHeader back={back} title={t('support.case.title')} />
        <div className="surface">
          {error === 'not_found' ? (
            <EmptyState icon={<SearchX />} title={t('support.case.notFound')} action={<Button variant="secondary" onClick={() => navigate('/support?tab=cases')}>{t('support.case.toBoard')}</Button>} />
          ) : (
            <EmptyState icon={<AlertTriangle />} title={t('support.case.loadError')} action={<Button variant="secondary" onClick={() => void loadDetail()}>{t('common.retry')}</Button>} />
          )}
        </div>
      </Page>
    )
  }

  if (!detail) {
    return (
      <Page size="wide">
        <PageHeader back={back} title={<Skeleton className="h-7 w-96 max-w-full" />} documentTitle={t('support.case.title')} />
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="space-y-4"><Skeleton className="h-36 rounded-xl" /><Skeleton className="h-64 rounded-xl" /><Skeleton className="h-64 rounded-xl" /></div>
          <div className="space-y-4"><Skeleton className="h-72 rounded-xl" /><Skeleton className="h-32 rounded-xl" /></div>
        </div>
      </Page>
    )
  }

  const c = detail.case
  const current = detail.checklist.steps.find((s) => s.current)
  // One primary action: the action of the current checklist step (when the UI can run it)
  const primaryAction = !canWrite || !isSupportedAction(current?.action) ? undefined
    : current!.action === 'azure_prefill' ? (detail.azure.prefillAvailable && !c.azure.length && c.type !== 'inquiry' ? current!.action : undefined)
      : current!.action
  const commandState = (id: SupportCommandId) => commands.find((x) => x.id === id)
  const systemName = t(`support.system.${settings?.config.connection.kind === 'mock' ? 'mock' : 'sdp'}`)

  return (
    <Page size="wide">
      <PageHeader
        back={back}
        title={c.subject}
        documentTitle={`#${c.displayId} · ${c.subject}`}
        meta={
          <div className="flex flex-wrap items-center gap-1.5">
            {detail.sdpUrl ? (
              <a href={detail.sdpUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded hover:underline" title={t('support.case.openInSdp')}>
                <CaseNumber displayId={c.displayId} className="text-slate-800 dark:text-slate-200" />
                <ExternalLink className="h-3 w-3 text-slate-400" />
              </a>
            ) : <CaseNumber displayId={c.displayId} />}
            <TypeAndFlags c={c} />
            <LaneBadge lane={c.lane} />
            {c.externalStatus && <Badge variant="outline" label={t('support.case.sdpStatus', { status: c.externalStatus })} />}
          </div>
        }
        actions={
          <>
            <DropdownMenu
              trigger={(p) => <Button {...p} variant="secondary" size="sm" icon={<MoreHorizontal />} iconRight={<ChevronDown />}>{t('support.case.moreActions')}</Button>}
              width="w-72"
              items={[
                canWrite && { label: c.commitment ? t('support.commitment.change') : t('support.commitment.set'), icon: <CalendarPlus />, onClick: () => setCmEditor('stand') },
                canWrite && { label: t('support.findSupport.title'), icon: <Users />, onClick: () => setFindOpen(true) },
                canWrite && c.isPrivateHotfix && !c.privateHotfixReadyAt && { label: t('support.case.hotfixReady'), icon: <Package />, onClick: () => void hotfixReady() },
                canWrite && { type: 'divider' as const },
                ...(canWrite ? MENU_COMMANDS.filter(({ id }) => commandState(id)?.applies).map(({ id, icon: Icon }) => {
                  const unmet = commandState(id)?.unmet ?? []
                  return {
                    label: t(`support.command.name.${id}`),
                    icon: <Icon />,
                    hint: unmet.length > 0 ? t('support.command.unmetShort') : undefined,
                    onClick: () => setCommand(id),
                  }
                }) : []),
                canWrite && { type: 'divider' as const },
                canWrite && c.lane !== 'done' && { label: t('support.case.markDone'), icon: <CheckCircle2 />, onClick: () => void patch({ lane: 'done' }, t('support.case.markedDone')) },
                !!detail.sdpUrl && { label: t('support.case.openInSdp'), icon: <ExternalLink />, onClick: () => window.open(detail.sdpUrl, '_blank', 'noopener') },
                canWrite && { label: t('support.case.refresh'), icon: <RefreshCw />, onClick: () => void refresh() },
              ]}
            />
            {canWrite && <Button variant="secondary" size="sm" icon={<Reply />} onClick={() => setReply({ open: true })}>{t('support.reply.title')}</Button>}
            {primaryAction && (
              <Button variant="primary" size="sm" icon={primaryAction === 'azure_prefill' ? <Bug /> : <Play />} onClick={() => runAction(primaryAction)}>
                {stepActionLabel(t, primaryAction)}
              </Button>
            )}
          </>
        }
      />

      <div className="space-y-4">
        {isReadOnly && <ReadOnlyBanner />}
        {refreshing && <p className="flex items-center gap-2 text-xs text-slate-500"><RefreshCw className="h-3 w-3 animate-spin" />{t('support.case.refreshing')}</p>}
        {c.leftTeam && (
          <div role="status" className="flex flex-wrap items-center gap-3 rounded-xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="min-w-0 flex-1">{t('support.case.leftTeamLong', { now: c.technicianName ?? c.groupName ?? '–' })}</span>
            {canWrite && <Button variant="secondary" size="xs" onClick={() => void patch({ lane: 'done' }, t('support.case.markedDone'))}>{t('support.case.markDone')}</Button>}
          </div>
        )}

        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="min-w-0 space-y-4">
            <StandCard
              detail={detail}
              canWrite={canWrite}
              onPatch={patch}
              editingCommitment={cmEditor === 'stand'}
              onEditCommitment={(open) => setCmEditor(open ? 'stand' : null)}
              onSaveCommitment={saveCommitment}
              onFindSupport={() => setFindOpen(true)}
            />
            <ChecklistCard
              checklist={detail.checklist}
              canWrite={canWrite}
              prefillAvailable={detail.azure.prefillAvailable}
              onToggle={(step, done) => patch({ checklist: { step, done } })}
              onCheck={(step, check, done) => patch({ checklist: { step, checks: { [check]: done } } })}
              onCreateBug={createBug}
              onAction={runAction}
            />
            <TimelineCard
              caseType={c.type}
              conversations={conversations}
              events={events}
              notes={detail.notes}
              lastReadAt={firstReadAt.current ?? null}
              sdpUrl={detail.sdpUrl}
              canWrite={canWrite}
              onRetryConversations={() => void loadConversations(true)}
              onAddNote={async (content) => {
                try { await supportApi.addNote(caseId, content); await loadDetail() } catch { toast.error(t('common.saveError')); throw new Error('note') }
              }}
              onUpdateNote={async (id, content) => {
                try { await supportApi.updateNote(caseId, id, content); await loadDetail() } catch { toast.error(t('common.saveError')) }
              }}
              onDeleteNote={async (id) => {
                try { await supportApi.deleteNote(caseId, id); await loadDetail(); toast.success(t('common.deleted')) } catch { toast.error(t('common.deleteError')) }
              }}
            />
          </div>
          <aside className="space-y-4 lg:sticky lg:top-6">
            <SdpCard c={c} sdpUrl={detail.sdpUrl} systemName={systemName} />
            <AzureCard
              detail={detail}
              canWrite={canWrite}
              onCreateBug={createBug}
              bugFormOpened={bugFormOpened}
              onDetect={async () => {
                try {
                  const r = await supportApi.detectAzure(caseId)
                  await loadDetail()
                  if (r.linked > 0) toast.success(t('support.azure.detected', { count: r.linked }))
                  else toast.info(t('support.azure.nothingFound'))
                } catch {
                  toast.error(t('support.azure.error'))
                }
              }}
              onLink={async (ref) => {
                try {
                  await supportApi.linkWorkItem(caseId, ref)
                  await loadDetail()
                  toast.success(t('support.azure.linked', { id: ref }))
                } catch (err) {
                  toast.error(err instanceof ApiError && err.code === 'not_found' ? t('support.azure.itemNotFound', { id: ref }) : t('support.azure.error'))
                  throw err
                }
              }}
              onUnlink={async (l) => {
                try {
                  await supportApi.unlink(caseId, l.id)
                  await loadDetail()
                } catch {
                  toast.error(t('common.deleteError'))
                }
              }}
            />
            <CommitmentCard
              c={c}
              canWrite={canWrite}
              editing={cmEditor === 'side'}
              onEdit={(open) => setCmEditor(open ? 'side' : null)}
              onSave={saveCommitment}
              onInform={() => setReply({ open: true, template: 'date_changed' })}
            />
            <KnownErrorsCard
              c={c}
              links={detail.links}
              canCreate={canWriteKnownErrors}
              canUnlink={canWrite}
              onUnlink={async (l) => {
                try {
                  await supportApi.unlink(caseId, l.id)
                  await loadDetail()
                } catch {
                  toast.error(t('common.deleteError'))
                }
              }}
            />
          </aside>
        </div>
      </div>

      {canWrite && (
        <>
          <ReplyDialog
            caseId={caseId}
            displayId={c.displayId}
            subject={c.subject}
            sdpUrl={detail.sdpUrl}
            open={reply.open}
            initialTemplate={reply.template}
            onClose={() => setReply({ open: false })}
            onSent={() => { void loadDetail(); void loadConversations(true); void useSupportStore.getState().reloadAll() }}
          />
          <CommandDialog
            caseId={caseId}
            displayId={c.displayId}
            commandId={command}
            commitment={c.commitment ?? null}
            onClose={() => setCommand(null)}
            onDone={() => { void loadDetail(); void useSupportStore.getState().reloadAll() }}
            onNext={(id) => setCommand(id)}
          />
          <FindSupportDialog c={c} open={findOpen} onClose={() => setFindOpen(false)} onDone={() => void loadDetail()} />
        </>
      )}
    </Page>
  )
}

// ─── State card ("Stand") ─────────────────────────────────────────────────────

function StandCard({ detail, canWrite, onPatch, editingCommitment, onEditCommitment, onSaveCommitment, onFindSupport }: {
  detail: SupportCaseDetail
  canWrite: boolean
  onPatch: (d: SupportCasePatch) => Promise<void>
  editingCommitment: boolean
  onEditCommitment: (open: boolean) => void
  onSaveCommitment: (data: NonNullable<SupportCasePatch['commitment']> | null) => Promise<void>
  onFindSupport: () => void
}) {
  const { t } = useTranslation()
  const members = useStore((s) => s.members)
  const c = detail.case
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(c.nextStep)
  const suggestionKey = detail.checklist.currentStepKey
  const suggestion = suggestionKey ? t(`support.playbook.${c.type}.steps.${suggestionKey}`, { defaultValue: '' }) : ''
  const people = members.filter((m) => c.supportMemberIds.includes(m.id))

  useEffect(() => setText(c.nextStep), [c.nextStep])

  async function saveNext() {
    setEditing(false)
    if (text.trim() !== c.nextStep) await onPatch({ nextStep: text.trim() })
  }

  function toggleMember(id: string) {
    const ids = c.supportMemberIds.includes(id) ? c.supportMemberIds.filter((x) => x !== id) : [...c.supportMemberIds, id]
    void onPatch({ supportMemberIds: ids })
  }

  return (
    <section className="surface">
      <div className="grid gap-5 px-5 py-4 md:grid-cols-[1fr_1.4fr_1fr]">
        <div>
          <div className="section-label mb-1.5">{t('support.case.ballAt')}</div>
          {canWrite ? (
            <div className="flex items-center gap-2">
              <span className={`h-2 w-2 shrink-0 rounded-full ${LANE_META[c.lane].dotCls}`} aria-hidden />
              <Select size="sm" value={c.lane} onChange={(e) => void onPatch({ lane: e.target.value as SupportLane })} aria-label={t('support.case.ballAt')} wrapperClassName="min-w-0 flex-1">
                {LANE_ORDER.map((l) => <option key={l} value={l}>{t(LANE_META[l].labelKey)}</option>)}
              </Select>
            </div>
          ) : <LaneBadge lane={c.lane} />}
          <div className="mt-1 text-xs text-slate-400 dark:text-slate-500" title={absolute(c.laneChangedAt)}>{since(t, c.laneChangedAt)}</div>
        </div>

        <div className="min-w-0">
          <div className="section-label mb-1.5">{t('support.case.nextStep')}</div>
          {editing ? (
            <input
              className="form-input h-8 w-full text-[13px]"
              value={text}
              maxLength={500}
              autoFocus
              onChange={(e) => setText(e.target.value)}
              onBlur={() => void saveNext()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); void saveNext() }
                if (e.key === 'Escape') { setText(c.nextStep); setEditing(false) }
              }}
              aria-label={t('support.case.nextStep')}
            />
          ) : canWrite ? (
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="w-full rounded-md px-1 py-0.5 -mx-1 text-left text-[13px] text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:text-slate-200 dark:hover:bg-slate-800/50"
              title={t('support.case.editNextStep')}
            >
              {c.nextStep || <span className="text-slate-400 dark:text-slate-500">{t('support.case.nextStepEmpty')}</span>}
            </button>
          ) : (
            <p className="text-[13px] text-slate-800 dark:text-slate-200">{c.nextStep || suggestion || '–'}</p>
          )}
          {canWrite && !editing && suggestion && suggestion !== c.nextStep && (
            <button type="button" className="mt-1 text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => void onPatch({ nextStep: suggestion })}>
              {t('support.case.takeSuggestion', { step: suggestion })}
            </button>
          )}
        </div>

        <div>
          <div className="section-label mb-1.5">{t('support.case.commitment')}</div>
          {editingCommitment ? (
            <CommitmentEditor idPrefix="stand-cm" commitment={c.commitment} onCancel={() => onEditCommitment(false)} onSave={onSaveCommitment} />
          ) : c.commitment ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <CommitmentChip c={c} />
              {canWrite && <Button size="xs" variant="ghost" onClick={() => onEditCommitment(true)}>{t('support.commitment.change')}</Button>}
            </div>
          ) : canWrite ? (
            <Button size="xs" variant="subtle" icon={<CalendarPlus />} onClick={() => onEditCommitment(true)}>{t('support.commitment.set')}</Button>
          ) : <span className="text-[13px] text-slate-400 dark:text-slate-500">{t('support.commitment.noneShort')}</span>}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2.5 border-t border-slate-100 px-5 py-3 dark:border-slate-800">
        <span className="text-xs text-slate-500 dark:text-slate-400">{t('support.case.type')}</span>
        {canWrite ? (
          <Select size="sm" value={c.type} onChange={(e) => void onPatch({ type: e.target.value as SupportCaseType })} aria-label={t('support.case.type')}>
            {CASE_TYPES.map((ty) => <option key={ty} value={ty}>{t(`support.type.${ty}`)}</option>)}
          </Select>
        ) : <TypeAndFlags c={{ ...c, isAcute: false, isPrivateHotfix: false, isViewerTopic: false, needsCustomerDocument: false }} />}
        <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">{t('support.case.flags')}</span>
        {FLAGS.map((f: SupportFlag) => {
          const Icon = FLAG_META[f].icon
          return (
            <Chip key={f} active={c[f]} icon={<Icon />} disabled={!canWrite} aria-pressed={c[f]} onClick={() => void onPatch({ [f]: !c[f] })}>
              {t(FLAG_META[f].labelKey)}
            </Chip>
          )
        })}
        <span className="flex-1" />
        <span className="text-xs text-slate-500 dark:text-slate-400">{t('support.case.support')}</span>
        {people.length > 0 ? (
          <span className="flex items-center gap-1.5 text-[13px] text-slate-700 dark:text-slate-300">
            <AvatarStack people={people} size="2xs" />
            <span className="max-w-[180px] truncate">{people.map((p) => p.name).join(', ')}</span>
          </span>
        ) : <span className="text-[13px] text-slate-400 dark:text-slate-500">–</span>}
        {canWrite && (
          <DropdownMenu
            width="w-60"
            trigger={(p) => <Button {...p} variant="ghost" size="xs" icon={<UserPlus />}>{t('support.case.assignSupport')}</Button>}
            items={members.filter((m) => m.isActive).map((m) => ({
              label: m.name,
              checked: c.supportMemberIds.includes(m.id),
              onClick: () => toggleMember(m.id),
            }))}
          />
        )}
        {canWrite && <Button variant="ghost" size="xs" icon={<Users />} onClick={onFindSupport}>{t('support.findSupport.title')}</Button>}
      </div>
    </section>
  )
}
