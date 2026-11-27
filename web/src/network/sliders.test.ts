import { describe, expect, it } from 'vitest'
import { LIMITS, validateConditions } from '@shared/net-profiles.ts'
import { BANDWIDTH_STEPS, bandwidthAt, bandwidthLabel, bandwidthPos, conditionsFromSliders, slidersFromConditions } from './sliders'

describe('bandwidth scale', () => {
  it('is strictly increasing and ends at no limit', () => {
    const finite = BANDWIDTH_STEPS.filter((s): s is number => s !== null)
    expect(finite.every((s, i) => i === 0 || s > finite[i - 1])).toBe(true)
    expect(BANDWIDTH_STEPS.at(-1)).toBeNull()
  })
  it('stays inside what the helper accepts', () => {
    for (const s of BANDWIDTH_STEPS) if (s !== null) expect(s >= LIMITS.kbps[0] && s <= LIMITS.kbps[1]).toBe(true)
  })
  it('maps positions both ways, and the 3g and 4g rates land on a step', () => {
    for (let i = 0; i < BANDWIDTH_STEPS.length; i++) expect(bandwidthPos(bandwidthAt(i))).toBe(i)
    expect(bandwidthAt(bandwidthPos(null))).toBeNull()
    expect(bandwidthAt(bandwidthPos(20_000))).toBe(20_000)
    expect(bandwidthAt(bandwidthPos(1_700))).toBe(1_600)
  })
  it('clamps positions that are off the scale', () => {
    expect(bandwidthAt(-3)).toBe(64)
    expect(bandwidthAt(99)).toBeNull()
  })
  it('labels in the unit a person says', () => {
    expect([64, 768, 1_600, 20_000, null].map(bandwidthLabel)).toEqual(['64 kbps', '768 kbps', '1.6 Mbps', '20 Mbps', 'no limit'])
  })
})

describe('conditions from sliders', () => {
  it('always passes the helper\'s own validation, even for values far out of range', () => {
    for (const v of [{ rttMs: 0, lossPct: 0, downPos: 0, upPos: 0 }, { rttMs: 9999, lossPct: 99, downPos: 99, upPos: -1 }, { rttMs: 150.4, lossPct: 1.04, downPos: 6, upPos: 4 }]) {
      expect(validateConditions(conditionsFromSliders(v)).ok).toBe(true)
    }
  })
  it('rounds the round trip and the loss to what is shown', () => {
    expect(conditionsFromSliders({ rttMs: 150.4, lossPct: 1.04, downPos: 6, upPos: 4 })).toEqual({ rttMs: 150, lossPct: 1, downKbps: 1_600, upKbps: 768, mtu: 1500 })
  })
  it('round-trips the 3g profile through the sliders', () => {
    const three = { rttMs: 150, lossPct: 1, downKbps: 1_600, upKbps: 768, mtu: 1500 }
    expect(conditionsFromSliders(slidersFromConditions(three))).toEqual(three)
  })
})
