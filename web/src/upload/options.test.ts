import { DEFAULT_UPLOAD_OPTIONS } from '@shared/upload-options.ts'
import { describe, expect, it } from 'vitest'
import { describePlan, draftGraph, packagerChoices, repair, s3Choice, startProblems, type Capabilities } from './options'

const caps = (over: Partial<Capabilities> = {}): Capabilities => ({
  packagers: { ffmpeg: { available: true }, shaka: { available: true } },
  canPublishToS3: true,
  s3: { available: true, bucket: 'my-bucket', profile: 'mediacdn-uploader' },
  ...over,
})
const noShaka = caps({ packagers: { ffmpeg: { available: true }, shaka: { available: false, reason: 'Docker was not found' } } })
const noS3 = caps({ s3: { available: false, reason: 'no bucket is configured on the server (set S3_BUCKET)', bucket: null } })

describe('packagerChoices', () => {
  it('offers the setting, ffmpeg and Shaka, with Shaka named for what it gives', () => {
    const c = packagerChoices(caps())
    expect(c.map((x) => x.value)).toEqual(['default', 'ffmpeg', 'shaka'])
    expect(c[2].label).toBe('Shaka Packager, content-aware encoding')
    expect(c.every((x) => !x.disabled)).toBe(true)
  })

  it('switches an unavailable one off with the reason, and leaves the others', () => {
    const c = packagerChoices(noShaka)
    expect(c.find((x) => x.value === 'shaka')).toMatchObject({ disabled: true, reason: 'Docker was not found' })
    expect(c.find((x) => x.value === 'ffmpeg')?.disabled).toBe(false)
    expect(c.find((x) => x.value === 'default')?.disabled).toBe(false)
  })

  it('offers everything when the server could not say, so an older server still works', () => {
    expect(packagerChoices(null).every((x) => !x.disabled)).toBe(true)
  })
})

describe('s3Choice', () => {
  it('is hidden from anyone who may not publish, and when the server could not say', () => {
    expect(s3Choice(caps({ canPublishToS3: false }))).toMatchObject({ shown: false })
    expect(s3Choice(null)).toMatchObject({ shown: false })
  })

  it('is offered with its bucket, or shown off with the reason', () => {
    expect(s3Choice(caps())).toEqual({ shown: true, disabled: false, bucket: 'my-bucket' })
    expect(s3Choice(noS3)).toEqual({ shown: true, disabled: true, reason: 'no bucket is configured on the server (set S3_BUCKET)' })
  })
})

describe('startProblems', () => {
  it('is empty for the defaults and for a choice that works', () => {
    expect(startProblems(DEFAULT_UPLOAD_OPTIONS, caps())).toEqual([])
    expect(startProblems({ packager: 'shaka', publishToS3: true }, caps())).toEqual([])
  })

  it('says what stops a start', () => {
    expect(startProblems({ packager: 'shaka', publishToS3: false }, noShaka)).toEqual(['Shaka Packager, content-aware encoding is not available: Docker was not found'])
    expect(startProblems({ packager: 'default', publishToS3: true }, noS3)[0]).toMatch(/Publishing to S3 is not available: no bucket/)
    expect(startProblems({ packager: 'default', publishToS3: true }, caps({ canPublishToS3: false }))).toEqual(['Publishing to S3 is not available to you'])
  })
})

describe('repair', () => {
  it('puts back what cannot be started and keeps what can', () => {
    expect(repair({ packager: 'shaka', publishToS3: true }, { ...noShaka, s3: noS3.s3 })).toEqual({ packager: 'default', publishToS3: false })
    expect(repair({ packager: 'shaka', publishToS3: true }, caps())).toEqual({ packager: 'shaka', publishToS3: true })
    expect(repair({ packager: 'ffmpeg', publishToS3: true }, null)).toEqual({ packager: 'ffmpeg', publishToS3: false })
  })
})

describe('describePlan', () => {
  it('says what will happen, in order', () => {
    expect(describePlan({ packager: 'shaka', publishToS3: false }, caps())).toBe('Packaged with Shaka Packager (content-aware ladder) and published to the local origin.')
    expect(describePlan({ packager: 'ffmpeg', publishToS3: true }, caps())).toBe('Packaged with ffmpeg (fixed ladder), published to the local origin, then paused for your Confirm before it is uploaded to S3 (my-bucket).')
    expect(describePlan(DEFAULT_UPLOAD_OPTIONS, null)).toBe('Packaged as the Packaging setting says and published to the local origin.')
  })
})

describe('draftGraph', () => {
  it('is the graph the server builds for the same options', () => {
    expect(draftGraph(DEFAULT_UPLOAD_OPTIONS).map((s) => s.id)).toHaveLength(8)
    expect(draftGraph({ packager: 'default', publishToS3: true }).map((s) => s.id).slice(8)).toEqual(['s3-review', 's3-upload', 's3-index'])
  })
})
