import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resetAuth, signIn } from '../auth/store'
import { answerGate } from './api'
import { GatePanel } from './GatePanel'
import { StageDetails } from './StageDetails'
import { activeStageId, describeStage, statusWord } from './format'
import type { Stage } from './types'

const stage = (over: Partial<Stage> = {}): Stage => ({
  id: 's3-review', label: 'Review S3 upload', needs: ['publish'], gate: true, status: 'awaiting', startedAt: 0, endedAt: null, progress: null,
  summary: 'would upload 5 files (12M) to s3://my-bucket/media/ugc-clip/.',
  result: { bucket: 'my-bucket', destination: 's3://my-bucket/media/ugc-clip/', files: 5, size: '12M', exists: true }, log: [], ...over,
})
const noop = () => {}

describe('GatePanel', () => {
  it('says what was found, that nothing is written yet, and offers both answers', () => {
    const html = renderToStaticMarkup(<GatePanel stage={stage()} busy={false} error={null} onConfirm={noop} onDecline={noop} />)
    expect(html).toContain('Review S3 upload: waiting for you')
    expect(html).toContain('would upload 5 files (12M)')
    expect(html).toContain('Nothing has been written to the bucket yet')
    expect(html).toContain('Confirm and upload to S3')
    expect(html).toContain('keep it local')
    expect(html).not.toMatch(/<button[^>]*disabled/)
  })

  it('turns both buttons off while an answer is on its way, and shows why an answer was refused', () => {
    const busy = renderToStaticMarkup(<GatePanel stage={stage()} busy error={null} onConfirm={noop} onDecline={noop} />)
    expect(busy.match(/<button[^>]*disabled/g)).toHaveLength(2)
    const failed = renderToStaticMarkup(<GatePanel stage={stage()} busy={false} error="the job is not waiting for an answer" onConfirm={noop} onDecline={noop} />)
    expect(failed).toContain('role="alert"')
    expect(failed).toContain('the job is not waiting for an answer')
  })

  it('does not let a summary become markup', () => {
    const html = renderToStaticMarkup(<GatePanel stage={stage({ summary: '<img src=x onerror=1>' })} busy={false} error={null} onConfirm={noop} onDecline={noop} />)
    expect(html).not.toContain('<img')
  })
})

describe('the new statuses', () => {
  it('have words, and the waiting stage is the one to look at', () => {
    expect(statusWord('awaiting')).toBe('waiting for you')
    expect(statusWord('declined')).toBe('declined')
    expect(describeStage(stage(), 100)).toBe('Review S3 upload: waiting for you')
    const stages = [{ id: 'publish', status: 'success' as const }, { id: 'gate', status: 'awaiting' as const }, { id: 'up', status: 'queued' as const }]
    expect(activeStageId(stages)).toBe('gate')
    expect(activeStageId([{ id: 'a', status: 'running' }, { id: 'b', status: 'awaiting' }])).toBe('a')
  })
})

describe('the S3 stages\' results', () => {
  const details = (s: Stage) => renderToStaticMarkup(<StageDetails stage={s} now={100} />)

  it('the review shows the destination, count, size and whether it replaces what is there', () => {
    const html = details(stage())
    expect(html).toContain('s3://my-bucket/media/ugc-clip/')
    expect(html).toContain('12M')
    expect(html).toContain('files that differ are replaced')
    expect(details(stage({ result: { ...stage().result!, exists: false } }))).toContain('>no<')
    expect(details(stage({ result: { ...stage().result!, exists: null } }))).toContain('unknown')
  })

  it('shows who answered once someone has', () => {
    expect(details(stage({ status: 'success', result: { ...stage().result!, decision: 'confirmed', by: 'admin' } }))).toContain('confirmed by admin')
    expect(details(stage({ status: 'declined', result: { ...stage().result!, decision: 'declined' } }))).toContain('declined')
  })

  it('shows the upload and index results', () => {
    expect(details(stage({ id: 's3-upload', status: 'success', result: { files: 5, destination: 's3://b/media/x/' } }))).toContain('s3://b/media/x/')
    expect(details(stage({ id: 's3-index', status: 'success', result: { titles: 7 } }))).toContain('>7<')
  })

  it('says nothing for a failed S3 stage that only has a code', () => {
    expect(details(stage({ id: 's3-upload', status: 'failed', summary: 'AccessDenied', result: { code: 'E_WORKFLOW_FAILED' } }))).toContain('AccessDenied')
  })
})

describe('answerGate', () => {
  afterEach(() => {
    resetAuth()
    vi.unstubAllGlobals()
  })
  const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }))

  it('posts the answer to the job and returns its snapshot', async () => {
    const fetchFn = reply(200, { id: 'a1b2c3d4', status: 'running', stages: [] })
    vi.stubGlobal('fetch', fetchFn)
    expect((await answerGate('a1b2c3d4', 'confirm')).id).toBe('a1b2c3d4')
    expect(fetchFn).toHaveBeenCalledWith('/api/pipeline/jobs/a1b2c3d4/confirm', { method: 'POST', cache: 'no-store' })
    await answerGate('a1b2c3d4', 'decline')
    expect((fetchFn.mock.calls[1] as unknown as [string])[0]).toBe('/api/pipeline/jobs/a1b2c3d4/decline')
  })

  it('throws the server\'s reason, and says so when the server cannot be reached', async () => {
    vi.stubGlobal('fetch', reply(409, { error: 'the job is not waiting for an answer' }))
    await expect(answerGate('a1b2c3d4', 'confirm')).rejects.toThrow('the job is not waiting for an answer')
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('down') }))
    await expect(answerGate('a1b2c3d4', 'confirm')).rejects.toThrow('could not reach the pipeline server')
  })

  it('ends the session on a 401', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ user: { id: 'u', username: 'admin', role: 'admin', mustChangePassword: false } }))))
    await signIn('admin', 'admin')
    vi.stubGlobal('fetch', reply(401, { error: 'sign in required' }))
    await expect(answerGate('a1b2c3d4', 'confirm')).rejects.toThrow('sign in required')
    const { getAuth } = await import('../auth/store')
    expect(getAuth().status).toBe('signedOut')
  })
})
