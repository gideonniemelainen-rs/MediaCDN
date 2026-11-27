// The pipeline's side of the network helper (tools/shaperd.mjs): the one module through which the app shapes the lab's network.
// The helper runs as root and is started by hand; this reads the address and token it wrote for the invoking user, forwards a
// change, and says plainly when the helper is not there. It decides nothing: what conditions are valid is the helper's (and
// shared/src/net-profiles.ts), so the page, the server and the helper cannot disagree.
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const START_COMMAND = 'sudo node tools/shaperd.mjs'
const DEFAULT_FILE = () => join(homedir(), '.mediacdn-shaperd.json')

const unavailable = (reason) => ({ ok: false, status: 503, body: { available: false, reason, start: START_COMMAND } })

/**
 * `file` is where the helper wrote its address and token; `fetchFn` is Node's fetch unless a test gives another.
 * Every method resolves to `{ ok, status, body }` and never throws: a helper that is down is `available: false` with a reason.
 */
export function createNetwork({ file = DEFAULT_FILE(), fetchFn = fetch, timeoutMs = 5000 } = {}) {
  async function connection() {
    try {
      const c = JSON.parse(await readFile(file, 'utf8'))
      if (!Number.isInteger(c.port) || typeof c.token !== 'string' || !c.token) return null
      return c
    } catch {
      return null
    }
  }

  async function call(method, path, payload) {
    const c = await connection()
    if (!c) return unavailable('the network helper has not been started')
    let res
    try {
      res = await fetchFn(`http://127.0.0.1:${c.port}${path}`, {
        method,
        headers: { Authorization: `Bearer ${c.token}`, ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }) },
        body: payload === undefined ? undefined : JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch {
      return unavailable('the network helper is not answering (it was stopped, or its file is from an earlier run)')
    }
    let body = null
    try {
      body = await res.json()
    } catch {
      /* an empty or non-JSON answer is reported by its status alone */
    }
    return { ok: res.ok, status: res.status, body: res.ok ? { available: true, ...body } : (body ?? { error: `the helper answered ${res.status}` }) }
  }

  return {
    status: () => call('GET', '/status'),
    apply: (change) => call('PUT', '/conditions', change),
    off: () => call('DELETE', '/conditions'),
    schedule: (steps) => call('POST', '/schedule', steps),
    cancelSchedule: () => call('DELETE', '/schedule'),
  }
}
