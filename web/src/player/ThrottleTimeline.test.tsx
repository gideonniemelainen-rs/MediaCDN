import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TimelineView } from './ThrottleTimeline'
import type { Timeline } from './timeline'

const timeline: Timeline = {
  spanSec: 60,
  net: [{ t: 0, kbps: null, label: 'x' }, { t: 20, kbps: 2000, label: 'y' }, { t: 50, kbps: null, label: 'x' }],
  maxKbps: 2000,
  players: [
    { slot: 0, label: 'bbb-hls', quality: [{ t: 1, height: 720 }, { t: 23, height: 360 }, { t: 55, height: 720 }], stalls: [] },
    { slot: 2, label: 'bbb-hls (pinned)', quality: [{ t: 1, height: 720 }], stalls: [{ from: 30, to: 40 }] },
  ],
  maxHeight: 720,
}
const html = renderToStaticMarkup(<TimelineView timeline={timeline} />)

describe('TimelineView', () => {
  it('describes the speed over time in its label, in words', () => {
    expect(html).toContain('Connection speed over the last 60 s: no limit, then 2 Mbps, then no limit')
  })
  it('draws a line for each player that played, coloured by its quadrant, and a legend naming each', () => {
    expect(html).toContain('class="quality s0"')
    expect(html).toContain('class="quality s2"')
    expect(html).not.toContain('class="quality s1"')
    expect(html).toContain('Quadrant 3: bbb-hls (pinned)')
  })
  it('shades the time a player was frozen, in its own colour', () => {
    expect(html).toContain('class="stall s2"')
    expect(html).toContain('frozen')
  })
  it('labels the quality axis in pixels and the time axis backwards from now', () => {
    expect(html).toContain('>720p<')
    expect(html).toContain('>-60 s<')
    expect(html).toContain('>0 s<')
  })
})
