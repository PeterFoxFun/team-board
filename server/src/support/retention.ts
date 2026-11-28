// Retention of done cases (SEC-15, spec 06 §4): once per day and team, done cases whose end
// (closedAt, else laneChangedAt) is older than retention.doneCaseDays are deleted together with their
// events, notes, links, read marks, outbox rows, signals and their entries in notification bundles
// (repo.ts deleteExpiredCase). Database backups (db.ts, kept 30 days) extend the period by up to 30 days.
//
// Triggers: the in-process scheduler and /api/public/support/tick (sync.ts / publicRoutes.ts), after the
// due syncs. "Once per day" = the local date in support_sync_state (source 'retention', cursor JSON
// {day, deleted}); a day only counts as done when the run got through.
//
// No run parallel to a sync of the same team: the run takes the same lease as the sync (row 'all'). It is
// synchronous (no await between lease and release), so within one process nothing can interleave and no
// heartbeat is needed; the lease keeps other processes (iisnode recycling) out. When the lease is taken,
// the run is retried on the next tick.
//
// Known edge case: when every case of a team is deleted, the next sync counts as an initial import and
// may fetch closed tickets of the look-back period again (sync.initialLookbackDays ≤ 90). With
// doneCaseDays below the look-back they are deleted again on the next day.
import crypto from 'crypto'
import { acquireLease, deleteExpiredCase, expiredDoneCaseIds, getSyncState, loadTeamSettings, releaseLease, setSyncState, teamsWithSettings } from './repo'
import { localDateISO } from './time'

export const RETENTION_SOURCE = 'retention'
const OWNER = `${process.pid}-retention-${crypto.randomUUID().slice(0, 8)}`
const LEASE_TTL_MS = 120_000
const DAY_MS = 24 * 60 * 60 * 1000

export interface RetentionRun { lastRunAt: string; day: string; deleted: number }
export interface RetentionOutcome { ran: boolean; ok: boolean; deleted: number }

/** Result of the last run of a team (null = never ran) */
export function lastRetentionRun(teamId: string): RetentionRun | null {
  const st = getSyncState(teamId, RETENTION_SOURCE)
  if (!st?.lastRunAt || !st.cursor) return null
  try {
    const c = JSON.parse(st.cursor) as { day?: unknown; deleted?: unknown }
    if (typeof c.day !== 'string') return null
    return { lastRunAt: st.lastRunAt, day: c.day, deleted: typeof c.deleted === 'number' ? c.deleted : 0 }
  } catch {
    return null
  }
}

/** Cutoff of a team: cases that ended before this moment are deleted */
export function retentionCutoff(doneCaseDays: number, now: Date): string {
  return new Date(now.getTime() - doneCaseDays * DAY_MS).toISOString()
}

/** One retention run of a team; does nothing when it already ran today (local date) */
export function runRetention(teamId: string, now = new Date()): RetentionOutcome {
  const today = localDateISO(now)
  if (lastRetentionRun(teamId)?.day === today) return { ran: false, ok: true, deleted: 0 }
  const { stored, config } = loadTeamSettings(teamId)
  if (!stored) return { ran: false, ok: true, deleted: 0 }
  const nowIso = now.toISOString()
  const prev = getSyncState(teamId, RETENTION_SOURCE)
  const finish = (deleted: number) => setSyncState(teamId, RETENTION_SOURCE, {
    lastRunAt: nowIso, lastSuccessAt: nowIso, cursor: JSON.stringify({ day: today, deleted }),
    runCount: (prev?.runCount ?? 0) + 1, error: undefined, errorSince: undefined,
  })

  const cutoff = retentionCutoff(config.retention.doneCaseDays, now)
  // Nothing to delete: no lease needed
  if (expiredDoneCaseIds(teamId, cutoff).length === 0) {
    finish(0)
    return { ran: true, ok: true, deleted: 0 }
  }
  if (!acquireLease(teamId, OWNER, now, LEASE_TTL_MS)) return { ran: false, ok: true, deleted: 0 }
  try {
    // Another process may have finished today's run while we waited for the lease
    if (lastRetentionRun(teamId)?.day === today) return { ran: false, ok: true, deleted: 0 }
    const ids = expiredDoneCaseIds(teamId, cutoff)
    console.log(`[support] retention of team ${teamId}: ${ids.length} done case(s) older than ${config.retention.doneCaseDays} days`)
    let deleted = 0
    for (const id of ids) if (deleteExpiredCase(teamId, id, cutoff)) deleted++
    finish(deleted)
    return { ran: true, ok: true, deleted }
  } catch (err) {
    // The day stays open, the next tick tries again; no message text (could contain data)
    setSyncState(teamId, RETENTION_SOURCE, { lastRunAt: nowIso, error: (err as Error).name || 'Error', errorSince: prev?.errorSince ?? nowIso })
    console.error(`[support] retention of team ${teamId} failed: ${(err as Error).name}`)
    return { ran: true, ok: false, deleted: 0 }
  } finally {
    releaseLease(teamId, OWNER)
  }
}

/** All teams with stored settings (also when the cockpit is switched off – the data is still there). Never throws. */
export function runRetentionAll(now = new Date()): Array<{ teamId: string } & RetentionOutcome> {
  const out: Array<{ teamId: string } & RetentionOutcome> = []
  try {
    for (const teamId of teamsWithSettings()) {
      try {
        out.push({ teamId, ...runRetention(teamId, now) })
      } catch (err) {
        console.error(`[support] retention of team ${teamId} failed: ${(err as Error).name}`)
        out.push({ teamId, ran: false, ok: false, deleted: 0 })
      }
    }
  } catch (err) {
    console.error(`[support] retention failed: ${(err as Error).name}`)
  }
  return out
}
