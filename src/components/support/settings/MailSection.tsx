import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import Field from '@/components/ui/Field'
import SupportSwitch from '../SupportSwitch'
import ListInput from './ListInput'
import type { DraftUpdate } from './draft'
import type { SupportTeamSettings } from '@/types'

interface Props { draft: SupportTeamSettings; update: DraftUpdate; disabled?: boolean }

/** Sender, SDP mailbox ("as from Outlook" channel), internal domains and signature */
export default function MailSection({ draft, update, disabled }: Props) {
  const { t } = useTranslation()
  const [advanced, setAdvanced] = useState(false)
  const m = draft.mail
  const k = 'support.settings.mail'

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t(`${k}.fromName`)} htmlFor="sm-from-name">
          <input id="sm-from-name" className="form-input" disabled={disabled} value={m.fromName} placeholder="Team Phoenix Support"
            onChange={(e) => update((d) => { d.mail.fromName = e.target.value })} />
        </Field>
        <Field label={t(`${k}.fromAddress`)} htmlFor="sm-from" hint={t(`${k}.fromAddressHint`)}>
          <input id="sm-from" type="email" className="form-input" disabled={disabled} value={m.fromAddress}
            onChange={(e) => update((d) => { d.mail.fromAddress = e.target.value.trim() })} />
        </Field>
        <Field label={t(`${k}.replyTo`)} htmlFor="sm-reply" optional>
          <input id="sm-reply" type="email" className="form-input" disabled={disabled} value={m.replyTo}
            onChange={(e) => update((d) => { d.mail.replyTo = e.target.value.trim() })} />
        </Field>
        <Field label={t(`${k}.sdpMailbox`)} htmlFor="sm-sdp" hint={t(`${k}.sdpMailboxHint`)}>
          <input id="sm-sdp" type="email" className="form-input" disabled={disabled} value={m.sdpMailbox}
            onChange={(e) => update((d) => { d.mail.sdpMailbox = e.target.value.trim() })} />
        </Field>
        <Field label={t(`${k}.internalDomains`)} hint={t(`${k}.internalDomainsHint`)}>
          <ListInput disabled={disabled} value={m.internalDomains} placeholder="firma.ch"
            onChange={(v) => update((d) => { d.mail.internalDomains = v })} />
        </Field>
        <Field label={t(`${k}.supportTeamAddress`)} htmlFor="sm-team" optional hint={t(`${k}.supportTeamAddressHint`)}>
          <input id="sm-team" type="email" className="form-input" disabled={disabled} value={m.supportTeamAddress}
            onChange={(e) => update((d) => { d.mail.supportTeamAddress = e.target.value.trim() })} />
        </Field>
        <Field label={t(`${k}.signature`)} htmlFor="sm-sig" hint={t(`${k}.signatureHint`)} className="sm:col-span-2">
          <input id="sm-sig" className="form-input" disabled={disabled} value={m.signature}
            onChange={(e) => update((d) => { d.mail.signature = e.target.value })} />
        </Field>
      </div>

      <SupportSwitch
        checked={m.ccTechnicianOnOutlookReply}
        disabled={disabled}
        onChange={(v) => update((d) => { d.mail.ccTechnicianOnOutlookReply = v })}
        label={t(`${k}.ccTechnician`)}
        hint={t(`${k}.ccTechnicianHint`)}
      />

      <div>
        <button type="button" onClick={() => setAdvanced((v) => !v)} aria-expanded={advanced}
          className="inline-flex items-center gap-1 text-sm font-medium text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100">
          <ChevronRight className={`h-4 w-4 transition-transform ${advanced ? 'rotate-90' : ''}`} />
          {t(`${k}.advanced`)}
        </button>
        {advanced && (
          <div className="mt-3 grid gap-4">
            <Field label={t(`${k}.subjectPattern`)} htmlFor="sm-subject" hint={t(`${k}.subjectPatternHint`)}>
              <input id="sm-subject" className="form-input font-mono text-xs" disabled={disabled} value={m.subjectPattern}
                onChange={(e) => update((d) => { d.mail.subjectPattern = e.target.value })} />
            </Field>
            <Field label={t(`${k}.idPatterns`)} htmlFor="sm-ids" hint={t(`${k}.idPatternsHint`)}>
              <textarea id="sm-ids" rows={3} className="form-textarea font-mono text-xs" disabled={disabled} value={m.idPatterns.join('\n')}
                onChange={(e) => update((d) => { d.mail.idPatterns = e.target.value.split('\n').map((s) => s.trim()).filter(Boolean) })} />
            </Field>
            <Field label={t(`${k}.releaseNotesPattern`)} htmlFor="sm-rn">
              <input id="sm-rn" className="form-input font-mono text-xs" disabled={disabled} value={m.releaseNotesIdPattern}
                onChange={(e) => update((d) => { d.mail.releaseNotesIdPattern = e.target.value })} />
            </Field>
          </div>
        )}
      </div>
    </div>
  )
}
