import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { TelemetryEvent } from '../telemetry/types'
import { RunReplay } from './RunReplay'

const ev = (slot: number, type: TelemetryEvent['type'], t: number, data: Record<string, unknown> = {}): TelemetryEvent => ({ t, slot, streamId: `s${slot}`, delivery: 'local', type, data })
const net = (t: number, data: Record<string, unknown> = {}): TelemetryEvent => ({ t, slot: -1, streamId: '', delivery: 'local', type: 'net-change', data: { active: true, rttMs: 20, lossPct: 0, downKbps: null, upKbps: null, mtu: 1500, ...data } })
const played = [ev(0, 'load-start', 1_000), ev(0, 'first-frame', 2_000), ev(0, 'variant-change', 2_000, { height: 720 }), ev(0, 'variant-change', 24_000, { height: 360 })]

describe('RunReplay', () => {
  it('shows nothing for a run made without shaping', () => {
    expect(renderToStaticMarkup(<RunReplay blob={{ events: played, nowMs: 60_000 }} />)).toBe('')
  })
  it('shows the strip, what each player did, and the changes in seconds from the start of play', () => {
    const events = [net(500), ...played, net(21_000, { downKbps: 2000 })].sort((a, b) => a.t - b.t)
    const html = renderToStaticMarkup(<RunReplay blob={{ events, nowMs: 60_000 }} />)
    expect(html).toContain('The network during this run')
    expect(html).toContain('Connection speed')
    expect(html).toContain('What each player did')
    expect(html).toContain('Stepped down to 360p')
    expect(html).toContain('At the start')
    expect(html).toContain('20.0 s:')
  })
})
