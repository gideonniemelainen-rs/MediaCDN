import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DeliveryAnalysisView, SessionTable, StageBar, UploadAnalysisCard, UploadAnalysisView } from './AnalysisViews'
import { TabStrip } from './TitlesPage'
import type { BenchmarkAnalysis, TitleAnalysis, UploadAnalysis } from './types'

const NOW = 1_800_000_000_000
const upload = (over: Partial<UploadAnalysis> = {}): UploadAnalysis => ({
  id: 'aaaa0001', at: NOW - 3_600_000, status: 'success', durationMs: 10_000, owner: 'pat', name: 'clip.mov', options: { packager: 'shaka', publishToS3: false }, bytes: 5_000_000,
  stages: [
    { id: 'probe', label: 'Probe', status: 'success', summary: 'h264 1280x720', durationMs: 1000 },
    { id: 'ladder', label: 'Ladder', status: 'success', summary: '2 rungs', durationMs: 6000 },
    { id: 'publish', label: 'Publish', status: 'queued', summary: null, durationMs: null },
  ],
  ladder: { fixed: false, reason: null, class: 'film', rungs: [{ height: 360, kbps: 538 }, { height: 720, kbps: 2800 }] },
  warnings: ['variable frame rate'], packager: 'shaka', packagedBytes: 3_000_000, ...over,
})
const analysis = (over: Partial<TitleAnalysis> = {}): TitleAnalysis => ({ id: 'clip', uploads: [], benchmarks: [], sessions: [], ...over })

const report = {
  generatedAt: 't', config: { slug: 'clip', rung: 'media_1.m3u8', segments: 6, rounds: 2, targets: [] },
  results: { local: { requests: 12, errors: 0, bytes: 1, ttfbMs: { n: 1, p50: 1, p95: 2, p99: 3, mean: 1 }, segmentMs: { n: 1, p50: 2, p95: 3, p99: 4, mean: 2 }, segmentMbps: 900, hitRatio: null } },
  perRound: { local: [{ round: 0, firstSegmentMs: 3, ttfbMs: 1 }, { round: 1, firstSegmentMs: 2, ttfbMs: 1 }] },
  cost: { assumptions: { hitRatio: 0.9, hitRatioSource: 'assumed', note: 'n' }, scenarios: [], breakEvenGbPerMonth: null, ratesNote: 'r' },
}
const bench = (runId: string, over: Partial<BenchmarkAnalysis> = {}): BenchmarkAnalysis => ({ runId, at: NOW - 1000, owner: 'admin', schemaVersion: 1, report, ...over })

describe('StageBar', () => {
  it('draws a block per stage that took time, in proportion, and says it in words', () => {
    const html = renderToStaticMarkup(<StageBar upload={upload()} />)
    expect(html.match(/<span /g)).toHaveLength(2)
    expect(html).toContain('width:14.28')
    expect(html).toContain('aria-label="Time by stage: Probe 1.0 s, Ladder 6.0 s; 7.0 s in all"')
  })
  it('says so when nothing was timed', () => {
    expect(renderToStaticMarkup(<StageBar upload={upload({ stages: [] })} />)).toContain('No stage timings')
  })
})

describe('UploadAnalysisCard', () => {
  it('shows the outcome, what was chosen, where the time went and what the ladder decided', () => {
    const html = renderToStaticMarkup(<UploadAnalysisCard upload={upload()} all={[upload()]} now={NOW} />)
    expect(html).toContain('clip.mov')
    expect(html).toContain('took 10.0 s')
    expect(html).toContain('source 5.0 MB')
    expect(html).toContain('packaged 3.0 MB')
    expect(html).toContain('shaka')
    expect(html).toContain('Ladder took the longest: 86% of the 7.0 s')
    expect(html).toContain('Measured for this content (film)')
    expect(html).toContain('-33%')
    expect(html).toContain('variable frame rate')
  })
  it('says the fixed table was used, and why', () => {
    const html = renderToStaticMarkup(<UploadAnalysisCard upload={upload({ ladder: { fixed: true, reason: 'complexity probe failed', class: null, rungs: [{ height: 720, kbps: 2800 }] } })} all={[]} now={NOW} />)
    expect(html).toContain('The fixed table: complexity probe failed.')
    expect(html).toContain('<td class="num">0%</td>')
  })
  it('compares with the other uploads of the Title when there are some', () => {
    const slow = upload({ id: 'aaaa0002', durationMs: 30_000 })
    expect(renderToStaticMarkup(<UploadAnalysisCard upload={slow} all={[upload(), slow]} now={NOW} />)).toContain('3.0× as long as the median of this Title&#x27;s other uploads (10.0 s)')
    expect(renderToStaticMarkup(<UploadAnalysisCard upload={upload()} all={[upload(), slow]} now={NOW} />)).toContain('3.0× faster than')
  })
  it('leaves out the ladder and warnings it does not have', () => {
    const html = renderToStaticMarkup(<UploadAnalysisCard upload={upload({ ladder: null, warnings: [] })} all={[]} now={NOW} />)
    expect(html).not.toContain('Ladder</h4>')
    expect(html).not.toContain('Validation warnings')
  })
})

describe('UploadAnalysisView', () => {
  it('explains the absence of uploads, which a sample Title has', () => {
    expect(renderToStaticMarkup(<UploadAnalysisView analysis={analysis()} now={NOW} />)).toContain('No upload of this Title is on record')
  })
})

describe('DeliveryAnalysisView', () => {
  it('says what to do when there is no benchmark', () => {
    expect(renderToStaticMarkup(<DeliveryAnalysisView analysis={analysis()} now={NOW} />)).toContain('No benchmark of this Title is on record')
  })
  it('shows a stored report: its per-round charts, its tables and what it measured', () => {
    const html = renderToStaticMarkup(<DeliveryAnalysisView analysis={analysis({ benchmarks: [bench('r0000001')] })} now={NOW} />)
    expect(html).toContain('First segment, by round')
    expect(html).toContain('Time to first byte, by round')
    expect(html).toContain('media_1.m3u8, 2 rounds × 6 segments')
    expect(html).toContain('<td>local</td>')
    expect(html).not.toContain('Median segment time, run by run')
  })
  it('offers a choice of run, and a trend, once there are two', () => {
    const html = renderToStaticMarkup(<DeliveryAnalysisView analysis={analysis({ benchmarks: [bench('r0000002'), bench('r0000001', { at: NOW - 9000 })] })} now={NOW} />)
    expect(html).toContain('<select')
    expect(html).toContain('(r0000002)')
    expect(html).toContain('Median segment time, run by run')
  })
  it('says a report of an unknown version cannot be drawn, instead of failing', () => {
    const html = renderToStaticMarkup(<DeliveryAnalysisView analysis={analysis({ benchmarks: [bench('r0000001', { schemaVersion: 7 })] })} now={NOW} />)
    expect(html).toContain('format this page does not know (version 7)')
    expect(html).not.toContain('by round')
  })
  it('lists what the Player\'s quadrants measured', () => {
    const sessions = [{ runId: 'x', at: NOW - 5000, owner: 'pat', slot: 0, streamId: 'clip-hls', delivery: 's3-near', startupMs: 120.4, rebufferCount: 1, rebufferRatio: 0.031, avgBitrateKbps: 1400, meanSegmentLatencyMs: 22.34, throughputKbps: 9000, errors: 0 }]
    const html = renderToStaticMarkup(<DeliveryAnalysisView analysis={analysis({ sessions })} now={NOW} />)
    expect(html).toContain('Played in the Player')
    expect(html).toContain('S3 near')
    expect(html).toContain('3.1%')
    expect(html).toContain('22.3')
    expect(renderToStaticMarkup(<SessionTable sessions={[{ ...sessions[0], startupMs: null }]} now={NOW} />)).toContain('<td class="num">–</td>')
  })
})

describe('TabStrip', () => {
  it('marks the open tab as selected', () => {
    const html = renderToStaticMarkup(<TabStrip tab="upload" onChange={() => {}} />)
    expect(html.match(/aria-selected="true"/g)).toHaveLength(1)
    expect(html).toMatch(/id="tab-upload"[^>]*aria-selected="true"|aria-selected="true"[^>]*id="tab-upload"/)
    for (const label of ['Overview', 'Upload analysis', 'Delivery analysis']) expect(html).toContain(label)
  })
})
