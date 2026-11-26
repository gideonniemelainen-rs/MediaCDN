import { describe, expect, it, vi } from 'vitest'
import { CONFIRM_WINDOW_MS, confirmMessage, confirmState, copyText, endedAt, formatCountdown, sameParams } from './confirm'

const P = { slug: 'bbb', bucket: 'my-bucket' }
const dry = (over: { status?: 'success' | 'failed' | 'running' | 'queued'; params?: Record<string, unknown>; ended?: number } = {}) => ({
  status: over.status ?? 'success',
  createdAt: 1_000,
  meta: { workflow: 'upload-s3', name: 'x', params: over.params ?? P, dryRun: true },
  stages: [{ id: 'dry-run', label: 'Dry run', needs: [], status: 'success' as const, startedAt: 1_100, endedAt: over.ended ?? 2_000, progress: null, summary: null, result: null, log: [] }],
})

describe('confirmState', () => {
  it('is ready with the time left, counted from when the dry run ended', () => {
    expect(confirmState(dry(), P, 2_000 + 60_000)).toEqual({ kind: 'ready', msLeft: CONFIRM_WINDOW_MS - 60_000 })
  })

  it('expires at the window, not a moment before', () => {
    expect(confirmState(dry(), P, 2_000 + CONFIRM_WINDOW_MS - 1)).toEqual({ kind: 'ready', msLeft: 1 })
    expect(confirmState(dry(), P, 2_000 + CONFIRM_WINDOW_MS)).toEqual({ kind: 'expired' })
  })

  it('says a dry run that has not finished is running, and one that failed is failed', () => {
    expect(confirmState(dry({ status: 'running' }), P, 3_000)).toEqual({ kind: 'running' })
    expect(confirmState(dry({ status: 'queued' }), P, 3_000)).toEqual({ kind: 'running' })
    expect(confirmState(dry({ status: 'failed' }), P, 3_000)).toEqual({ kind: 'failed' })
  })

  it('says edited when the form differs from the dry run in any parameter, or is invalid', () => {
    expect(confirmState(dry(), { ...P, slug: 'sintel' }, 3_000)).toEqual({ kind: 'edited' })
    expect(confirmState(dry(), { ...P, bucket: 'other' }, 3_000)).toEqual({ kind: 'edited' })
    expect(confirmState(dry(), { ...P, extra: 'x' }, 3_000)).toEqual({ kind: 'edited' })
    expect(confirmState(dry(), null, 3_000)).toEqual({ kind: 'edited' })
  })

  it('ignores the order of parameters and a confirm in either', () => {
    expect(sameParams({ a: 'x', b: 1 }, { b: 1, a: 'x' })).toBe(true)
    expect(sameParams({ a: 'x', confirm: 'abc' }, { a: 'x' })).toBe(true)
    expect(sameParams({ a: 'x' }, { a: 'y' })).toBe(false)
    expect(confirmState(dry(), { bucket: 'my-bucket', slug: 'bbb' }, 3_000).kind).toBe('ready')
  })

  it('says spent once it was used, whatever else is true', () => {
    expect(confirmState(dry(), P, 3_000, true)).toEqual({ kind: 'spent' })
    expect(confirmState(dry({ status: 'failed' }), null, 3_000, true)).toEqual({ kind: 'spent' })
  })

  it('puts a failed or running dry run before an edit, so the person hears the first reason', () => {
    expect(confirmState(dry({ status: 'failed' }), { ...P, slug: 'x' }, 3_000)).toEqual({ kind: 'failed' })
    expect(confirmState(dry({ status: 'running' }), { ...P, slug: 'x' }, 3_000)).toEqual({ kind: 'running' })
  })
})

describe('endedAt', () => {
  it('is the latest stage end, or the creation time when nothing ended', () => {
    expect(endedAt(dry({ ended: 5_000 }))).toBe(5_000)
    const none = dry()
    none.stages[0].endedAt = null as unknown as number
    expect(endedAt(none)).toBe(1_000)
  })
})

describe('formatCountdown', () => {
  it('reads minutes and seconds, rounding up so it shows 0:01 until it is over', () => {
    expect(formatCountdown(15 * 60_000)).toBe('15:00')
    expect(formatCountdown(61_000)).toBe('1:01')
    expect(formatCountdown(1)).toBe('0:01')
    expect(formatCountdown(0)).toBe('0:00')
    expect(formatCountdown(-5)).toBe('0:00')
  })
})

describe('confirmMessage', () => {
  it('has something to say for every state, with the countdown in the ready one', () => {
    expect(confirmMessage({ kind: 'ready', msLeft: 125_000 })).toContain('2:05')
    for (const kind of ['running', 'failed', 'edited', 'expired', 'spent'] as const) expect(confirmMessage({ kind }).length).toBeGreaterThan(10)
  })
})

describe('copyText', () => {
  it('writes to the clipboard and says it worked', async () => {
    const writeText = vi.fn(async () => {})
    expect(await copyText('sudo bash tools/shape.sh on 80 1', { writeText })).toBe(true)
    expect(writeText).toHaveBeenCalledWith('sudo bash tools/shape.sh on 80 1')
  })

  it('says it did not when there is no clipboard or the browser refuses', async () => {
    expect(await copyText('x', undefined)).toBe(false)
    expect(await copyText('x', { writeText: vi.fn(async () => { throw new DOMException('denied', 'NotAllowedError') }) })).toBe(false)
  })
})
