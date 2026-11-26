import { describe, expect, it } from 'vitest'
import { removalWarning, describeEvent, livesLabel, localLabel, optionsLabel, playerHref, s3Label, titleHref, titleIdFrom } from './format'
import type { TitleSummary } from './types'

const base: TitleSummary = {
  id: 'bbb', source: 'sample', local: { present: true, files: 12, bytes: 4_200_000 }, s3: { known: false, present: false },
  createdAt: null, uploads: 0, runs: 0, benchmarks: 0, lastBenchmark: null,
}
const NOW = 1_800_000_000_000

describe('Title links', () => {
  it('a Title page is the Titles page with its id in the query', () => {
    expect(titleHref('bbb')).toBe('/titles/?id=bbb')
  })
  it('reads the id back, and only a safe one', () => {
    expect(titleIdFrom('?id=ugc-clip-1')).toBe('ugc-clip-1')
    expect(titleIdFrom('')).toBeNull()
    expect(titleIdFrom('?id=../etc')).toBeNull()
    expect(titleIdFrom('?id=Upper')).toBeNull()
  })
  it('the Player opens a Title only when it has local files', () => {
    expect(playerHref(base)).toBe('/?delivery=local&stream=bbb-hls')
    expect(playerHref({ ...base, local: { present: false } })).toBeNull()
  })
})

describe('where a Title lives', () => {
  it('says the local size, or that it is not there', () => {
    expect(localLabel(base)).toBe('4.2 MB · 12 files')
    expect(localLabel({ local: { present: false } })).toBe('not on the local origin')
  })
  it('says S3 is not recorded rather than that it is absent', () => {
    expect(s3Label(base, NOW)).toBe('not recorded')
    expect(s3Label({ s3: { known: true, present: true, at: NOW - 3 * 3_600_000 } }, NOW)).toBe('published 3 h ago')
  })
  it('summarises both in a line for the list', () => {
    expect(livesLabel(base, NOW)).toBe('local')
    expect(livesLabel({ ...base, s3: { known: true, present: true, at: NOW - 120_000 } }, NOW)).toBe('local · S3 2 min ago')
    expect(livesLabel({ ...base, local: { present: false } }, NOW)).toBe('nowhere recorded')
  })
})

describe('events', () => {
  it('names the choices an upload made, and only those', () => {
    expect(optionsLabel(null)).toBeNull()
    expect(optionsLabel({ packager: 'default', publishToS3: false })).toBeNull()
    expect(optionsLabel({ packager: 'shaka', publishToS3: true })).toBe('Shaka Packager, to S3')
    expect(optionsLabel({ publishToS3: true })).toBe('to S3')
  })
  it('describes an upload with its outcome and duration', () => {
    const e = { type: 'upload', id: 'a', at: 1, status: 'success', owner: 'pat', name: 'clip.mov', durationMs: 4200, options: { packager: 'ffmpeg' }, s3: false } as const
    expect(describeEvent(e)).toBe('Upload of clip.mov (ffmpeg): success in 4.2 s')
    expect(describeEvent({ ...e, options: null, durationMs: null })).toBe('Upload of clip.mov: success')
  })
  it('describes a workflow run by its label, marking a dry run', () => {
    const e = { type: 'run', id: 'r', at: 1, status: 'success', owner: 'admin', workflow: 'upload-s3', dryRun: true, durationMs: 1 } as const
    expect(describeEvent(e)).toBe('Upload a title to S3 (dry run): success')
    expect(describeEvent({ ...e, workflow: 'gone-workflow', dryRun: false })).toBe('gone-workflow: success')
  })
  it('describes a browser benchmark by the Deliveries it compared', () => {
    expect(describeEvent({ type: 'benchmark', id: 'b', at: 1, owner: 'pat', deliveries: ['local', 's3-near', 'mystery'] })).toBe('Browser benchmark across Origin (local), S3 near, mystery')
  })
})

describe('removalWarning', () => {
  const retention = { local: 9_000_000, total: 5_000_000 }
  it('says what freeing the kept files costs: packaging again', () => {
    const w = removalWarning('kept', retention)
    expect(w).toContain('frees 5.0 MB')
    expect(w).toContain('keeps playing')
    expect(w).toContain('cannot be packaged again')
  })
  it('says removing the local Title stops it playing, leaves S3 alone and keeps the history', () => {
    const w = removalWarning('local', retention)
    expect(w).toContain('9.0 MB')
    expect(w).toContain('stops playing')
    expect(w).toContain('Nothing in S3 changes')
    expect(w).toContain('history here remains')
  })
})
