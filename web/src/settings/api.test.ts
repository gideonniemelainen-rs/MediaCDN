import { afterEach, describe, expect, it, vi } from 'vitest'
import { getAuth, resetAuth, signIn } from '../auth/store'
import { putGroup, resetField, SettingsError } from './api'
import { getOverrides, getRevisions, resetSettings } from './store'

afterEach(() => {
  resetSettings()
  resetAuth()
  vi.unstubAllGlobals()
})

const reply = (status: number, body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status }))
const failure = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    return e as SettingsError
  }
  throw new Error('expected a failure')
}

describe('putGroup', () => {
  it('sends the group as JSON with the revision it is based on, and records the answer', async () => {
    const fetchFn = reply(200, { group: 'origin', value: { liveWindow: 9 }, revision: 12 })
    const stored = await putGroup('origin', { liveWindow: 9 }, 7, fetchFn)
    expect(stored).toEqual({ value: { liveWindow: 9 }, revision: 12 })
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/pipeline/settings/origin')
    expect(init.method).toBe('PUT')
    expect(init.headers).toMatchObject({ 'If-Match': '"7"', 'Content-Type': 'application/json' })
    expect(JSON.parse(init.body as string)).toEqual({ liveWindow: 9 })
    expect(getOverrides().origin).toEqual({ liveWindow: 9 })
    expect(getRevisions().origin).toBe(12)
  })

  it('names a group that was never set as revision 0', async () => {
    const fetchFn = reply(200, { group: 'player', value: {}, revision: 1 })
    await putGroup('player', {}, 0, fetchFn)
    expect((fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].headers).toMatchObject({ 'If-Match': '"0"' })
  })

  it('reports a conflict as a conflict, and records nothing', async () => {
    const e = await failure(putGroup('origin', { liveWindow: 9 }, 1, reply(409, { error: 'origin is at revision 5, not 1' })))
    expect(e).toBeInstanceOf(SettingsError)
    expect(e.kind).toBe('conflict')
    expect(e.message).toBe('origin is at revision 5, not 1')
    expect(getOverrides()).toEqual({})
  })

  it('keeps the server\'s per-field messages for a 400', async () => {
    const e = await failure(putGroup('origin', { liveWindow: 99 }, 0, reply(400, { error: 'invalid origin settings', errors: { liveWindow: 'must be a whole number from 2 to 30' } })))
    expect(e.kind).toBe('invalid')
    expect(e.errors).toEqual({ liveWindow: 'must be a whole number from 2 to 30' })
  })

  it('says who may not, and ends the session on a 401', async () => {
    expect((await failure(putGroup('origin', {}, 0, reply(403, { error: 'admin only' })))).kind).toBe('forbidden')
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ user: { id: 'u', username: 'admin', role: 'admin', mustChangePassword: false } }))))
    await signIn('admin', 'admin')
    expect(getAuth().status).toBe('signedIn')
    const e = await failure(putGroup('origin', {}, 0, reply(401, { error: 'sign in required' })))
    expect(e.kind).toBe('unauthorized')
    expect(getAuth().status).toBe('signedOut')
  })

  it('tells an unreachable server from a refusal, and refuses an answer it cannot use', async () => {
    expect((await failure(putGroup('origin', {}, 0, vi.fn(async () => { throw new TypeError('fetch failed') })))).kind).toBe('unreachable')
    expect((await failure(putGroup('origin', {}, 0, reply(500, { error: 'boom' })))).kind).toBe('failed')
    expect((await failure(putGroup('origin', {}, 0, reply(200, { nope: true })))).kind).toBe('failed')
    expect(getOverrides()).toEqual({})
  })
})

describe('resetField', () => {
  it('deletes one override by its encoded key, and records what remains', async () => {
    const fetchFn = reply(200, { group: 'deliveries', value: { 'local.enabled': false }, revision: 8 })
    const stored = await resetField('deliveries', 's3-near.base', 4, fetchFn)
    expect(stored.revision).toBe(8)
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/pipeline/settings/deliveries/s3-near.base')
    expect(init.method).toBe('DELETE')
    expect(init.body).toBeUndefined()
    expect(init.headers).toMatchObject({ 'If-Match': '"4"' })
    expect(getOverrides().deliveries).toEqual({ 'local.enabled': false })
  })

  it('cannot be pointed at another path through the field name', async () => {
    const fetchFn = reply(200, { group: 'deliveries', value: {}, revision: 1 })
    await resetField('deliveries', '../origin/liveWindow', 0, fetchFn)
    expect((fetchFn.mock.calls[0] as unknown as [string])[0]).toBe('/api/pipeline/settings/deliveries/..%2Forigin%2FliveWindow')
  })
})
