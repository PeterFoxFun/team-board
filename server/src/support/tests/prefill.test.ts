import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { buildPrefillUrl, workItemUrl } from '../azure/prefill'
import { DEFAULT_SETTINGS, DEMO_PRESET, deepMerge } from '../settings'

const cfg = deepMerge(DEFAULT_SETTINGS, DEMO_PRESET)
const conn = { organization: 'firma', project: 'Phoenix' }
const ticket = { displayId: '12388', subject: 'Export bricht bei grossen Dossiers ab', softwareVersion: '12.2.4', sdpUrl: 'https://servicedesk.example.invalid/WorkOrder.do?woMode=viewWO&woID=12388' }

describe('azure prefill link', () => {
  test('contains title pattern and support-ID field (acceptance phase 1)', () => {
    const { url, warnings } = buildPrefillUrl(cfg, conn, ticket)
    const decoded = decodeURIComponent(url)
    assert.ok(url.startsWith('https://devops.example.invalid/firma/Phoenix/_workitems/create/Bug?'))
    assert.ok(decoded.includes('[System.Title]=[SDP 12388] Export bricht bei grossen Dossiers ab'))
    assert.ok(decoded.includes('[Custom.SupportTicketId]=12388'))
    assert.ok(decoded.includes('Keine Kundendokumente anhängen'))
    assert.ok(decoded.includes('Softwareversion: 12.2.4'))
    assert.deepEqual(warnings, [])
  })

  test('HTML in the subject is escaped in the description', () => {
    const { url } = buildPrefillUrl(cfg, conn, { ...ticket, subject: '<script>x</script>' })
    assert.ok(decodeURIComponent(url).includes('&lt;script&gt;'))
  })

  test('long subjects are shortened in the description to stay under 2000 characters', () => {
    const { url, warnings } = buildPrefillUrl(cfg, conn, { ...ticket, subject: 'x'.repeat(900) })
    assert.ok(warnings.includes('description_shortened'))
    assert.ok(url.length <= 2000 || warnings.includes('url_too_long'))
  })

  test('work item link', () => {
    assert.equal(workItemUrl(DEFAULT_SETTINGS.azure, 'org', 'My Project', '4711'), 'https://dev.azure.com/org/My%20Project/_workitems/edit/4711')
  })
})
