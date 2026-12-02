import { describe, expect, it } from 'vitest'
import type { Stream } from '../catalog'
import { buildDrawer, optionLabel } from './drawer'

const stream = (id: string, group: string, title: string, protocol: 'hls' | 'dash' | 'progressive', kind: 'VOD' | 'LIVE' = 'VOD'): Stream => ({
  id, group, title, kind, license: '', attribution: '', sourceUrl: '', variants: { local: { protocol, location: `/${id}` }, direct: { protocol, location: `/${id}` } },
})
const LOCAL = [
  stream('bbb-hls', 'bbb', 'Big Buck Bunny (HLS)', 'hls'),
  stream('bbb-dash', 'bbb', 'Big Buck Bunny (DASH)', 'dash'),
  stream('bbb-mp4', 'bbb', 'Big Buck Bunny (MP4, faststart)', 'progressive'),
  stream('bbb-mp4-moovlast', 'bbb', 'Big Buck Bunny (MP4, moov last)', 'progressive'),
  stream('live-bbb', 'bbb', 'Big Buck Bunny (simulated live, HLS)', 'hls', 'LIVE'),
  stream('selftest-hls', 'selftest', 'Self test (HLS)', 'hls'),
]
const label = (d: string) => ({ local: 'Origin (local)', direct: 'Direct (public)', 's3-near': 'S3 near' })[d] ?? d

describe('buildDrawer', () => {
  const sources = buildDrawer({ deliveries: ['direct', 'local', 's3-near'], streamsOf: (d) => (d === 'local' ? LOCAL : d === 'direct' ? [stream('llamigos', 'llamigos', 'Caminandes 3: Llamigos', 'progressive')] : []), labelOf: label })
  it('has a section per source, in the order given, even one with nothing to offer', () => {
    expect(sources.map((s) => [s.label, s.titles.length])).toEqual([['Direct (public)', 1], ['Origin (local)', 2], ['S3 near', 0]])
  })
  it('groups the formats of one title under one name, one button each', () => {
    const bbb = sources[1].titles[0]
    expect(bbb.name).toBe('Big Buck Bunny')
    expect(bbb.options).toEqual([
      { streamId: 'bbb-hls', label: 'HLS' }, { streamId: 'bbb-dash', label: 'DASH' }, { streamId: 'bbb-mp4', label: 'MP4' },
      { streamId: 'bbb-mp4-moovlast', label: 'MP4 moov last' }, { streamId: 'live-bbb', label: 'Live' },
    ])
  })
  it('drops only a bracketed format from a lone stream\'s name, and labels a public progressive file MP4', () => {
    expect(sources[0].titles[0]).toEqual({ group: 'llamigos', name: 'Caminandes 3: Llamigos', options: [{ streamId: 'llamigos', label: 'MP4' }] })
    expect(sources[1].titles[1].name).toBe('Self test')
  })
  it('names a Live-only group by its live stream', () => {
    expect(optionLabel(stream('x', 'x', 'X', 'hls', 'LIVE'), 'local')).toBe('Live')
  })
})
