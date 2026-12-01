import { describe, expect, it } from 'vitest'
import { BROWSER_COMMAND, fetchPreflight, probeBrowser, withBrowser, withTitles, type Readiness } from './readiness'

const ok: Readiness = { ready: true, checks: [{ id: 'lab', label: 'Lab listeners (Caddy)', state: 'ok', detail: 'listening' }] }
const answer = (status: number, body: unknown) => ({ status, ok: status < 400, json: async () => body }) as Response

describe('withTitles', () => {
  it('adds an ok check when titles have loaded', () => {
    const r = withTitles(ok, { state: 'ready', count: 3 })
    expect(r.ready).toBe(true)
    expect(r.checks.at(-1)).toMatchObject({ id: 'titles', state: 'ok', detail: '3 on the local origin' })
  })
  it('no titles at all is a failure that says what to do', () => {
    const r = withTitles(ok, { state: 'ready', count: 0 })
    expect(r.ready).toBe(false)
    expect(r.checks.at(-1)?.detail).toMatch(/package a title/)
  })
  it('still loading is a warning that does not stop it being ready', () => {
    const r = withTitles(ok, { state: 'loading' })
    expect(r.ready).toBe(true)
    expect(r.checks.at(-1)?.state).toBe('warn')
  })
  it('a catalogue that failed to load is a failure with its message', () => {
    const r = withTitles(ok, { state: 'error', message: 'index.json 404' })
    expect(r).toMatchObject({ ready: false })
    expect(r.checks.at(-1)).toMatchObject({ state: 'fail', detail: 'index.json 404' })
  })
  it('a failure from the server stays a failure whatever the titles say', () => {
    const bad: Readiness = { ready: false, checks: [{ id: 'lab', label: 'x', state: 'fail', detail: 'down' }] }
    expect(withTitles(bad, { state: 'ready', count: 5 }).ready).toBe(false)
  })
})

describe('fetchPreflight', () => {
  it('returns the server\'s readiness', async () => {
    expect(await fetchPreflight((async () => answer(200, ok)) as unknown as typeof fetch)).toEqual({ kind: 'ready', readiness: ok })
  })
  it('non-admins and an unreachable server are their own states', async () => {
    expect(await fetchPreflight((async () => answer(403, {})) as unknown as typeof fetch)).toEqual({ kind: 'forbidden' })
    expect(await fetchPreflight((async () => { throw new TypeError('x') }) as unknown as typeof fetch)).toEqual({ kind: 'unreachable' })
    expect(await fetchPreflight((async () => answer(500, {})) as unknown as typeof fetch)).toEqual({ kind: 'unreachable' })
  })
})

describe('probeBrowser', () => {
  it('lists the lab URLs this browser could not reach, in the order given, asking each with no-cors', async () => {
    const seen: string[] = []
    const f = (async (url: string, o: RequestInit) => {
      seen.push(`${url} ${o.mode}`)
      if (url.startsWith('https://localhost:8442')) throw new TypeError('Failed to fetch')
      return {} as Response
    }) as unknown as typeof fetch
    expect(await probeBrowser(['https://localhost:8441', 'https://localhost:8442', 'https://localhost:8443'], f)).toEqual(['https://localhost:8442'])
    expect(seen).toContain('https://localhost:8441/index.json no-cors')
  })
  it('is empty when every one answered, and when there is nothing to ask', async () => {
    expect(await probeBrowser(['https://localhost:8441'], (async () => ({})) as unknown as typeof fetch)).toEqual([])
    expect(await probeBrowser([])).toEqual([])
  })
})

describe('withBrowser', () => {
  it('fails, naming the ports and the Chrome to use, when the browser could not connect', () => {
    const r = withBrowser(ok, ['https://localhost:8441', 'https://localhost:8443'])
    expect(r.ready).toBe(false)
    const c = r.checks.at(-1)!
    expect(c).toMatchObject({ id: 'browser', state: 'fail', fix: BROWSER_COMMAND })
    expect(c.detail).toContain('https://localhost:8441, https://localhost:8443')
    expect(c.detail).toContain('does not trust the lab certificate')
  })
  it('is ok when it reached them all, a warning while checking, and absent with no lab configured', () => {
    expect(withBrowser(ok, []).checks.at(-1)?.state).toBe('ok')
    expect(withBrowser(ok, [])).toMatchObject({ ready: true })
    expect(withBrowser(ok, null)).toMatchObject({ ready: true })
    expect(withBrowser(ok, null).checks.at(-1)?.state).toBe('warn')
    expect(withBrowser(ok, ['x'], false)).toBe(ok)
  })
})
