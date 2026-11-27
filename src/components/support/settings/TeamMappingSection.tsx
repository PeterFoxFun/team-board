import { useTranslation } from 'react-i18next'
import Field from '@/components/ui/Field'
import Select from '@/components/ui/Select'
import { useStore } from '@/store'
import ListInput from './ListInput'
import type { DraftUpdate } from './draft'
import type { SupportTeamSettings } from '@/types'

interface Props { draft: SupportTeamSettings; update: DraftUpdate; disabled?: boolean }

/** Where the team's tickets live in the support system and how its statuses and fields are called */
export default function TeamMappingSection({ draft, update, disabled }: Props) {
  const { t } = useTranslation()
  const types = useStore((s) => s.responsibilityTypes)
  const typeNames = types.map((rt) => rt.name)
  const k = 'support.settings.team'

  return (
    <div className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t(`${k}.groups`)} hint={t(`${k}.groupsHint`)} className="sm:col-span-2">
          <ListInput disabled={disabled} value={draft.queue.groupNames} placeholder="Entwicklung Team Phoenix"
            onChange={(v) => update((d) => { d.queue.groupNames = v })} />
        </Field>
        <Field label={t(`${k}.accountName`)} htmlFor="st-acc-name">
          <input id="st-acc-name" className="form-input" disabled={disabled} value={draft.queue.teamAccount.name}
            onChange={(e) => update((d) => { d.queue.teamAccount.name = e.target.value })} />
        </Field>
        <Field label={t(`${k}.accountEmail`)} htmlFor="st-acc-mail" hint={t(`${k}.accountHint`)}>
          <input id="st-acc-mail" type="email" className="form-input" disabled={disabled} value={draft.queue.teamAccount.email}
            onChange={(e) => update((d) => { d.queue.teamAccount.email = e.target.value.trim() })} />
        </Field>
      </div>

      <div>
        <p className="section-label mb-2">{t(`${k}.statuses`)}</p>
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t(`${k}.waitingForDev`)} htmlFor="st-s-dev">
            <input id="st-s-dev" className="form-input" disabled={disabled} value={draft.statusMap.waitingForDev}
              onChange={(e) => update((d) => { d.statusMap.waitingForDev = e.target.value })} />
          </Field>
          <Field label={t(`${k}.waitingForFeature`)} htmlFor="st-s-feat">
            <input id="st-s-feat" className="form-input" disabled={disabled} value={draft.statusMap.waitingForFeature}
              onChange={(e) => update((d) => { d.statusMap.waitingForFeature = e.target.value })} />
          </Field>
          <Field label={t(`${k}.open`)} htmlFor="st-s-open">
            <input id="st-s-open" className="form-input" disabled={disabled} value={draft.statusMap.open}
              onChange={(e) => update((d) => { d.statusMap.open = e.target.value })} />
          </Field>
          <Field label={t(`${k}.closedStatuses`)} hint={t('support.settings.listHint')} className="sm:col-span-3">
            <ListInput disabled={disabled} value={draft.queue.closedStatuses}
              onChange={(v) => update((d) => { d.queue.closedStatuses = v })} />
          </Field>
        </div>
      </div>

      <div>
        <p className="section-label mb-2">{t(`${k}.fields`)}</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t(`${k}.fixedInVersion`)} htmlFor="st-f-fixed" hint={t(`${k}.fieldKeyHint`)}>
            <input id="st-f-fixed" className="form-input font-mono text-xs" disabled={disabled} value={draft.fields.fixedInVersion} placeholder="udf_sline_1234"
              onChange={(e) => update((d) => { d.fields.fixedInVersion = e.target.value.trim() })} />
          </Field>
          <Field label={t(`${k}.softwareVersion`)} htmlFor="st-f-sw" hint={t(`${k}.fieldKeyHint`)}>
            <input id="st-f-sw" className="form-input font-mono text-xs" disabled={disabled} value={draft.fields.softwareVersion} placeholder="udf_sline_1201"
              onChange={(e) => update((d) => { d.fields.softwareVersion = e.target.value.trim() })} />
          </Field>
          <Field label={t(`${k}.acutePriorities`)} hint={t(`${k}.acuteHint`)} className="sm:col-span-2">
            <ListInput disabled={disabled} value={draft.fields.acutePriorities}
              onChange={(v) => update((d) => { d.fields.acutePriorities = v })} />
          </Field>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t(`${k}.releaseNotesGroup`)} htmlFor="st-rn-group" hint={t(`${k}.releaseNotesHint`)}>
          <input id="st-rn-group" className="form-input" disabled={disabled} value={draft.returnTargets.releaseNotes.groupName}
            onChange={(e) => update((d) => { d.returnTargets.releaseNotes.groupName = e.target.value })} />
        </Field>
        <Field label={t(`${k}.releaseNotesMail`)} htmlFor="st-rn-mail">
          <input id="st-rn-mail" type="email" className="form-input" disabled={disabled} value={draft.returnTargets.releaseNotes.mailAddress}
            onChange={(e) => update((d) => { d.returnTargets.releaseNotes.mailAddress = e.target.value.trim() })} />
        </Field>
        <Field label={t(`${k}.firstLevelGroup`)} htmlFor="st-fl-group" hint={t(`${k}.firstLevelGroupHint`)}>
          <input id="st-fl-group" className="form-input" disabled={disabled} value={draft.returnTargets.firstLevel.groupName} placeholder="1st Level Support"
            onChange={(e) => update((d) => { d.returnTargets.firstLevel.groupName = e.target.value })} />
        </Field>
        <Field label={t(`${k}.dutyType`)} htmlFor="st-duty" hint={t(`${k}.dutyTypeHint`)}>
          <Select id="st-duty" disabled={disabled} value={draft.dutyResponsibilityTypeName}
            onChange={(e) => update((d) => { d.dutyResponsibilityTypeName = e.target.value })}>
            {!typeNames.includes(draft.dutyResponsibilityTypeName) && (
              <option value={draft.dutyResponsibilityTypeName}>{draft.dutyResponsibilityTypeName}</option>
            )}
            {typeNames.map((n) => <option key={n} value={n}>{n}</option>)}
          </Select>
        </Field>
      </div>
    </div>
  )
}
