import { afterEach, describe, expect, it, vi } from 'vitest'
import { getAuth, resetAuth, signIn } from '../auth/store'
import { fetchCatalog, fetchRuns, startRun, WorkflowError } from './api'

afterEach(() => {
  resetAuth()
  vi.unstubAllGlobals()
})

const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }))
const failure = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    return e as WorkflowError
  }
  throw new Error('expected a failure')
}
const RUN = { id: '1a2b3c4d', status: 'queued', createdAt: 1, meta: { workflow: 'bench', name: 'x', params: {}, dryRun: false }, stages: [] }

describe('fetchCatalog', () => {
  it('says which workflows can run and the server\'s default bucket', async () => {
    const fetchFn = reply(200, { workflows: [{ id: 'bench', runnable: true }, { id: 'chrome-lab', runnable: false }], defaults: { bucket: 'env-bucket' } })
    expect(await fetchCatalog(fetchFn)).toEqual({ runnable: { bench: true, 'chrome-lab': false }, bucket: 'env-bucket' })
    expect(fetchFn).toHaveBeenCalledWith('/api/pipeline/workflows', expect.objectContaining({ cache: 'no-store' }))
  })

  it('has no bucket when the server has none, and refuses an answer it cannot use', async () => {
    expect((await fetchCatalog(reply(200, { workflows: [], defaults: { bucket: null } }))).bucket).toBeNull()
    expect((await failure(fetchCatalog(reply(200, { nope: true })))).kind).toBe('failed')
  })
})

describe('startRun', () => {
  it('posts the parameters as JSON and returns the run', async () => {
    const fetchFn = reply(201, RUN)
    const run = await startRun('bench', { targets: ['a=http://x'], rounds: 5 }, fetchFn)
    expect(run.id).toBe('1a2b3c4d')
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/pipeline/workflows/bench/runs')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ targets: ['a=http://x'], rounds: 5 })
    expect(init.headers).toEqual({ 'Content-Type': 'application/json' })
  })

  it('keeps the server\'s per-parameter messages for a 400 and its reason for a 409', async () => {
    const bad = await failure(startRun('bench', {}, reply(400, { error: 'invalid parameters', errors: { targets: 'is required' } })))
    expect(bad.kind).toBe('invalid')
    expect(bad.errors).toEqual({ targets: 'is required' })
    const refused = await failure(startRun('upload-s3', {}, reply(409, { error: 'cannot confirm abc: it was already used' })))
    expect(refused.kind).toBe('refused')
    expect(refused.message).toBe('cannot confirm abc: it was already used')
  })

  it('tells each refusal apart, and ends the session on a 401', async () => {
    expect((await failure(startRun('bench', {}, reply(404, { error: 'no runnable workflow "bench"' })))).kind).toBe('notFound')
    expect((await failure(startRun('bench', {}, reply(403, { error: 'admin only' })))).kind).toBe('forbidden')
    expect((await failure(startRun('bench', {}, reply(500, { error: 'boom' })))).kind).toBe('failed')
    expect((await failure(startRun('bench', {}, vi.fn(async () => { throw new TypeError('down') })))).kind).toBe('unreachable')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ user: { id: 'u', username: 'admin', role: 'admin', mustChangePassword: false } }))))
    await signIn('admin', 'admin')
    expect((await failure(startRun('bench', {}, reply(401, { error: 'sign in required' })))).kind).toBe('unauthorized')
    expect(getAuth().status).toBe('signedOut')
  })

  it('refuses a body that is not a run', async () => {
    expect((await failure(startRun('bench', {}, reply(201, { ok: true })))).kind).toBe('failed')
  })
})

describe('fetchRuns', () => {
  const row = { id: '1a2b3c4d', workflow: 'bench', params: {}, dryRun: false, status: 'success', createdAt: 1, endedAt: 2, durationMs: 1, errorCode: null, owner: 'admin' }

  it('asks for a page with the cursor and the filter, and returns the rows and the next cursor', async () => {
    const fetchFn = reply(200, { runs: [row], next: '123_1a2b3c4d' })
    const page = await fetchRuns({ before: '999_00000000', workflow: 'upload-s3', limit: 5 }, fetchFn)
    expect(page).toEqual({ runs: [row], next: '123_1a2b3c4d' })
    const url = (fetchFn.mock.calls[0] as unknown as [string])[0]
    expect(url).toBe('/api/pipeline/runs?limit=5&before=999_00000000&workflow=upload-s3')
  })

  it('has no cursor at the end, sends none when not asked, and refuses an answer it cannot use', async () => {
    const fetchFn = reply(200, { runs: [], next: null })
    expect((await fetchRuns({}, fetchFn)).next).toBeNull()
    expect((fetchFn.mock.calls[0] as unknown as [string])[0]).toBe('/api/pipeline/runs?limit=15')
    expect((await failure(fetchRuns({}, reply(200, { nope: 1 })))).kind).toBe('failed')
    expect((await failure(fetchRuns({}, reply(403, { error: 'admin only' })))).kind).toBe('forbidden')
  })

  it('encodes a hostile filter or cursor instead of letting it add parameters', async () => {
    const fetchFn = reply(200, { runs: [], next: null })
    await fetchRuns({ workflow: 'a&limit=1000', before: 'x#y' }, fetchFn)
    const url = (fetchFn.mock.calls[0] as unknown as [string])[0]
    expect(url).toContain('workflow=a%26limit%3D1000')
    expect(url).toContain('before=x%23y')
  })
})
