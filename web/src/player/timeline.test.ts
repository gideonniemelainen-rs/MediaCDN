import { describe, expect, it } from 'vitest'
import type { TelemetryEvent } from '../telemetry/types'
import { buildTimeline } from './timeline'

const ev = (slot: number, type: TelemetryEvent['type'], t: number, data: Record<string, unknown> = {}): TelemetryEvent => ({ t, slot, streamId: `s${slot}`, delivery: 'local', type, data })
const net = (t: number, data: Record<string, unknown> = {}): TelemetryEvent => ({ t, slot: -1, streamId: '', delivery: 'local', type: 'net-change', data: { active: true, rttMs: 20, lossPct: 0, downKbps: null, upKbps: null, mtu: 1500, ...data } })
const played = (slot: number, ...heights: [number, number][]) => [ev(slot, 'load-start', 0), ev(slot, 'first-frame', 1_000), ...heights.map(([t, h]) => ev(slot, 'variant-change', t, { height: h }))]

describe('buildTimeline', () => {
  it('is null with nothing recorded', () => {
    expect(buildTimeline([], 10_000)).toBeNull()
  })
  it('puts the network and each player on one axis in seconds from the window start', () => {
    const e = [net(0), net(20_000, { downKbps: 2000 }), ...played(0, [1_000, 720], [23_000, 360])]
    const t = buildTimeline(e, 40_000)!
    expect(t.spanSec).toBe(40)
    expect(t.net.map((n) => [n.t, n.kbps])).toEqual([[0, null], [20, 2000]])
    expect(t.players[0].quality).toEqual([{ t: 1, height: 720 }, { t: 23, height: 360 }])
    expect(t.maxKbps).toBe(2000)
    expect(t.maxHeight).toBe(720)
  })
  it('keeps only the last window, carrying the change and the quality in force at its start', () => {
    const e = [net(0), net(100_000, { downKbps: 1500 }), ...played(0, [1_000, 720], [120_000, 360])]
    const t = buildTimeline(e, 200_000, { windowSec: 90 })!
    expect(t.spanSec).toBe(90)
    // the change at 100 s was already in force when the window opened (at 110 s), so it is drawn from the left edge
    expect(t.net.map((n) => [n.t, n.kbps])).toEqual([[0, 1500]])
    expect(t.players[0].quality).toEqual([{ t: 0, height: 720 }, { t: 10, height: 360 }])
  })
  it('turns buffering into frozen spans, one still open running to now, and ignores startup buffering', () => {
    const e = [net(0), ...played(0, [1_000, 720]), ev(0, 'buffering-start', 5_000), ev(0, 'buffering-end', 9_000), ev(0, 'buffering-start', 30_000)]
    const t = buildTimeline(e, 35_000)!
    expect(t.players[0].stalls).toEqual([{ from: 5, to: 9 }, { from: 30, to: 35 }])
    const startup = [net(0), ev(0, 'load-start', 0), ev(0, 'buffering-start', 100), ev(0, 'buffering-end', 800), ev(0, 'first-frame', 1_000)]
    expect(buildTimeline(startup, 5_000)!.players[0].stalls).toEqual([])
  })
  it('a quadrant that never played is not drawn, and a pinned one says so', () => {
    const e = [net(0), ...played(1, [1_000, 480]), ev(1, 'abr-cap', 500, { maxHeight: null, pinned: true })]
    const t = buildTimeline(e, 10_000)!
    expect(t.players.map((p) => [p.slot, p.label])).toEqual([[1, 's1 (pinned)']])
  })
  it('shaping turned off is no limit on the line', () => {
    const t = buildTimeline([net(0, { downKbps: 1000 }), net(5_000, { active: false })], 10_000)!
    expect(t.net.map((n) => n.kbps)).toEqual([1000, null])
  })
})
