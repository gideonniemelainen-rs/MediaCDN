import { describe, expect, it } from 'vitest'
import { COMPARE_LAYOUTS, PLAYBACK_LAYOUTS } from './layouts'
import { COMPARES, DEFAULT_VIEW, availableCompares, layoutFor, panelsFor, readView, withView } from './mode'

const admin = { isAdmin: true }
const user = { isAdmin: false }

describe('panels', () => {
  it('playback is for watching: no telemetry, no report loader, no network, ads allowed', () => {
    expect(panelsFor(DEFAULT_VIEW, admin)).toEqual({ telemetry: false, benchReport: false, network: false, ads: true, pin: false, scenario: false, timeline: false, preflight: false })
  })
  it('a transport or delivery comparison shows the telemetry and the report loader, and no ads', () => {
    for (const compare of ['transports', 'deliveries'] as const) {
      expect(panelsFor({ ...DEFAULT_VIEW, mode: 'benchmark', compare }, admin)).toEqual({ telemetry: true, benchReport: true, network: false, ads: false, pin: true, scenario: false, timeline: false, preflight: false })
    }
  })
  it('formats are compared under a throttled network, so they have the same controls as network conditions', () => {
    const v = { ...DEFAULT_VIEW, mode: 'benchmark' as const, compare: 'formats' as const }
    expect(panelsFor(v, admin)).toEqual({ telemetry: true, benchReport: false, network: true, ads: false, pin: true, scenario: true, timeline: true, preflight: true })
    expect(panelsFor(v, user).network).toBe(false)
  })
  it('network conditions show the network controls to an admin only', () => {
    const v = { ...DEFAULT_VIEW, mode: 'benchmark' as const, compare: 'network' as const }
    expect(panelsFor(v, admin)).toEqual({ telemetry: true, benchReport: false, network: true, ads: false, pin: true, scenario: true, timeline: true, preflight: true })
    expect(panelsFor(v, user).network).toBe(false)
  })
})

describe('presenting', () => {
  const network = { ...DEFAULT_VIEW, mode: 'benchmark' as const, compare: 'network' as const, present: true }
  it('keeps the scenario and the strip and drops the instruments', () => {
    expect(panelsFor(network, admin)).toEqual({ telemetry: false, benchReport: false, network: false, ads: false, pin: false, scenario: true, timeline: true, preflight: false })
  })
  it('playback while presenting is the players and nothing else, ads included', () => {
    expect(panelsFor({ ...DEFAULT_VIEW, present: true }, admin)).toEqual({ telemetry: false, benchReport: false, network: false, ads: false, pin: false, scenario: false, timeline: false, preflight: false })
  })
  it('a non-admin never gets the scenario or the strip', () => {
    const p = panelsFor({ ...network, present: false }, user)
    expect([p.scenario, p.timeline, p.preflight, p.network]).toEqual([false, false, false, false])
  })
  it('is kept in the address and left out when off', () => {
    expect(withView('', { ...DEFAULT_VIEW, present: true })).toBe('?present=1')
    expect(readView('?present=1').present).toBe(true)
    expect(readView('?present=yes').present).toBe(false)
    expect(withView('?present=1&stream=x', DEFAULT_VIEW)).toBe('?stream=x')
    const v = { ...network }
    expect(readView(withView('', v))).toEqual(v)
  })
})

describe('comparisons', () => {
  it('formats and network conditions are offered to admins only', () => {
    expect(availableCompares(admin).map((c) => c.id)).toEqual(['transports', 'deliveries', 'formats', 'network'])
    expect(availableCompares(user).map((c) => c.id)).toEqual(['transports', 'deliveries'])
  })
  it('every comparison has a one-line hint and a layout of four quadrants that lifts the cap', () => {
    for (const c of COMPARES) {
      expect(c.hint.length).toBeGreaterThan(10)
      expect(layoutFor(c.id).slots).toHaveLength(4)
      expect(layoutFor(c.id).comparing).toBe(true)
    }
    expect(Object.keys(COMPARE_LAYOUTS).sort()).toEqual(COMPARES.map((c) => c.id).sort())
  })
  it('playback layouts do not lift the cap', () => {
    expect(PLAYBACK_LAYOUTS.every((l) => !l.comparing && l.slots.length === 4)).toBe(true)
  })
  it('the transport layout is the one the lab listeners are shaped for', () => {
    expect(layoutFor('transports').slots.map((s) => s.transport)).toEqual(['h1', 'h2', 'h3', null])
    expect(layoutFor('network').slots).toEqual(layoutFor('transports').slots)
  })
})

describe('the address bar', () => {
  it('reads the mode and comparison, and anything else is the default', () => {
    expect(readView('?mode=benchmark&compare=network')).toEqual({ ...DEFAULT_VIEW, mode: 'benchmark', compare: 'network' })
    expect(readView('?mode=nope&compare=x')).toEqual(DEFAULT_VIEW)
    expect(readView('')).toEqual(DEFAULT_VIEW)
  })
  it('writes nothing for the default view, and keeps the other parameters', () => {
    expect(withView('', DEFAULT_VIEW)).toBe('')
    expect(withView('?delivery=local&stream=bbb-hls', { ...DEFAULT_VIEW, mode: 'benchmark' })).toBe('?delivery=local&stream=bbb-hls&mode=benchmark&compare=transports')
    expect(withView('?mode=benchmark&compare=network&stream=x', DEFAULT_VIEW)).toBe('?stream=x')
  })
  it('round-trips', () => {
    const v = { ...DEFAULT_VIEW, mode: 'benchmark' as const, compare: 'deliveries' as const }
    expect(readView(withView('', v))).toEqual(v)
  })
})
