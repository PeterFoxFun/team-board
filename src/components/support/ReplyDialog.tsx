// Dialog "Reply" (UX spec §8, Modal xl): step 1 compose, step 2 preview + send.
// The server decides everything that matters for safety: recipients are sent as option ids, the
// channel availability, external addresses and open placeholders are checked again on send (422).
// Without caseId the dialog sends the team mail "duty change" (handover tab): same logic, internal only.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ArrowLeft, ArrowRight, Copy, ExternalLink, Mail, Plus, Send, X } from 'lucide-react'
import Modal from '@/components/ui/Modal'
import Button from '@/components/ui/Button'
import Chip from '@/components/ui/Chip'
import Select from '@/components/ui/Select'
import Field from '@/components/ui/Field'
import Skeleton from '@/components/ui/Skeleton'
import { ApiError, supportApi } from '@/api/client'
import { toast } from '@/store/toast'
import { LANE_META, LANE_ORDER } from './supportMeta'
import type {
  SupportCaseListItem, SupportLane, SupportMailChannel, SupportMailOptions, SupportMailPreview, SupportMailRequest, SupportMailSendResult,
} from '@/types'

interface ReplyDialogProps {
  /** Without a case: team mail of the handover (template duty_change, internal channel) */
  caseId?: string
  displayId?: string
  subject?: string
  /** Dialog title without a case */
  title?: string
  sdpUrl?: string
  open: boolean
  /** Template to start with (e.g. from the checklist: compose:prerequisites_missing) */
  initialTemplate?: string
  onClose: () => void
  onSent?: (c: SupportCaseListItem) => void
}

interface MailApi {
  options: (templateKey?: string) => Promise<SupportMailOptions>
  preview: (req: SupportMailRequest) => Promise<SupportMailPreview>
  send: (req: SupportMailRequest) => Promise<{ status: SupportMailSendResult['status']; case?: SupportCaseListItem }>
}

/** Case mails or the team mail of the handover – the dialog itself does not care */
function mailApi(caseId?: string): MailApi {
  if (!caseId) return { options: () => supportApi.handoverMailOptions(), preview: supportApi.handoverMailPreview, send: supportApi.handoverMailSend }
  return {
    options: (key) => supportApi.mailOptions(caseId, key),
    preview: (req) => supportApi.mailPreview(caseId, req),
    send: (req) => supportApi.mailSend(caseId, req),
  }
}

const PLACEHOLDER_SPLIT = /(\{\{\s*[a-zA-Z0-9_.]+\s*\}\})/
const IS_PLACEHOLDER = /^\{\{\s*[a-zA-Z0-9_.]+\s*\}\}$/
const UNCHANGED = '__unchanged'

/** Text with open placeholders marked red (preview) */
export function MarkedText({ text }: { text: string }) {
  return (
    <>
      {text.split(PLACEHOLDER_SPLIT).map((part, i) => (IS_PLACEHOLDER.test(part)
        ? <mark key={i} className="rounded bg-red-100 px-0.5 text-red-700 dark:bg-red-500/20 dark:text-red-300">{part}</mark>
        : <span key={i}>{part}</span>))}
    </>
  )
}

export default function ReplyDialog({ caseId, displayId = '', subject = '', title: teamTitle, sdpUrl, open, initialTemplate, onClose, onSent }: ReplyDialogProps) {
  const { t } = useTranslation()
  const api = useMemo(() => mailApi(caseId), [caseId])
  const teamMail = !caseId
  const [options, setOptions] = useState<SupportMailOptions | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [templateKey, setTemplateKey] = useState<string>('')
  const [channel, setChannel] = useState<SupportMailChannel>('outlook')
  const [selected, setSelected] = useState<string[]>([])
  const [extra, setExtra] = useState<string[]>([])
  const [extraInput, setExtraInput] = useState('')
  const [body, setBody] = useState('')
  const [internalSubject, setInternalSubject] = useState('')
  const [laneAfter, setLaneAfter] = useState<string>(UNCHANGED)
  const [cmVersion, setCmVersion] = useState('')
  const [cmDate, setCmDate] = useState('')
  const [saveCommitment, setSaveCommitment] = useState(false)
  const [step, setStep] = useState<'compose' | 'preview'>('compose')
  const [preview, setPreview] = useState<SupportMailPreview | null>(null)
  const [confirmExternal, setConfirmExternal] = useState(false)
  const [confirmPlaceholders, setConfirmPlaceholders] = useState(false)
  const [busy, setBusy] = useState(false)

  /** Loads channels/recipients and the rendered template; a template change resets text and preselection */
  const load = useCallback(async (key: string) => {
    setLoadError(false)
    try {
      const o = await api.options(key || undefined)
      setOptions(o)
      setChannel(o.defaultChannel)
      setSelected(o.recipients.filter((r) => r.preselected).map((r) => r.id))
      setBody(o.template?.body ?? '')
      setInternalSubject(o.template?.subject ?? '')
      setLaneAfter(o.template ? (o.template.laneAfter ?? UNCHANGED) : UNCHANGED)
      setCmVersion(o.commitment?.version ?? '')
      setCmDate(o.commitment?.date ?? '')
      setSaveCommitment(false)
    } catch {
      setLoadError(true)
    }
  }, [api])

  useEffect(() => {
    if (!open) return
    setStep('compose')
    setPreview(null)
    setExtra([])
    setExtraInput('')
    setConfirmExternal(false)
    setConfirmPlaceholders(false)
    setTemplateKey(initialTemplate ?? '')
    void load(initialTemplate ?? '')
  }, [open, initialTemplate, load])

  const template = options?.templates.find((x) => x.key === templateKey)
  const showCommitment = !!template?.communicatesCommitment || templateKey === 'date_changed'
  const commitmentChanged = cmVersion.trim() !== (options?.commitment?.version ?? '') || cmDate !== (options?.commitment?.date ?? '')

  const request = useMemo<SupportMailRequest>(() => ({
    channel,
    templateKey: templateKey || undefined,
    recipients: selected,
    extraAddresses: extra,
    body,
    subject: channel === 'internal' ? internalSubject : undefined,
    laneAfter: laneAfter === UNCHANGED ? null : (laneAfter as SupportLane),
    saveCommitment: showCommitment && saveCommitment && cmVersion.trim() ? { version: cmVersion.trim(), date: cmDate || undefined } : undefined,
  }), [channel, templateKey, selected, extra, body, internalSubject, laneAfter, showCommitment, saveCommitment, cmVersion, cmDate])

  async function goPreview() {
    setBusy(true)
    try {
      setPreview(await api.preview(request))
      setConfirmExternal(false)
      setConfirmPlaceholders(false)
      setStep('preview')
    } catch {
      toast.error(t('support.reply.previewFailed'))
    } finally {
      setBusy(false)
    }
  }

  async function send() {
    setBusy(true)
    try {
      const r = await api.send({ ...request, confirmExternal, confirmPlaceholders })
      toast.success(t(r.status === 'manual_confirmed' ? 'support.reply.markedSent' : r.status === 'logged' ? 'support.reply.logged' : 'support.reply.sent'))
      if (r.case) onSent?.(r.case)
      onClose()
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        const data = err.data as { preview?: SupportMailPreview } | undefined
        if (data?.preview) setPreview(data.preview)
        toast.error(t(`support.reply.blocker.${err.code ?? 'no_recipients'}`, { defaultValue: t('support.reply.sendFailed') }))
      } else if (err instanceof ApiError && err.code === 'mail_not_configured') {
        toast.error(t('support.reply.notConfigured'))
      } else {
        toast.error(t('support.reply.sendFailed'))
      }
    } finally {
      setBusy(false)
    }
  }

  function addExtra() {
    const v = extraInput.trim()
    if (!v) return
    if (!extra.includes(v)) setExtra([...extra, v])
    setExtraInput('')
  }

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]))
  const recipients = options?.recipients ?? []
  const externalChosen = recipients.some((r) => r.external && selected.includes(r.id))
  const guided = channel === 'system'
  const title = teamMail ? (teamTitle ?? t('support.handover.mailTitle')) : t('support.reply.titleFor', { id: displayId, subject })

  // ─── Footer ───
  const footer = step === 'compose' ? (
    <>
      <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
      <Button variant="primary" iconRight={<ArrowRight />} loading={busy} disabled={!options || (selected.length === 0 && extra.length === 0)} onClick={goPreview}>
        {t('support.reply.toPreview')}
      </Button>
    </>
  ) : (
    <>
      <Button variant="secondary" icon={<ArrowLeft />} onClick={() => setStep('compose')}>{t('support.reply.back')}</Button>
      <Button
        variant="primary"
        icon={guided ? undefined : <Send />}
        loading={busy}
        disabled={!preview || (preview.externalRecipients.length > 0 && !confirmExternal) || (preview.missingPlaceholders.length > 0 && !confirmPlaceholders)
          || preview.invalidAddresses.length > 0 || preview.blocker === 'no_recipients' || preview.blocker === 'channel_unavailable'}
        onClick={send}
      >
        {guided ? t('support.reply.markSent') : t('support.reply.send')}
      </Button>
    </>
  )

  return (
    <Modal isOpen={open} onClose={onClose} title={title} icon={<Mail />} size="xl" footer={footer}>
      {loadError ? (
        <div className="flex items-center gap-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span className="flex-1">{t('support.reply.loadError')}</span>
          <Button size="xs" variant="secondary" onClick={() => void load(templateKey)}>{t('common.retry')}</Button>
        </div>
      ) : !options ? (
        <div className="space-y-3"><Skeleton className="h-16" /><Skeleton className="h-10" /><Skeleton className="h-48" /></div>
      ) : step === 'compose' ? (
        <div className="space-y-4">
          {/* Channel: chosen automatically, unavailable ones visible with the reason */}
          <fieldset>
            <legend className="section-label mb-1.5">{t('support.reply.channelLabel')}</legend>
            <div className="space-y-1">
              {options.channels.map((ch) => (
                <label key={ch.channel} className={`flex items-start gap-2 text-sm ${ch.available ? 'cursor-pointer text-slate-800 dark:text-slate-200' : 'cursor-not-allowed text-slate-400 dark:text-slate-500'}`}>
                  <input type="radio" name="reply-channel" className="mt-0.5" checked={channel === ch.channel} disabled={!ch.available} onChange={() => setChannel(ch.channel)} />
                  <span>
                    <span className="font-medium">{t(`support.reply.channel.${ch.channel}`)}</span>
                    <span className="text-slate-500 dark:text-slate-400"> – {ch.available ? t(`support.reply.channelHint.${ch.channel}`) : t(`support.reply.unavailable.${ch.reason}`)}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <p className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">
            {t('support.reply.sentAs', {
              from: options.from.name ? `${options.from.name} <${options.from.email}>` : options.from.email,
              to: channel === 'outlook' ? `${options.sdpMailbox} (${t('support.reply.ticket', { id: displayId })})` : channel === 'system' ? t('support.reply.viaSystem') : t('support.reply.toMembers'),
            })}
          </p>

          <div>
            <div className="section-label mb-1.5">{t('support.reply.recipients')}</div>
            <div className="flex flex-wrap gap-1.5">
              {recipients.filter((r) => r.kind !== 'member' || channel === 'internal' || selected.includes(r.id)).map((r) => (
                <Chip key={r.id} active={selected.includes(r.id)} aria-pressed={selected.includes(r.id)} onClick={() => toggle(r.id)}
                  icon={r.external ? <AlertTriangle className="text-amber-500" /> : undefined} title={r.email}>
                  {r.name}{r.kind !== 'member' ? ` · ${t(`support.reply.kind.${r.kind}`)}` : ''}
                </Chip>
              ))}
              {extra.map((a) => (
                <Chip key={a} active onClick={() => setExtra(extra.filter((x) => x !== a))} icon={<X />} title={t('support.reply.removeAddress')}>{a}</Chip>
              ))}
            </div>
            {channel !== 'internal' && recipients.some((r) => r.kind === 'member') && (
              <details className="mt-2 text-xs">
                <summary className="cursor-pointer text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200">{t('support.reply.addColleague')}</summary>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {recipients.filter((r) => r.kind === 'member' && !selected.includes(r.id)).map((r) => (
                    <Chip key={r.id} size="sm" icon={<Plus />} onClick={() => toggle(r.id)}>{r.name}</Chip>
                  ))}
                </div>
              </details>
            )}
            <div className="mt-2 flex gap-2">
              <input className="form-input h-8 max-w-xs text-[13px]" type="email" value={extraInput} placeholder={t('support.reply.addressPlaceholder')}
                onChange={(e) => setExtraInput(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addExtra() } }}
                aria-label={t('support.reply.addAddress')} />
              <Button size="sm" variant="ghost" icon={<Plus />} onClick={addExtra} disabled={!extraInput.trim()}>{t('support.reply.addAddress')}</Button>
            </div>
            {externalChosen && (
              <p className="mt-2 flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" />{t('support.reply.externalWarning')}
              </p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {!teamMail && (
              <Field label={t('support.reply.template')} htmlFor="reply-template">
                <Select id="reply-template" value={templateKey} onChange={(e) => { setTemplateKey(e.target.value); void load(e.target.value) }}>
                  <option value="">{t('support.reply.noTemplate')}</option>
                  {options.templates.map((x) => <option key={x.key} value={x.key}>{t(`support.templates.${x.key}`)}</option>)}
                </Select>
              </Field>
            )}
            {channel === 'internal' ? (
              <Field label={t('support.reply.subject')} htmlFor="reply-subject">
                <input id="reply-subject" className="form-input" value={internalSubject} maxLength={500} onChange={(e) => setInternalSubject(e.target.value)} />
              </Field>
            ) : (
              <Field label={t('support.reply.subject')}>
                <p className="flex h-9 items-center truncate text-[13px] text-slate-500 dark:text-slate-400">{t('support.reply.subjectAuto')}</p>
              </Field>
            )}
          </div>

          <Field label={t('support.reply.body')} htmlFor="reply-body" hint={t('support.reply.bodyHint')}>
            <textarea id="reply-body" rows={12} className="form-textarea font-mono text-[13px]" value={body} onChange={(e) => setBody(e.target.value)} />
          </Field>

          {!teamMail && <div className="flex flex-wrap items-end gap-4">
            <Field label={t('support.reply.laneAfter')} htmlFor="reply-lane">
              <Select id="reply-lane" value={laneAfter} onChange={(e) => setLaneAfter(e.target.value)}>
                <option value={UNCHANGED}>{t('support.reply.laneUnchanged')}</option>
                {LANE_ORDER.map((l) => <option key={l} value={l}>{t(LANE_META[l].labelKey)}</option>)}
              </Select>
            </Field>
            {showCommitment && (
              <div className="flex flex-wrap items-end gap-2">
                <Field label={t('support.commitment.version')} htmlFor="reply-cm-version">
                  <input id="reply-cm-version" className="form-input w-28" value={cmVersion} maxLength={60}
                    onChange={(e) => { setCmVersion(e.target.value); setSaveCommitment(true) }} />
                </Field>
                <Field label={t('support.commitment.date')} htmlFor="reply-cm-date">
                  <input id="reply-cm-date" type="date" className="form-input" value={cmDate} onChange={(e) => { setCmDate(e.target.value); setSaveCommitment(true) }} />
                </Field>
                <label className="mb-2 flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
                  <input type="checkbox" checked={saveCommitment && commitmentChanged} disabled={!commitmentChanged || !cmVersion.trim()} onChange={(e) => setSaveCommitment(e.target.checked)} />
                  {t('support.reply.saveCommitment')}
                </label>
              </div>
            )}
          </div>}
        </div>
      ) : preview && (
        <PreviewStep
          preview={preview}
          guided={guided}
          sdpUrl={sdpUrl}
          confirmExternal={confirmExternal}
          confirmPlaceholders={confirmPlaceholders}
          onConfirmExternal={setConfirmExternal}
          onConfirmPlaceholders={setConfirmPlaceholders}
        />
      )}
    </Modal>
  )
}

function PreviewStep({ preview, guided, sdpUrl, confirmExternal, confirmPlaceholders, onConfirmExternal, onConfirmPlaceholders }: {
  preview: SupportMailPreview; guided: boolean; sdpUrl?: string
  confirmExternal: boolean; confirmPlaceholders: boolean
  onConfirmExternal: (v: boolean) => void; onConfirmPlaceholders: (v: boolean) => void
}) {
  const { t } = useTranslation()
  const list = (a: Array<{ name?: string; email: string }>) => a.map((x) => (x.name ? `${x.name} <${x.email}>` : x.email)).join(', ')

  async function copy() {
    try {
      await navigator.clipboard.writeText(preview.body)
      toast.success(t('support.reply.copied'))
    } catch {
      toast.error(t('support.header.copyFailed'))
    }
  }

  return (
    <div className="space-y-4">
      {guided && (
        <div className="rounded-lg bg-indigo-50 px-3 py-2.5 text-sm text-indigo-900 dark:bg-indigo-500/10 dark:text-indigo-200">
          <p>{t('support.reply.guidedHint')}</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="xs" variant="secondary" icon={<Copy />} onClick={copy}>{t('support.reply.copyText')}</Button>
            {sdpUrl && <Button size="xs" variant="secondary" icon={<ExternalLink />} onClick={() => window.open(sdpUrl, '_blank', 'noopener')}>{t('support.reply.replyInSdp')}</Button>}
          </div>
        </div>
      )}

      <dl className="grid grid-cols-[110px_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-[13px]">
        <dt className="text-slate-500 dark:text-slate-400">{t('support.reply.from')}</dt><dd className="break-words text-slate-800 dark:text-slate-200">{preview.from}</dd>
        {preview.to.length > 0 && (<><dt className="text-slate-500 dark:text-slate-400">{t('support.reply.to')}</dt><dd className="break-words text-slate-800 dark:text-slate-200">{list(preview.to)}</dd></>)}
        {preview.cc.length > 0 && (<><dt className="text-slate-500 dark:text-slate-400">{t('support.reply.cc')}</dt><dd className="break-words text-slate-800 dark:text-slate-200">{list(preview.cc)}</dd></>)}
        {preview.notifiedBySystem.length > 0 && (<><dt className="text-slate-500 dark:text-slate-400">{t('support.reply.notified')}</dt><dd className="text-slate-800 dark:text-slate-200">{t('support.reply.notifiedBySystem', { names: preview.notifiedBySystem.map((x) => x.name || x.email).join(', ') })}</dd></>)}
        {preview.replyTo && (<><dt className="text-slate-500 dark:text-slate-400">{t('support.reply.replyTo')}</dt><dd className="text-slate-800 dark:text-slate-200">{preview.replyTo}</dd></>)}
        <dt className="text-slate-500 dark:text-slate-400">{t('support.reply.subject')}</dt><dd className="break-words font-medium text-slate-900 dark:text-slate-100"><MarkedText text={preview.subject} /></dd>
      </dl>

      <div className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-slate-200 bg-white px-4 py-3 text-[13px] text-slate-800 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
        <MarkedText text={preview.body} />
      </div>

      {preview.warnings.filter((w) => w !== 'no_recipients').map((w) => (
        <p key={w} className="text-xs text-slate-500 dark:text-slate-400">{t(`support.reply.warning.${w}`, { defaultValue: w })}</p>
      ))}
      {preview.invalidAddresses.length > 0 && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-700 dark:bg-red-500/10 dark:text-red-300">{t('support.reply.invalidAddress', { list: preview.invalidAddresses.join(', ') })}</p>
      )}
      {preview.missingPlaceholders.length > 0 && (
        <label className="flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 dark:bg-red-500/10 dark:text-red-200">
          <input type="checkbox" className="mt-0.5" checked={confirmPlaceholders} onChange={(e) => onConfirmPlaceholders(e.target.checked)} />
          <span>{t('support.reply.placeholdersOpen', { count: preview.missingPlaceholders.length, list: preview.missingPlaceholders.join(', ') })} {t('support.reply.placeholdersConfirm')}</span>
        </label>
      )}
      {preview.externalRecipients.length > 0 && (
        <label className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
          <input type="checkbox" className="mt-0.5" checked={confirmExternal} onChange={(e) => onConfirmExternal(e.target.checked)} />
          <span>
            <strong className="font-medium">{t('support.reply.externalWarning')}</strong>{' '}
            {t('support.reply.externalConfirm', { list: preview.externalRecipients.join(', ') })}
          </span>
        </label>
      )}
    </div>
  )
}
