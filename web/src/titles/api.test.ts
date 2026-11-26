import { afterEach, describe, expect, it, vi } from 'vitest'
import { getAuth, resetAuth, signIn } from '../auth/store'
import { fetchTitle, fetchTitles, TitleError } from './api'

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
