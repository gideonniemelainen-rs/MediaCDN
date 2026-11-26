import { afterEach, describe, expect, it, vi } from 'vitest'
import { getAuth, resetAuth, signIn } from '../auth/store'
import { fetchTitle, fetchTitles, removeKept, removeLocal, repackageTitle, TitleError } from './api'

const reply = (status: number, body: unknown = {}) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
afterEach(() => {
  resetAuth()
  vi.unstubAllGlobals()
})

describe('Titles client', () => {
  it('lists Titles from /titles', async () => {
    const f = reply(200, { titles: [{ id: 'bbb' }] })
    expect(await fetchTitles(f)).toEqual([{ id: 'bbb' }])
    expect(vi.mocked(f).mock.calls[0][0]).toBe('/api/pipeline/titles')
  })
  it('asks for one Title by its encoded id', async () => {
    const f = reply(200, { id: 'a-b', events: [] })
    await fetchTitle('a-b', f)
    expect(vi.mocked(f).mock.calls[0][0]).toBe('/api/pipeline/titles/a-b')
  })
  it('a 404 is "not here or not yours", with no hint which', async () => {
    await expect(fetchTitle('x', reply(404))).rejects.toMatchObject({ kind: 'notFound', message: 'that Title is not here, or is not yours to see' })
  })
  it('a 401 ends the session in the app', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ user: { id: 'u', username: 'pat', role: 'user', mustChangePassword: false } }))))
    await signIn('pat', 'x')
    await expect(fetchTitles(reply(401))).rejects.toMatchObject({ kind: 'unauthorized' })
    expect(getAuth().status).toBe('signedOut')
  })
  it('an unreachable server and a server error are different failures', async () => {
    await expect(fetchTitles((async () => { throw new TypeError('x') }) as unknown as typeof fetch)).rejects.toMatchObject({ kind: 'unreachable' })
    await expect(fetchTitles(reply(500, { error: 'boom' }))).rejects.toMatchObject({ kind: 'failed', message: 'boom' })
    await expect(fetchTitles(reply(500))).rejects.toBeInstanceOf(TitleError)
  })
})

describe('repackageTitle', () => {
  const options = { packager: 'shaka', publishToS3: false } as const
  it('posts the options and resolves to the new job\'s id', async () => {
    const f = reply(202, { id: 'abcd1234' })
    expect(await repackageTitle('bbb', options, f)).toBe('abcd1234')
    const [url, init] = vi.mocked(f).mock.calls[0] as [string, RequestInit]
    expect(url).toBe('/api/pipeline/titles/bbb/repackage')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ options })
  })
  it('says what the server refused, with the reason per option', async () => {
    await expect(repackageTitle('bbb', options, reply(400, { error: 'invalid upload options', errors: { publishToS3: 'only an admin can publish to S3' } }))).rejects.toMatchObject({ kind: 'failed', message: 'invalid upload options: only an admin can publish to S3' })
    await expect(repackageTitle('bbb', options, reply(409, { error: 'wait for that job to end' }))).rejects.toMatchObject({ message: 'wait for that job to end' })
  })
  it('a 404 says there is no kept upload, and an unreachable server is its own failure', async () => {
    await expect(repackageTitle('bbb', options, reply(404))).rejects.toMatchObject({ kind: 'notFound', message: expect.stringMatching(/no kept upload/) })
    await expect(repackageTitle('bbb', options, (async () => { throw new TypeError('x') }) as unknown as typeof fetch)).rejects.toMatchObject({ kind: 'unreachable' })
  })
})

describe('removing', () => {
  it('asks for the kept files, or the local Title, to be removed and says how much was freed', async () => {
    const f = reply(200, { freed: 1234 })
    expect(await removeKept('bbb', f)).toEqual({ freed: 1234 })
    expect(vi.mocked(f).mock.calls[0]).toEqual(['/api/pipeline/titles/bbb/kept', { method: 'DELETE', cache: 'no-store' }])
    const g = reply(200, { freed: 5 })
    await removeLocal('bbb', g)
    expect(vi.mocked(g).mock.calls[0][0]).toBe('/api/pipeline/titles/bbb')
  })
  it('says why it was refused: a running job, a sample, a missing Title', async () => {
    await expect(removeLocal('bbb', reply(409, { error: 'wait for that job to end' }))).rejects.toMatchObject({ kind: 'failed', message: 'wait for that job to end' })
    await expect(removeLocal('bbb', reply(403, { error: 'only an admin can remove a sample Title' }))).rejects.toMatchObject({ message: 'only an admin can remove a sample Title' })
    await expect(removeKept('bbb', reply(404))).rejects.toMatchObject({ kind: 'notFound' })
    await expect(removeKept('bbb', (async () => { throw new TypeError('x') }) as unknown as typeof fetch)).rejects.toMatchObject({ kind: 'unreachable' })
  })
})
