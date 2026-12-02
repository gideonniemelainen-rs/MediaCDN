import { describe, expect, it } from 'vitest'
import type { TelemetryEvent } from '../telemetry/types'
import { bufferLevel, plainStats } from './plain'

const ev = (type: TelemetryEvent['type'], t: number, data: Record<string, unknown> = {}): TelemetryEvent => ({ t, slot: 0, streamId: 'bbb-hls', delivery: 'local', type, data })
const base = [ev('load-start', 0), ev('first-frame', 1_000), ev('variant-change', 1_000, { height: 720 })]
const req = (transport: string) => ev('request', 1_100, { kind: 'segment', url: 'https://localhost:8443/a.m4s', transport, latencyMs: 20, bytes: 1000 })

describe('plainStats', () => {
  it('is null for a quadrant that has not played', () => {
    expect(plainStats([], 0, 5_000)).toBeNull()
  })
  it('names the protocol in full, and nothing until a request has said', () => {
    expect(plainStats([...base, req('h3')], 0, 5_000)?.protocol).toBe('HTTP/3')
    expect(plainStats([...base, req('h1')], 0, 5_000)?.protocol).toBe('HTTP/1.1')
    expect(plainStats(base, 0, 5_000)?.protocol).toBeNull()
  })
  it('calls a single-file MP4 "One file", since it makes no requests that could say what connection it used', () => {
    const mp4 = [ev('load-start', 0), ev('first-frame', 1_000), ev('variant-change', 1_000, { height: 720, fixed: true })]
    expect(plainStats(mp4, 0, 5_000)?.protocol).toBe('One file')
  })
  it('reads the picture height and stored video from the latest sample, and remembers the best height', () => {
    const e = [...base, ev('variant-change', 3_000, { height: 360 }), ev('sample', 4_000, { height: 360, bufferedAhead: 7.2 })]
    expect(plainStats(e, 0, 5_000)).toMatchObject({ height: 360, bestHeight: 720, bufferS: 7.2, buffer: 'healthy', started: true })
  })
  it('counts freezes, and knows it is frozen now only while one is open', () => {
    const open = [...base, ev('buffering-start', 2_000), ev('buffering-end', 4_000), ev('buffering-start', 4_500)]
    expect(plainStats(open, 0, 6_000)).toMatchObject({ stalls: 2, stalledNow: true })
    expect(plainStats(open.slice(0, -1), 0, 6_000)).toMatchObject({ stalls: 1, stalledNow: false })
    expect(plainStats(open.slice(0, -1), 0, 6_000)?.stalledS).toBe(2)
  })
  it('buffering before the first frame is starting up, not frozen', () => {
    const e = [ev('load-start', 0), ev('buffering-start', 100), ev('first-frame', 1_000), ev('variant-change', 1_000, { height: 480 })]
    expect(plainStats(e, 0, 2_000)).toMatchObject({ stalls: 0, stalledNow: false })
    expect(plainStats([ev('load-start', 0), ev('buffering-start', 100)], 0, 2_000)).toMatchObject({ stalledNow: false, started: false })
  })
})

describe('bufferLevel', () => {
  it('is empty under a second, low under five, healthy from there', () => {
    expect([0, 0.9, 1, 4.9, 5, 30].map(bufferLevel)).toEqual(['empty', 'empty', 'low', 'low', 'healthy', 'healthy'])
  })
})
