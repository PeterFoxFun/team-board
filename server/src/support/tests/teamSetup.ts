// Shared setup for integration tests of phase 2: a team with members, duty assignments and demo settings.
import crypto from 'crypto'
import { dbRun } from '../../db'
import { resetMockState } from '../adapters/mock/mockAdapter'
import { saveTeamSettings } from '../repo'
import { DEFAULT_SETTINGS, DEMO_PRESET, deepMerge, mergeSettings } from '../settings'
import { addDaysISO, localDateISO } from '../time'
import type { SupportTeamSettings } from '../types'

const uid = () => crypto.randomUUID()

export const MEMBERS = [
  { name: 'Anna Müller', roles: ['Developer'] },
  { name: 'Max Berger', roles: ['Developer'] },
  { name: 'Sarah Koch', roles: ['Scrum Master'] },
  { name: 'David Fischer', roles: ['Product Owner'] },
] as const

export type MemberName = (typeof MEMBERS)[number]['name']
export const emailOf = (name: string) => `${name.split(' ')[0].toLowerCase()}@team.example`

export interface TestTeam {
  teamId: string
  cfg: SupportTeamSettings
  members: Record<MemberName, string>
  /** User accounts linked to the members (own actions) */
  users: Record<MemberName, string>
}

/** Anna is on duty, David (previous assignment) is the automatic deputy */
export function setupTeam(opts: { duty?: boolean; settings?: object } = {}): TestTeam {
  const teamId = uid()
  dbRun('INSERT INTO teams (id, name, description, createdAt) VALUES (?, ?, ?, ?)', [teamId, 'Team Phoenix', '', new Date().toISOString()])
  const members = {} as Record<MemberName, string>
  const users = {} as Record<MemberName, string>
  for (const m of MEMBERS) {
    const id = uid()
    members[m.name] = id
    dbRun('INSERT INTO members (id, name, email, role, avatarColor, joinedAt, isActive, teamId) VALUES (?, ?, ?, ?, ?, ?, 1, ?)',
      [id, m.name, emailOf(m.name), JSON.stringify(m.roles), '#6366f1', '2023-01-01', teamId])
    const userId = uid()
    users[m.name] = userId
    dbRun('INSERT INTO users (id, username, password_hash, display_name, role, forbidden_pages, is_active, created_at, member_id) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)',
      [userId, `${m.name.split(' ')[0].toLowerCase()}-${teamId.slice(0, 6)}`, 'x', m.name, 'user', '[]', new Date().toISOString(), id])
  }
  const today = localDateISO()
  const add = (memberId: string, start: string, end: string) => dbRun(
    'INSERT INTO assignments (id, type, memberId, sprintId, startDate, endDate, notes, isAutoSuggested, teamId) VALUES (?, ?, ?, NULL, ?, ?, ?, 0, ?)',
    [uid(), 'Support-Dienst', memberId, start, end, '', teamId])
  if (opts.duty !== false) add(members['Anna Müller'], addDaysISO(today, -5), addDaysISO(today, 8))
  add(members['David Fischer'], addDaysISO(today, -19), addDaysISO(today, -6))
  const cfg = mergeSettings(deepMerge(deepMerge(DEFAULT_SETTINGS, DEMO_PRESET), { connection: { mockDataset: 'spec' }, ...(opts.settings ?? {}) }))
  saveTeamSettings(teamId, cfg, 'test')
  resetMockState(teamId)
  return { teamId, cfg, members, users }
}
