import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TitleOverview, TitleTable } from './TitlesPage'
import type { TitleDetail, TitleSummary } from './types'

const NOW = 1_800_000_000_000
const sample: TitleSummary = { id: 'bbb', source: 'sample', local: { present: true, files: 3, bytes: 4_200_000 }, s3: { known: false, present: false }, createdAt: null, uploads: 0, runs: 1, benchmarks: 2, lastBenchmark: NOW - 3_600_000 }
const upload: TitleSummary = { keptBytes: 12_000_000, id: 'ugc-clip', source: 'upload', local: { present: true, files: 9, bytes: 9_000_000 }, s3: { known: true, present: true, at: NOW - 60_000 }, createdAt: NOW - 86_400_000, uploads: 1, runs: 0, benchmarks: 0, lastBenchmark: null }

describe('TitleTable', () => {
  it('links each Title to its page and says where it lives', () => {
    const html = renderToStaticMarkup(<TitleTable titles={[sample, upload]} now={NOW} isAdmin={false} />)
    expect(html).toContain('<a href="/titles/?id=bbb">bbb</a>')
    expect(html).toContain('<a href="/titles/?id=ugc-clip">ugc-clip</a>')
    expect(html).toContain('local · S3 1 min ago')
    expect(html).toContain('4.2 MB')
    expect(html).toContain('12.0 MB')
    expect(html).toContain('1 h ago')
    expect(html).toContain('never')
  })
  it('marks a sample, and says so where an upload would show its age', () => {
    const html = renderToStaticMarkup(<TitleTable titles={[sample]} now={NOW} isAdmin={false} />)
    expect(html).toContain('sample')
    expect(renderToStaticMarkup(<TitleTable titles={[sample]} now={NOW} isAdmin />)).toContain('no upload')
  })
  it('says what to do when there are none', () => {
    expect(renderToStaticMarkup(<TitleTable titles={[]} now={NOW} isAdmin={false} />)).toContain('No Titles yet')
  })
})

describe('TitleOverview', () => {
  const detail: TitleDetail = {
    ...upload,
    kept: { present: false },
    retention: { local: 9_000_000, source: 0, mezzanine: 0, total: 0 },
    events: [
      { type: 'benchmark', id: 'b1', at: NOW - 1000, owner: 'pat', deliveries: ['local', 's3-near'] },
      { type: 'upload', id: 'u1', at: NOW - 86_400_000, status: 'success', owner: 'pat', name: 'clip.mov', durationMs: 4200, options: { packager: 'shaka', publishToS3: true }, s3: true },
    ],
  }
  it('shows where it lives, a link to watch it, and its events in the order given', () => {
    const html = renderToStaticMarkup(<TitleOverview title={detail} now={NOW} />)
    expect(html).toContain('9.0 MB · 9 files')
    expect(html).toContain('published 1 min ago')
    expect(html).toContain('href="/?delivery=local&amp;stream=ugc-clip-hls"')
    expect(html.indexOf('Browser benchmark')).toBeLessThan(html.indexOf('Upload of clip.mov (Shaka Packager, to S3)'))
  })
  it('offers no Player link when nothing is local, and says when there are no events', () => {
    const html = renderToStaticMarkup(<TitleOverview title={{ ...detail, local: { present: false }, events: [] }} now={NOW} />)
    expect(html).not.toContain('Watch in the Player')
    expect(html).toContain('Nothing recorded for this Title yet')
    expect(html).toContain('not on the local origin')
  })
})
