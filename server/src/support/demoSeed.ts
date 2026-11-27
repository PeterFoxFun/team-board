// Demo seed: board-local state that the fictional support system cannot deliver (release calendar,
// commitments, next steps, supporting members, ticked checklist steps, some manual lanes).
// Applied once, right after the first sync of a team in demo mode.
import boardSeed from './adapters/mock/fixtures/board-seed.json'
import extraSeed from './adapters/mock/fixtures/board-seed.extra.json'
import { getMockState } from './adapters/mock/mockAdapter'
import { findCaseByDisplayId, insertRelease, listReleases, listTeamMembers, updateCase } from './repo'
import { localDateISO } from './time'
import type { ChecklistState, Lane, ReleaseKind, ReleaseStatus, SupportCase, SupportTeamSettings } from './types'

interface SeedRelease { version: string; kind: string; plannedOffsetDays: number; status: string; releasedOffsetDays?: number; notes: string }
interface SeedCase {
  commitment?: { version: string; communicatedOffsetMinutes: number }
  nextStep?: string
  supportMembers?: string[]
  firstTechnician?: { name: string; email: string }
  checklistDone?: string[]
  lane?: string
  laneChangedOffsetMinutes?: number
  isViewerTopic?: boolean
  isPrivateHotfix?: boolean
  needsCustomerDocument?: boolean
}
interface SeedFile { releases: SeedRelease[]; cases: Record<string, SeedCase> }

const DAY = 86_400_000
const MIN = 60_000

export function applyDemoSeed(teamId: string, cfg: SupportTeamSettings, now: Date): { releases: number; cases: number } {
  const state = getMockState(teamId, cfg.connection.mockDataset)
  // Same reference point as the shifted fixture times: anchor + (now − anchor at state creation)
  const base = Date.parse(boardSeed._meta.anchor) + state.offsetMs
  const files = [boardSeed as unknown as SeedFile, ...(cfg.connection.mockDataset === 'extended' ? [extraSeed as unknown as SeedFile] : [])]
  const nowIso = now.toISOString()

  let releases = 0
  for (const f of files) {
    for (const r of f.releases) {
      insertRelease(teamId, {
        version: r.version,
        kind: r.kind as ReleaseKind,
        plannedDate: localDateISO(new Date(base + r.plannedOffsetDays * DAY)),
        status: r.status as ReleaseStatus,
        releasedAt: r.status === 'released' && r.releasedOffsetDays !== undefined ? new Date(base + r.releasedOffsetDays * DAY).toISOString() : undefined,
        notes: r.notes,
      }, nowIso)
      releases++
    }
  }

  const byVersion = new Map(listReleases(teamId).map((r) => [r.version, r]))
  const members = new Map(listTeamMembers(teamId).map((m) => [m.name, m.id]))
  let cases = 0
  for (const f of files) {
    for (const [displayId, s] of Object.entries(f.cases)) {
      const c = findCaseByDisplayId(teamId, 'mock', displayId)
      if (!c) continue
      const patch: Partial<SupportCase> = {}
      const communicatedAt = s.commitment ? new Date(base + s.commitment.communicatedOffsetMinutes * MIN).toISOString() : undefined
      if (s.commitment) {
        const rel = byVersion.get(s.commitment.version)
        patch.commitment = {
          version: s.commitment.version, releaseId: rel?.id, date: rel?.plannedDate,
          communicatedAt, communicatedBy: 'Demo', dateMoved: false,
        }
      }
      if (s.nextStep) patch.nextStep = s.nextStep
      if (s.supportMembers) patch.supportMemberIds = s.supportMembers.map((n) => members.get(n)).filter((id): id is string => !!id)
      if (s.firstTechnician) { patch.firstTechnicianName = s.firstTechnician.name; patch.firstTechnicianEmail = s.firstTechnician.email }
      if (s.checklistDone) {
        const at = communicatedAt ?? new Date(base - DAY).toISOString()
        const checklist: ChecklistState = { ...c.checklist }
        for (const key of s.checklistDone) checklist[key] = { done: true, at, by: 'Demo' }
        patch.checklist = checklist
      }
      if (s.lane) {
        patch.lane = s.lane as Lane
        patch.laneChangedAt = new Date(base + (s.laneChangedOffsetMinutes ?? 0) * MIN).toISOString()
        if (s.lane === 'done') patch.closedAt = patch.laneChangedAt
      }
      if (s.isViewerTopic) patch.isViewerTopic = true
      if (s.isPrivateHotfix) patch.isPrivateHotfix = true
      if (s.needsCustomerDocument) patch.needsCustomerDocument = true
      updateCase(teamId, c.id, patch, nowIso)
      cases++
    }
  }
  return { releases, cases }
}
