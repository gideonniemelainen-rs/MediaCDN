import { describe, expect, it } from 'vitest'
import { isReport } from './benchReport'

const REPORT = {
  generatedAt: '2026-11-26T00:00:00Z',
  config: { slug: 'bbb', rung: 'media_1.m3u8', segments: 6, rounds: 5, targets: [{ name: 'local', base: 'http://localhost:8788' }] },
  results: { local: { requests: 10, errors: 0, bytes: 1, ttfbMs: { n: 1, p50: 1, p95: 1, p99: 1, mean: 1 }, segmentMs: { n: 1, p50: 1, p95: 1, p99: 1, mean: 1 }, segmentMbps: 100, hitRatio: null } },
  cost: { assumptions: { hitRatio: 0.9, hitRatioSource: 'assumed', note: 'n' }, scenarios: [], breakEvenGbPerMonth: null, ratesNote: 'r' },
}
describe('isReport', () => {
  it('accepts a report and refuses anything else', () => {
    expect(isReport(REPORT)).toBe(true)
    for (const bad of [null, undefined, 3, 'x', [], {}, { results: {}, config: {} }, { ...REPORT, cost: undefined }]) expect(isReport(bad), JSON.stringify(bad)).toBe(false)
  })
})
