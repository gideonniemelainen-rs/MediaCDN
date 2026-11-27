import { describe, expect, it, vi } from 'vitest'
import { applyNetwork, fetchNetwork, turnNetworkOff } from './api'

vi.mock('../auth/store', () => ({ sessionEnded: vi.fn() }))

const answer = (status: number, body: unknown) => ({ status, ok: status < 400, json: async () => body }) as Response
const STATUS = { available: true, active: true, profile: '3g' }

describe('network api', () => {
  it('reads the status', async () => {
    const f = vi.fn(async () => answer(200, STATUS))
    expect(await fetchNetwork(f as unknown as typeof fetch)).toEqual({ kind: 'ready', status: STATUS })
    expect(f).toHaveBeenCalledWith('/api/pipeline/network', expect.objectContaining({ method: 'GET' }))
  })
  it('a helper that is not running is a state with the command to start it', async () => {
    const f = async () => answer(503, { available: false, reason: 'the network helper has not been started', start: 'sudo node tools/shaperd.mjs' })
    expect(await fetchNetwork(f as unknown as typeof fetch)).toEqual({ kind: 'down', reason: 'the network helper has not been started', start: 'sudo node tools/shaperd.mjs' })
  })
  it('a change is sent and then the real status is read back', async () => {
    const f = vi.fn(async (_u: string, o?: RequestInit) => (o?.method === 'PUT' ? answer(200, { available: true, appliedAt: 1 }) : answer(200, STATUS)))
    const r = await applyNetwork({ profile: '3g' }, f as unknown as typeof fetch)
    expect(r).toEqual({ kind: 'ready', status: STATUS })
    expect(f.mock.calls.map((c) => c[1]?.method)).toEqual(['PUT', 'GET'])
    expect(f.mock.calls[0][1]?.body).toBe('{"profile":"3g"}')
  })
  it('a refusal is shown with the helper\'s own message and no status is read', async () => {
    const f = vi.fn(async () => answer(400, { error: 'rttMs must be 0–2000' }))
    expect(await applyNetwork({ profile: 'x' }, f as unknown as typeof fetch)).toEqual({ kind: 'refused', message: 'rttMs must be 0–2000' })
    expect(f).toHaveBeenCalledTimes(1)
  })
  it('turning off goes through DELETE', async () => {
    const f = vi.fn(async (_u: string, o?: RequestInit) => answer(200, o?.method === 'DELETE' ? { available: true } : { ...STATUS, active: false }))
    expect((await turnNetworkOff(f as unknown as typeof fetch)).kind).toBe('ready')
    expect(f.mock.calls[0][1]?.method).toBe('DELETE')
  })
  it('non-admins and an unreachable server are their own states', async () => {
    expect(await fetchNetwork((async () => answer(403, { error: 'admin only' })) as unknown as typeof fetch)).toEqual({ kind: 'forbidden' })
    expect(await fetchNetwork((async () => { throw new TypeError('x') }) as unknown as typeof fetch)).toEqual({ kind: 'unreachable' })
  })
})
