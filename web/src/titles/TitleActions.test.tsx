import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Run } from '../upload/types'
import { BenchmarkCard, PublishCard, RunStatus } from './TitleActions'

const noop = () => {}
const run = (over: Partial<Run> = {}, dryRun = true): Run => ({
  id: '1a2b3c4d', status: 'success', createdAt: 1, meta: { workflow: 'upload-s3', name: 'upload-s3', params: { slug: 'bbb', bucket: 'b' }, dryRun },
  stages: [{ id: 'plan', label: 'Plan', status: 'success', startedAt: 1, endedAt: 2, summary: '12 files, 4.2 MB', result: null, needs: [] }],
  ...over,
} as unknown as Run)

describe('PublishCard', () => {
  const base = { run: null, live: true, now: 0, busy: false, message: null, confirm: null, onDryRun: noop, onConfirm: noop }
  it('starts with a dry run, and offers no Confirm', () => {
    const html = renderToStaticMarkup(<PublishCard problem={null} {...base} />)
    expect(html).toContain('>Dry run<')
    expect(html).not.toContain('Confirm and upload')
  })
  it('offers Confirm only for a dry run that is ready, and says how long it holds', () => {
    const html = renderToStaticMarkup(<PublishCard problem={null} {...base} run={run()} confirm={{ kind: 'ready', msLeft: 90_000 }} />)
    expect(html).toContain('Confirm and upload')
    expect(html).toContain('1:30')
    expect(html).toContain('Dry run again')
    expect(html).toContain('12 files, 4.2 MB')
    expect(renderToStaticMarkup(<PublishCard problem={null} {...base} run={run()} confirm={{ kind: 'expired' }} />)).not.toContain('Confirm and upload')
  })
  it('says why it is not possible instead of showing the buttons', () => {
    const html = renderToStaticMarkup(<PublishCard problem="There are no local files to publish." {...base} />)
    expect(html).toContain('There are no local files to publish.')
    expect(html).not.toContain('Dry run')
  })
  it('shows a refusal from the server beside the button', () => {
    expect(renderToStaticMarkup(<PublishCard problem={null} {...base} message={{ tone: 'bad', text: 'bucket: is required' }} />)).toContain('bucket: is required')
  })
})

describe('BenchmarkCard', () => {
  const base = { run: null, live: true, now: 0, busy: false, message: null, onRun: noop, onSeeAnalysis: noop }
  const targets = { targets: ['local=http://localhost:8788', 's3-near=https://x'], skipped: [{ delivery: 'cdn-s3' as const, reason: 'Media CDN → S3 is off in Settings' }] }
  it('lists what it will fetch through and what it left out, and why', () => {
    const html = renderToStaticMarkup(<BenchmarkCard problem={null} targets={targets} {...base} />)
    expect(html).toContain('local=http://localhost:8788')
    expect(html).toContain('Media CDN → S3 is off in Settings')
    expect(html).toContain('Run the benchmark')
    expect(html).not.toContain('See it in Delivery analysis')
  })
  it('leads to the analysis once a run has succeeded', () => {
    expect(renderToStaticMarkup(<BenchmarkCard problem={null} targets={targets} {...base} run={run({}, false)} />)).toContain('See it in Delivery analysis')
  })
  it('cannot run before the Deliveries have been looked at', () => {
    expect(renderToStaticMarkup(<BenchmarkCard problem={null} targets={null} {...base} />)).toContain('disabled')
  })
  it('says why there is nothing to run', () => {
    expect(renderToStaticMarkup(<BenchmarkCard problem="No Delivery serves this Title yet." targets={{ targets: [], skipped: [] }} {...base} />)).toContain('No Delivery serves this Title yet.')
  })
})

describe('RunStatus', () => {
  it('shows the run, its stages and whether it is a dry run, and when the stream is down', () => {
    const html = renderToStaticMarkup(<RunStatus run={run()} live={false} now={0} />)
    expect(html).toContain('1a2b3c4d')
    expect(html).toContain('dry run')
    expect(html).toContain('Plan')
    expect(html).toContain('reconnecting')
  })
})
