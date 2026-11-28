// SEC-22: sync lease – renewal only by its owner, heartbeat notices a lost lease.
import { before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { acquireLease, releaseLease, renewLease } from '../repo'
import { ensureSupportSchema } from '../schema'
import { LEASE_TTL_MS, startLeaseHeartbeat } from '../sync'

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('sync lease (SEC-22)', () => {
  before(() => ensureSupportSchema())

  test('renewLease only works for the owner and pushes the expiry forward', () => {
    const team = 't-lease-renew'
    const t0 = new Date('2026-11-28T10:00:00.000Z')
    assert.equal(acquireLease(team, 'A', t0, LEASE_TTL_MS), true)
    assert.equal(renewLease(team, 'B', new Date(t0.getTime() + 60_000), LEASE_TTL_MS), false, 'foreign owner')
    assert.equal(renewLease(team, 'A', new Date(t0.getTime() + 100_000), LEASE_TTL_MS), true)
    // Without the renewal the lease would have expired at t0 + 120 s
    assert.equal(acquireLease(team, 'B', new Date(t0.getTime() + 130_000), LEASE_TTL_MS), false, 'still held by A')
    assert.equal(acquireLease(team, 'B', new Date(t0.getTime() + 221_000), LEASE_TTL_MS), true, 'expired after the renewed TTL')
    assert.equal(renewLease(team, 'A', new Date(t0.getTime() + 222_000), LEASE_TTL_MS), false, 'A lost it')
    releaseLease(team, 'A')
    assert.equal(acquireLease(team, 'C', new Date(t0.getTime() + 223_000), LEASE_TTL_MS), false, 'release by A does not free B\'s lease')
    releaseLease(team, 'B')
    assert.equal(renewLease(team, 'B', new Date(t0.getTime() + 224_000), LEASE_TTL_MS), false, 'released lease cannot be renewed')
  })

  test('heartbeat keeps the lease and reports when another owner took it', async () => {
    const team = 't-lease-heartbeat'
    let now = new Date('2026-11-28T10:00:00.000Z').getTime()
    assert.equal(acquireLease(team, 'A', new Date(now), LEASE_TTL_MS), true)
    const hb = startLeaseHeartbeat(team, 'A', () => new Date(now), 10)
    try {
      now += 100_000
      await wait(40)
      assert.equal(hb.lost, false)
      now += 100_000 // 200 s after the start: without heartbeat the lease would be gone
      assert.equal(acquireLease(team, 'B', new Date(now), LEASE_TTL_MS), false, 'heartbeat kept the lease')
      releaseLease(team, 'A') // simulates "expired and taken over"
      assert.equal(acquireLease(team, 'B', new Date(now), LEASE_TTL_MS), true)
      await wait(40)
      assert.equal(hb.lost, true)
    } finally {
      hb.stop()
      releaseLease(team, 'B')
    }
  })
})
