import { describe, expect, it, vi } from 'vitest'
import { isReport, isRunId, loadRunReport } from './benchReport'

const REPORT = {
  generatedAt: '2026-11-26T00:00:00Z',
  config: { slug: 'bbb', rung: 'media_1.m3u8', segments: 6, rounds: 5, targets: [{ name: 'local', base: 'http://localhost:8788' }] },
  results: { local: { requests: 10, errors: 0, bytes: 1, ttfbMs: { n: 1, p50: 1, p95: 1, p99: 1, mean: 1 }, segmentMs: { n: 1, p50: 1, p95: 1, p99: 1, mean: 1 }, segmentMbps: 100, hitRatio: null } },
  cost: { assumptions: { hitRatio: 0.9, hitRatioSource: 'assumed', note: 'n' }, scenarios: [], breakEvenGbPerMonth: null, ratesNote: 'r' },
}
const reply = (status: number, body: unknown) => vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))
const message = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    return (e as Error).message
  }
  throw new Error('expected a failure')
}

describe('isReport', () => {
  it('accepts a report and refuses anything else', () => {
    expect(isReport(REPORT)).toBe(true)
    for (const bad of [null, undefined, 3, 'x', [], {}, { results: {}, config: {} }, { ...REPORT, cost: undefined }]) expect(isReport(bad), JSON.stringify(bad)).toBe(false)
  })
})

describe('isRunId', () => {
  it('is the 8 hex digits the server makes', () => {
    expect(isRunId('1a2b3c4d')).toBe(true)
    for (const bad of ['', '1A2B3C4D', '1a2b3c4', '1a2b3c4d5', '../x', '1a2b3c4d/../x', 'zzzzzzzz']) expect(isRunId(bad), bad).toBe(false)
  })
})

describe('loadRunReport', () => {
  it('fetches the report a run saved', async () => {
    const fetchFn = reply(200, REPORT)
    expect((await loadRunReport('1a2b3c4d', fetchFn)).config.slug).toBe('bbb')
    expect(fetchFn).toHaveBeenCalledWith('/api/pipeline/runs/1a2b3c4d/files/report.json', { cache: 'no-store' })
  })

  it('does not even ask for something that is not a run id', async () => {
    const fetchFn = reply(200, REPORT)
    expect(await message(loadRunReport('../../auth/me', fetchFn))).toBe('not a run id')
    expect(fetchFn).not.toHaveBeenCalled()
  })

  it('says what went wrong in words a person can act on', async () => {
    expect(await message(loadRunReport('1a2b3c4d', reply(401, {})))).toMatch(/sign in as an admin/)
    expect(await message(loadRunReport('1a2b3c4d', reply(403, {})))).toMatch(/sign in as an admin/)
    expect(await message(loadRunReport('1a2b3c4d', reply(404, {})))).toBe('run 1a2b3c4d has no report')
    expect(await message(loadRunReport('1a2b3c4d', reply(500, {})))).toBe('could not load the report (HTTP 500)')
    expect(await message(loadRunReport('1a2b3c4d', vi.fn(async () => { throw new TypeError('down') })))).toBe('could not reach the pipeline server')
  })

  it('refuses a body that is not a report, including one that is not JSON', async () => {
    expect(await message(loadRunReport('1a2b3c4d', reply(200, { ok: true })))).toMatch(/not a bench report/)
    expect(await message(loadRunReport('1a2b3c4d', reply(200, '<html>login</html>')))).toMatch(/not a bench report/)
  })
})
