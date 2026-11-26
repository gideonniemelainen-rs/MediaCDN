import { describe, expect, it } from 'vitest'
import { againstOthers, ladderRows, readReport, roundSeries, stageShares, trendSeries } from './analysis'
import type { BenchmarkAnalysis, StageTiming } from './types'

const stage = (id: string, durationMs: number | null): StageTiming => ({ id, label: id.toUpperCase(), status: 'success', summary: null, durationMs })

describe('stageShares', () => {
  it('shares the time between the stages that took some, and names the slowest', () => {
    const r = stageShares([stage('probe', 100), stage('ladder', 300), stage('skipped', null), stage('zero', 0), stage('package', 600)])
    expect(r.totalMs).toBe(1000)
    expect(r.shares.map((s) => [s.id, s.share])).toEqual([['probe', 0.1], ['ladder', 0.3], ['package', 0.6]])
    expect(r.slowest?.id).toBe('package')
  })
  it('has nothing to say about an upload that timed nothing', () => {
    expect(stageShares([stage('a', null)])).toEqual({ shares: [], totalMs: 0, slowest: null })
  })
})

describe('againstOthers', () => {
  const u = (id: string, durationMs: number | null, status = 'success') => ({ id, durationMs, status })
  it('compares with the median of the Title\'s other finished uploads', () => {
    const all = [u('a', 1000), u('b', 2000), u('c', 4000), u('d', 3000, 'failed')]
    expect(againstOthers(all[0], all)).toEqual({ medianMs: 3000, ratio: 1000 / 3000 })
    expect(againstOthers(all[2], all)).toEqual({ medianMs: 1500, ratio: 4000 / 1500 })
  })
  it('has no comparison for a lone upload, or one that has not finished', () => {
    expect(againstOthers(u('a', 1000), [u('a', 1000)])).toBeNull()
    expect(againstOthers(u('a', null), [u('a', null), u('b', 5)])).toBeNull()
  })
})

describe('ladderRows', () => {
  it('sets each rung against the fixed table', () => {
    expect(ladderRows([{ height: 360, kbps: 538 }, { height: 720, kbps: 3500 }, { height: 123, kbps: 100 }])).toEqual([
      { height: 360, kbps: 538, fixedKbps: 800, deltaPct: -33 },
      { height: 720, kbps: 3500, fixedKbps: 2800, deltaPct: 25 },
      { height: 123, kbps: 100, fixedKbps: null, deltaPct: null },
    ])
  })
})

const report = {
  generatedAt: 't', config: { slug: 'bbb', rung: 'media_1.m3u8', segments: 6, rounds: 2, targets: [] }, cost: {},
  results: { local: { segmentMs: { p50: 2 } }, s3: { segmentMs: { p50: 40 } } },
  perRound: {
    local: [{ round: 0, firstSegmentMs: 3, ttfbMs: 1 }, { round: 1, firstSegmentMs: 2, ttfbMs: null }],
    s3: [{ round: 0, firstSegmentMs: 50, ttfbMs: 20 }],
  },
}
const bench = (runId: string, at: number, over: Partial<BenchmarkAnalysis> = {}, rep: unknown = report): BenchmarkAnalysis => ({ runId, at, owner: 'admin', schemaVersion: 1, report: rep, ...over })

describe('reports', () => {
  it('reads a stored report of the known version, and refuses others', () => {
    expect(readReport(bench('a', 1))).not.toBeNull()
    expect(readReport(bench('a', 1, { schemaVersion: 2 }))).toBeNull()
    expect(readReport(bench('a', 1, {}, { nope: true }))).toBeNull()
  })
  it('draws one line per target by round, leaving out rounds that measured nothing', () => {
    const r = readReport(bench('a', 1))!
    expect(roundSeries(r, 'firstSegmentMs').map((s) => [s.slot, s.label, s.points])).toEqual([
      [0, 'local', [{ t: 0, v: 3 }, { t: 1, v: 2 }]],
      [1, 's3', [{ t: 0, v: 50 }]],
    ])
    expect(roundSeries(r, 'ttfbMs')[0].points).toEqual([{ t: 0, v: 1 }])
  })
  it('a report with no per-round figures has no lines', () => {
    const { perRound: _p, ...old } = report
    expect(roundSeries(readReport(bench('a', 1, {}, old))!, 'ttfbMs')).toEqual([])
  })
})

describe('trendSeries', () => {
  it('plots each target\'s median segment time per run, oldest first, skipping runs it was not in', () => {
    const second = { ...report, results: { local: { segmentMs: { p50: 4 } } } }
    const { series, runs } = trendSeries([bench('new', 200, {}, second), bench('old', 100), bench('bad', 150, { schemaVersion: 9 })])
    expect(runs.map((r) => r.runId)).toEqual(['old', 'new'])
    expect(series.map((s) => [s.label, s.points])).toEqual([
      ['local', [{ t: 0, v: 2 }, { t: 1, v: 4 }]],
      ['s3', [{ t: 0, v: 40 }]],
    ])
  })
  it('is empty when there are no usable reports', () => {
    expect(trendSeries([])).toEqual({ series: [], runs: [] })
  })
})
