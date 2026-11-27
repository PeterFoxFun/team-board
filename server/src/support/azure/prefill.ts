// Pre-filled "create bug" link for Azure DevOps (pure).
// The board never writes to Azure DevOps: the developer opens this link, checks the form and saves it
// there. The board then finds the bug through the support-ID field.
import type { SupportTeamSettings } from '../types'

export interface PrefillTicket {
  displayId: string
  subject: string
  softwareVersion?: string
  /** Deep link to the ticket in the support system */
  sdpUrl: string
}

const MAX_URL = 2000

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** {organization}/{project} base of the Azure DevOps instance (dev.azure.com or an on-prem server) */
export function azureProjectBase(cfg: SupportTeamSettings['azure'], organization: string, project: string): string {
  const base = cfg.baseUrl.replace('{organization}', encodeURIComponent(organization)).replace(/\/+$/, '')
  return `${base}/${encodeURIComponent(project)}`
}

export function workItemUrl(cfg: SupportTeamSettings['azure'], organization: string, project: string, id: string): string {
  return `${azureProjectBase(cfg, organization, project)}/_workitems/edit/${encodeURIComponent(id)}`
}

/**
 * Builds the link. Only number, subject, link to the ticket, software version and a hint text go in –
 * never customer documents or mail contents. Long descriptions are shortened (URL limit ~2000 chars).
 */
export function buildPrefillUrl(
  cfg: SupportTeamSettings,
  conn: { organization: string; project: string },
  ticket: PrefillTicket,
): { url: string; warnings: string[] } {
  const a = cfg.azure
  const warnings: string[] = []
  const de = cfg.language !== 'en'
  const title = a.titlePattern.replace(/\{id\}/g, ticket.displayId).replace(/\{subject\}/g, ticket.subject)
  const hint = de
    ? 'Keine Kundendokumente anhängen – Dokumente bleiben im Support-System.'
    : 'Do not attach customer documents – documents stay in the support system.'
  const versionLabel = de ? 'Softwareversion' : 'Software version'

  const description = (withSubject: boolean) =>
    `<p><a href="${escapeHtml(ticket.sdpUrl)}">SDP #${escapeHtml(ticket.displayId)}</a>${withSubject ? ` – ${escapeHtml(ticket.subject)}` : ''}</p>`
    + (ticket.softwareVersion ? `<p>${versionLabel}: ${escapeHtml(ticket.softwareVersion)}</p>` : '')
    + `<p><i>${hint}</i></p>`

  // TODO(verify): field reference names of our process (support-ID field, description field) – 08_KLAERUNGEN.md D1
  const build = (desc: string) => {
    const params: Array<[string, string]> = [
      ['System.Title', title],
      [a.supportIdField, ticket.displayId],
      [a.descriptionField, desc],
    ]
    if (a.tags) params.push(['System.Tags', a.tags])
    if (a.areaPath) params.push(['System.AreaPath', a.areaPath])
    if (a.iterationPath) params.push(['System.IterationPath', a.iterationPath])
    // Field names stay readable in brackets, values are URL-encoded
    const query = params.filter(([k]) => k).map(([k, v]) => `[${k}]=${encodeURIComponent(v)}`).join('&')
    return `${azureProjectBase(a, conn.organization, conn.project)}/_workitems/create/${encodeURIComponent(a.workItemType)}?${query}`
  }

  let url = build(description(true))
  if (url.length > MAX_URL) {
    url = build(description(false))
    warnings.push('description_shortened')
  }
  if (url.length > MAX_URL) warnings.push('url_too_long')
  if (!a.supportIdField) warnings.push('no_support_id_field')
  return { url, warnings }
}
