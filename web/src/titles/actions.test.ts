import { validateParams } from '@shared/workflows.ts'
import { describe, expect, it } from 'vitest'
import { benchProblem, benchTargets, publishProblem, type DeliveryOffer } from './actions'

const offer = (delivery: DeliveryOffer['delivery'], over: Partial<DeliveryOffer> = {}): DeliveryOffer => ({ delivery, enabled: true, base: `http://${delivery}.test`, offers: true, ...over })

describe('benchTargets', () => {
  it('names each Delivery that serves the Title, with the path prefix its titles live under', () => {
    const t = benchTargets([offer('local', { base: 'http://localhost:8788/' }), offer('s3-near'), offer('cdn-s3', { base: 'https://cdn.example' })])
    expect(t.targets).toEqual(['local=http://localhost:8788', 's3-near=http://s3-near.test', 'cdn-s3=https://cdn.example/s3'])
  })
  it('says why a Delivery was left out, in picker order', () => {
    const t = benchTargets([offer('local'), offer('s3-near', { enabled: false }), offer('s3-far', { base: undefined }), offer('cdn-s3', { offers: false })])
    expect(t.targets).toEqual(['local=http://local.test'])
    expect(t.skipped).toEqual([
      { delivery: 's3-near', reason: 'S3 near is off in Settings' },
      { delivery: 's3-far', reason: 'S3 far has no base URL in Settings' },
      { delivery: 'cdn-s3', reason: 'Media CDN → S3 does not list this Title' },
    ])
  })
  it('never offers a Delivery that has no Title path (direct, the public CDN)', () => {
    const t = benchTargets([offer('direct'), offer('cdn-public')])
    expect(t.targets).toEqual([])
    expect(t.skipped.map((s) => s.delivery)).not.toContain('direct')
    expect(t.skipped.map((s) => s.delivery)).not.toContain('cdn-public')
  })
  it('a Delivery the page knows nothing about is off, not an error', () => {
    expect(benchTargets([]).skipped.map((s) => s.delivery)).toEqual(['local', 's3-near', 's3-far', 'cdn-s3'])
  })
  it('what it makes is accepted by the benchmark workflow', () => {
    const { targets } = benchTargets([offer('local', { base: 'http://localhost:8788' }), offer('s3-near'), offer('cdn-s3', { base: 'https://cdn.example' })])
    const r = validateParams('bench', { slug: 'ugc-clip', targets })
    expect(r.ok, JSON.stringify(r)).toBe(true)
  })
})

describe('problems', () => {
  it('publishing and benchmarking both need local files', () => {
    expect(publishProblem(true)).toBeNull()
    expect(publishProblem(false)).toMatch(/no local files/)
    expect(benchProblem(false, { targets: ['a=http://a'], skipped: [] })).toMatch(/no local files/)
  })
  it('a benchmark needs a Delivery that serves the Title', () => {
    expect(benchProblem(true, { targets: [], skipped: [] })).toBe('No Delivery serves this Title yet.')
    expect(benchProblem(true, { targets: ['a=http://a'], skipped: [] })).toBeNull()
  })
})
