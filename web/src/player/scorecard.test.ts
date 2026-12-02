import { describe, expect, it } from 'vitest'
import type { TelemetryEvent } from '../telemetry/types'
import { scorecard, sentencesFor } from './scorecard'
import { reactions } from '../history/reaction'

const ev = (slot: number, type: TelemetryEvent['type'], t: number, data: Record<string, unknown> = {}): TelemetryEvent => ({ t, slot, streamId: slot === 0 ? 'bbb-hls' : 'bbb-dash', delivery: 'local', type, data })
const net = (t: number, data: Record<string, unknown>): TelemetryEvent => ({ t, slot: -1, streamId: '', delivery: 'local', type: 'net-change', data: { active: true, rttMs: 20, lossPct: 0, downKbps: null, upKbps: null, mtu: 1500, ...data } })
const NET = [net(1_000, {}), net(20_000, { downKbps: 1500 }), net(50_000, {})]
const v = (slot: number, t: number, height: number) => ev(slot, 'variant-change', t, { height })
const request = (slot: number) => ev(slot, 'request', 2_000, { kind: 'segment', url: 'https://localhost:8442/a', transport: 'h2', latencyMs: 10, bytes: 100 })

const EVENTS = [
  ...NET,
  ev(0, 'abr-cap', 400, { maxHeight: null, pinned: false }), ev(0, 'load-start', 500), ev(0, 'first-frame', 1_500), v(0, 1_500, 720), request(0), v(0, 23_000, 360), v(0, 58_000, 720),
  ev(1, 'abr-cap', 400, { maxHeight: null, pinned: true }), ev(1, 'load-start', 500), ev(1, 'first-frame', 1_500), v(1, 1_500, 720), request(1), ev(1, 'buffering-start', 30_000), ev(1, 'buffering-end', 40_000),
]

describe('scorecard', () => {
  const rows = scorecard(EVENTS, 80_000)
  it('has a row for each quadrant that played, labelled with its stream, connection and whether it adapts', () => {
    expect(rows.map((r) => r.label)).toEqual(['bbb-hls · HTTP/2 · adaptive', 'bbb-dash · HTTP/2 · pinned'])
    expect(rows.map((r) => r.slot)).toEqual([0, 1])
  })
  it('calls a single-file MP4 fixed quality, and says it kept its quality and froze', () => {
    const mp4 = [...NET, ev(0, 'load-start', 500), ev(0, 'first-frame', 1_500), ev(0, 'variant-change', 1_500, { height: 720, fixed: true }), ev(0, 'buffering-start', 30_000), ev(0, 'buffering-end', 36_000)].map((e) => (e.slot === 0 ? { ...e, streamId: 'bbb-mp4' } : e))
    const [row] = scorecard(mp4, 80_000)
    expect(row.label).toBe('bbb-mp4 · fixed quality (one file)')
    expect(row.sentences[0]).toContain('Kept the same quality (720p). Froze 1 time, 6.0 s in all.')
  })
  it('says what the adaptive one did, with times', () => {
    expect(rows[0].sentences[0]).toBe('When the network got worse (rtt 20 ms, loss 0 %, down 1.5 Mbps, up unlimited, mtu 1500): Stepped down to 360p after 3.0 s. Never froze.')
    expect(rows[0].sentences[1]).toBe('When it recovered: Back to its best quality after 8.0 s. Never froze.')
  })
  it('says what the pinned one did: no change of quality, and how long it froze', () => {
    expect(rows[1].sentences[0]).toContain('Kept the same quality (720p). Froze 1 time, 10.0 s in all.')
    expect(rows[1].sentences[1]).toContain('Was already at its best quality')
  })
  it('a quadrant that never played has no row', () => {
    expect(scorecard(NET, 80_000)).toEqual([])
  })
})

describe('sentencesFor', () => {
  it('says nothing for a mixed change, and says when quality never came back', () => {
    const e = [ev(0, 'load-start', 500), ev(0, 'first-frame', 1_500), v(0, 1_500, 720), v(0, 23_000, 360), net(1_000, {}), net(20_000, { downKbps: 1500 }), net(50_000, { rttMs: 5, downKbps: 900 })]
    const rs = reactions(e, 0, 80_000)
    expect(sentencesFor(rs[1])).toEqual([])
    const back = reactions([...e.slice(0, 6), net(50_000, {})], 0, 80_000)
    expect(sentencesFor(back[1])[0]).toContain('Did not get back to its best quality')
  })
})
