import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { GLOSSARY } from './glossary'
import type { PlainStats } from './plain'
import { PlainStatsView } from './PlainStats'

const stats = (over: Partial<PlainStats> = {}): PlainStats => ({ protocol: 'HTTP/3', height: 720, bestHeight: 720, bufferS: 12, buffer: 'healthy', stalls: 0, stalledS: 0, stalledNow: false, started: true, ...over })
const draw = (s: PlainStats) => renderToStaticMarkup(<PlainStatsView stats={s} />)

describe('PlainStatsView', () => {
  it('says each thing in words: connection, quality, stored video, freezes', () => {
    const html = draw(stats())
    expect(html).toContain('HTTP/3')
    expect(html).toContain('720p')
    expect(html).toContain('12 s')
    expect(html).toContain('never')
    expect(html).not.toContain('was ')
    expect(html).not.toContain('Frozen: waiting')
  })
  it('shows a lowered quality with what it was', () => {
    expect(draw(stats({ height: 360 }))).toContain('was 720p')
  })
  it('shows freezes with their count and time, and an alert while frozen', () => {
    expect(draw(stats({ stalls: 1, stalledS: 4.12 }))).toContain('1 time, 4.1 s')
    expect(draw(stats({ stalls: 2, stalledS: 15 }))).toContain('2 times, 15 s')
    expect(draw(stats({ stalledNow: true }))).toContain('Frozen: waiting for video')
  })
  it('colours the stored-video meter by how close it is to running dry', () => {
    expect(draw(stats({ buffer: 'low', bufferS: 3 }))).toContain('plain-meter low')
    expect(draw(stats({ buffer: 'empty', bufferS: 0 }))).toContain('plain-meter empty')
  })
  it('explains every term in a tooltip, with no jargon left unexplained', () => {
    const html = draw(stats())
    for (const id of ['protocol', 'quality', 'buffer', 'frozen'] as const) expect(html).toContain(GLOSSARY.find((t) => t.id === id)!.meaning.slice(0, 30))
  })
  it('shows an ellipsis for what is not known yet', () => {
    expect(draw(stats({ protocol: null, height: null, bufferS: null, buffer: null }))).toContain('…')
  })
})
