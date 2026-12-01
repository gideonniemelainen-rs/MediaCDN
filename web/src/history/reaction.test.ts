import { describe, expect, it } from 'vitest'
import type { TelemetryEvent } from '../telemetry/types'
import { networkSteps, reactions } from './reaction'

const ev = (type: TelemetryEvent['type'], t: number, data: Record<string, unknown> = {}, slot = 0): TelemetryEvent => ({ t, slot, streamId: 'bbb-hls', delivery: 'local', type, data })
const net = (t: number, data: Record<string, unknown>): TelemetryEvent => ({ t, slot: -1, streamId: '', delivery: 'local', type: 'net-change', data: { active: true, rttMs: 20, lossPct: 0, downKbps: null, upKbps: null, mtu: 1500, ...data } })
const variant = (t: number, height: number, slot = 0) => ev('variant-change', t, { height, bandwidth: height * 4000 }, slot)

// Good network; at 20 s the download drops to 1.5 Mbps; at 50 s it is restored.
const NET = [net(1_000, {}), net(20_000, { downKbps: 1500 }), net(50_000, {})]
const ADAPTIVE = [
  ev('load-start', 500), ev('first-frame', 1_500), variant(1_500, 720),
  variant(23_000, 480), variant(26_000, 360),
  variant(55_000, 480), variant(60_000, 720),
]

describe('networkSteps', () => {
  it('says whether each change made things worse or better, the first being the start', () => {
    expect(networkSteps(NET).map((s) => s.kind)).toEqual(['start', 'worse', 'better'])
  })
  it('a repeat of the same conditions is not a change; a mix of better and worse is mixed', () => {
    expect(networkSteps([net(1, {}), net(2, {}), net(3, { rttMs: 80, downKbps: null, lossPct: 0 })]).map((s) => s.kind)).toEqual(['start', 'worse'])
    expect(networkSteps([net(1, { rttMs: 100 }), net(2, { rttMs: 20, downKbps: 1000 })]).map((s) => s.kind)).toEqual(['start', 'mixed'])
  })
  it('shaping that was turned off is the unshaped network', () => {
    const steps = networkSteps([net(1, { rttMs: 100 }), net(2, { active: false })])
    expect(steps[1].kind).toBe('better')
    expect(steps[1].summary).toBe('not shaped')
  })
  it('ignores events that are not network changes, and orders by time', () => {
    expect(networkSteps([ev('sample', 5), net(30, { rttMs: 90 }), net(10, {})]).map((s) => s.t)).toEqual([10, 30])
  })
})

describe('reactions', () => {
  it('an adaptive player steps down soon after the drop and is back up after the restore, with no stall', () => {
    const [drop, restore] = reactions([...NET, ...ADAPTIVE], 0, 80_000)
    expect(drop).toMatchObject({ heightBefore: 720, lowestHeight: 360, reactionMs: 3_000, stalls: 0, stalledMs: 0, recoveredMs: null })
    expect(restore).toMatchObject({ heightBefore: 360, reactionMs: 5_000, recoveredMs: 10_000, stalls: 0 })
  })
  it('a player that cannot step down stalls: no reaction, stalls counted and timed inside the window', () => {
    const pinned = [ev('load-start', 500, {}, 1), ev('first-frame', 1_500, {}, 1), variant(1_500, 720, 1), ev('buffering-start', 30_000, {}, 1), ev('buffering-end', 38_000, {}, 1), ev('buffering-start', 44_000, {}, 1), ev('buffering-end', 47_000, {}, 1)]
    const [drop, restore] = reactions([...NET, ...pinned], 1, 80_000)
    expect(drop).toMatchObject({ reactionMs: null, stalls: 2, stalledMs: 11_000, lowestHeight: 720 })
    expect(restore).toMatchObject({ stalls: 0, stalledMs: 0, recoveredMs: 0 })
  })
  it('a stall in progress is counted up to now, and one that spans a change is shared between the two windows', () => {
    const e = [ev('load-start', 500), ev('first-frame', 1_500), variant(1_500, 720), ev('buffering-start', 45_000), ...NET]
    const [drop, restore] = reactions(e, 0, 60_000)
    expect(drop.stalledMs).toBe(5_000)
    expect(restore.stalledMs).toBe(10_000)
    expect(drop.stalls).toBe(1)
    expect(restore.stalls).toBe(0)
  })
  it('buffering before the first frame is startup, not a stall', () => {
    const e = [ev('load-start', 500), ev('buffering-start', 800), ev('buffering-end', 1_400), ev('first-frame', 1_500), variant(1_500, 720), ...NET]
    expect(reactions(e, 0, 80_000).every((r) => r.stalls === 0)).toBe(true)
  })
  it('only changes after the quadrant started playing are reacted to, and a quadrant that never played has none', () => {
    const late = [ev('load-start', 30_000), ev('first-frame', 31_000), variant(31_000, 480)]
    const r = reactions([...NET, ...late], 0, 80_000)
    expect(r.map((x) => x.step.kind)).toEqual(['better'])
    expect(reactions(NET, 2, 80_000)).toEqual([])
  })
  it('reads only the latest session of the quadrant', () => {
    const old = [ev('load-start', 100), ev('first-frame', 200), variant(200, 1080), ev('buffering-start', 25_000), ev('buffering-end', 26_000)]
    const r = reactions([...old, ...NET, ...ADAPTIVE], 0, 80_000)
    expect(r[0].heightBefore).toBe(720)
    expect(r[0].stalls).toBe(0)
  })
})
