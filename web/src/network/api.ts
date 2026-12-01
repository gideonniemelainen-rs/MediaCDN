// Client for the pipeline server's /network routes (admin only), which forward to the root helper. A helper that is not running is
// a state the panel shows with how to start it, not an error.
import type { Conditions, LinkMode } from '@shared/net-profiles.ts'
import { sessionEnded } from '../auth/store'

const BASE = '/api/pipeline/network'

export interface HelperStatus {
  active: boolean
  conditions: Conditions
  profile: string | null
  /** Whether the lab ports share one link or each has its own. */
  link: LinkMode
  appliedAt: number | null
  deadManMs: number
  /** Epoch milliseconds at which shaping turns itself off if nothing renews it; null when it is off. */
  deadManExpiresAt: number | null
  deadManFiredAt: number | null
  readback: { pipes: number | null; rules: number | null; mtu: number | null; failures: { what: string; message: string }[] }
}

export type NetworkState =
  | { kind: 'ready'; status: HelperStatus }
  | { kind: 'down'; reason: string; start: string }
  | { kind: 'forbidden' }
  | { kind: 'unreachable' }
  | { kind: 'refused'; message: string }

async function call(method: string, path: string, body: unknown, fetchFn: typeof fetch): Promise<NetworkState> {
  let res: Response
  try {
    res = await fetchFn(`${BASE}${path}`, { method, cache: 'no-store', headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  } catch {
    return { kind: 'unreachable' }
  }
  if (res.status === 401) sessionEnded()
  if (res.status === 403) return { kind: 'forbidden' }
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (json.available === false) return { kind: 'down', reason: String(json.reason ?? 'the network helper is not running'), start: String(json.start ?? 'sudo node tools/shaperd.mjs') }
  if (!res.ok) return { kind: 'refused', message: String(json.error ?? `request failed (${res.status})`) }
  return { kind: 'ready', status: json as unknown as HelperStatus }
}

/** The helper's status, which is also its answer to a change: after every change the panel asks again, so it shows what is really applied. */
export async function fetchNetwork(fetchFn: typeof fetch = fetch): Promise<NetworkState> {
  return call('GET', '', undefined, fetchFn)
}

export async function applyNetwork(change: ({ profile: string } | { conditions: Conditions }) & { link?: LinkMode }, fetchFn: typeof fetch = fetch): Promise<NetworkState> {
  const sent = await call('PUT', '/conditions', change, fetchFn)
  return sent.kind === 'ready' ? fetchNetwork(fetchFn) : sent
}

export async function turnNetworkOff(fetchFn: typeof fetch = fetch): Promise<NetworkState> {
  const sent = await call('DELETE', '/conditions', undefined, fetchFn)
  return sent.kind === 'ready' ? fetchNetwork(fetchFn) : sent
}
