import { WORKFLOWS } from '@shared/workflows.ts'
import { describe, expect, it } from 'vitest'
import type { RunRow } from './api'
import { appendPage, applyNewest, durationLabel, formatWhen, openableWorkflow, paramsSummary, refreshPage, workflowLabel } from './history'
import { initialText, textFromParams } from './form'

const row = (id: string, createdAt: number, over: Partial<RunRow> = {}): RunRow => ({
  id, workflow: 'bench', params: {}, dryRun: false, status: 'success', createdAt, endedAt: createdAt + 5, durationMs: 5, errorCode: null, owner: 'admin', ...over,
})

describe('workflowLabel and openableWorkflow', () => {
  it('names a known workflow and falls back to the id for one that was removed', () => {
    expect(workflowLabel('package-title')).toBe('Package a title')
    expect(workflowLabel('retired-thing')).toBe('retired-thing')
  })

  it('opens runs of runnable workflows only', () => {
    expect(openableWorkflow('bench')).toBe('bench')
    expect(openableWorkflow('chrome-lab')).toBeNull()
    expect(openableWorkflow('retired-thing')).toBeNull()
    expect(openableWorkflow('__proto__')).toBeNull()
  })
})

describe('paramsSummary', () => {
  it('lists the parameters that were given, in the registry\'s order, without confirm', () => {
    expect(paramsSummary({ workflow: 'upload-s3', params: { confirm: 'abc', bucket: 'my-bucket', slug: 'bbb' } })).toBe('slug=bbb bucket=my-bucket')
    expect(paramsSummary({ workflow: 'bench', params: { targets: ['local=http://a', 's3=http://b'], slug: 'bbb', rounds: 5, segments: 6 } })).toContain('targets=local=http://a, s3=http://b')
  })

  it('skips what is empty, cuts a long line, and copes with a workflow it does not know', () => {
    expect(paramsSummary({ workflow: 'fetch-sources', params: { ids: [] } })).toBe('')
    expect(paramsSummary({ workflow: 'bench', params: { targets: ['x'.repeat(100)] } }, 20)).toHaveLength(20)
    expect(paramsSummary({ workflow: 'retired-thing', params: { a: 1, b: 'two' } })).toBe('a=1 b=two')
  })
})

describe('formatWhen', () => {
  const now = Date.parse('2026-11-26T12:00:00Z')
  it('reads as relative time, then a date', () => {
    expect(formatWhen(now - 10_000, now)).toBe('just now')
    expect(formatWhen(now - 5 * 60_000, now)).toBe('5 min ago')
    expect(formatWhen(now - 3 * 3_600_000, now)).toBe('3 h ago')
    expect(formatWhen(now - 2 * 86_400_000, now)).toBe('2 d ago')
    expect(formatWhen(now - 30 * 86_400_000, now)).toBe('2026-10-27')
    expect(formatWhen(now + 5_000, now)).toBe('just now') // a clock a little behind the server's
  })
})

describe('durationLabel', () => {
  it('shows a dash for a run that has not ended', () => {
    expect(durationLabel({ durationMs: null })).toBe('–')
    expect(durationLabel({ durationMs: 1500 })).toBe('1.5 s')
  })
})

describe('paging', () => {
  it('appends an older page without repeating a row', () => {
    const shown = [row('a', 30), row('b', 20)]
    expect(appendPage(shown, [row('b', 20), row('c', 10)]).map((r) => r.id)).toEqual(['a', 'b', 'c'])
    expect(appendPage(shown, []).map((r) => r.id)).toEqual(['a', 'b'])
  })

  it('refreshes the newest page and keeps the older rows already loaded below it', () => {
    const shown = [row('b', 20, { status: 'running' }), row('c', 10), row('d', 5)]
    const newest = [row('x', 40), row('b', 20, { status: 'success' })]
    const out = refreshPage(shown, newest)
    expect(out.map((r) => r.id)).toEqual(['x', 'b', 'c', 'd'])
    expect(out[1].status).toBe('success')
  })

  it('does not keep a loaded row that the refreshed page should have shown and did not', () => {
    // a row newer than the oldest of the fresh page, but missing from it, was removed (or is another filter's)
    expect(refreshPage([row('gone', 35), row('c', 10)], [row('x', 40), row('b', 20)]).map((r) => r.id)).toEqual(['x', 'b', 'c'])
  })
})

describe('textFromParams', () => {
  it('fills the form with a past run\'s own values, and never a confirm', () => {
    const t = textFromParams(WORKFLOWS['upload-s3'], { slug: 'bbb', bucket: 'my-bucket', confirm: 'abc' })
    expect(t).toEqual({ slug: 'bbb', bucket: 'my-bucket' })
    expect(textFromParams(WORKFLOWS.bench, { targets: ['a=http://x', 'b=http://y'], slug: 'bbb', rounds: 7, segments: 6 }).targets).toBe('a=http://x\nb=http://y')
  })

  it('has a field for every parameter, blank when the run did not record one', () => {
    expect(Object.keys(textFromParams(WORKFLOWS.bench, {})).sort()).toEqual(Object.keys(initialText(WORKFLOWS.bench)).sort())
    expect(textFromParams(WORKFLOWS['package-title'], {})).toEqual({ id: '', quick: '' })
  })
})

describe('applyNewest', () => {
  const state = (rows: RunRow[], next: string | null, filter = '') => ({ filter, rows, next })

  it('starts over when the filter changed', () => {
    const out = applyNewest(state([row('old', 5)], 'c1', ''), { runs: [row('x', 40)], next: 'c2' }, 'bench')
    expect(out).toEqual({ filter: 'bench', rows: [row('x', 40)], next: 'c2' })
  })

  it('refreshes the top and keeps the cursor beyond the older rows already loaded', () => {
    const prev = state([row('a', 30), row('b', 20), row('c', 10)], 'beyond-c')
    const out = applyNewest(prev, { runs: [row('z', 40), row('a', 30)], next: 'beyond-a' }, '')
    expect(out.rows.map((r) => r.id)).toEqual(['z', 'a', 'b', 'c'])
    expect(out.next).toBe('beyond-c')
  })

  it('takes the new cursor when nothing older was loaded', () => {
    const out = applyNewest(state([row('a', 30)], 'old-cursor'), { runs: [row('z', 40), row('a', 30)], next: 'new-cursor' }, '')
    expect(out.next).toBe('new-cursor')
  })
})
