import { describe, expect, it } from 'vitest'
import { PROFILES } from '@shared/net-profiles.ts'
import type { TelemetryEvent } from '../telemetry/types'
import type { HelperStatus } from './api'
import { createNetworkRecorder } from './record'

const threeG = PROFILES.find((p) => p.id === '3g')!
const status = (over: Partial<HelperStatus> = {}): HelperStatus => ({
  active: true, conditions: threeG, profile: '3g', link: 'shared', schedule: null, appliedAt: 1_000_500, deadManMs: 9e5, deadManExpiresAt: null, deadManFiredAt: null,
  readback: { pipes: 2, rules: 2, mtu: 1500, failures: [] }, ...over,
})
const setup = (now = 5_000) => {
  const events: TelemetryEvent[] = []
  const rec = createNetworkRecorder({ record: (e) => events.push({ t: 0, ...e }) }, { now: () => now, timeOrigin: 1_000_000 })
  return { events, rec }
}

describe('network recorder', () => {
  it('records the first status it sees at the time it sees it, as a change about no quadrant', () => {
    const { events, rec } = setup()
    rec.observe(status())
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({ t: 5_000, slot: -1, streamId: '', type: 'net-change', data: { active: true, profile: '3g', rttMs: 150, lossPct: 1, downKbps: 1600, upKbps: 768, mtu: 1500 } })
  })
  it('records a later change at the helper\'s own time, converted to the telemetry clock', () => {
    const { events, rec } = setup()
    rec.observe(status())
    rec.observe(status({ appliedAt: 1_003_200, profile: null }))
    expect(events[1].t).toBe(3_200)
    expect(events[1].data.profile).toBeNull()
  })
  it('does not record the same change twice', () => {
    const { events, rec } = setup()
    rec.observe(status())
    rec.observe(status())
    rec.observe(status({ deadManExpiresAt: 5 }))
    expect(events).toHaveLength(1)
  })
  it('never places a change before the page started or after now', () => {
    const { events, rec } = setup(4_000)
    rec.observe(status())
    rec.observe(status({ appliedAt: 900_000 }))
    rec.observe(status({ appliedAt: 1_999_999 }))
    expect(events.slice(1).map((e) => e.t)).toEqual([0, 4_000])
  })
  it('reports the conditions last seen for a run\'s environment', () => {
    const { rec } = setup()
    expect(rec.latest()).toBeNull()
    rec.observe(status())
    expect(rec.latest()).toMatchObject({ profile: '3g', rttMs: 150 })
  })
})
