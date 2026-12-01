// Client for the pipeline server's /network routes (admin only), which forward to the root helper. A helper that is not running is
// a state the panel shows with how to start it, not an error.
import type { Conditions, LinkMode, ScheduleStep } from '@shared/net-profiles.ts'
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
  /** The schedule the helper is running or last ran (a scenario's), null if none ever started. While it runs it owns the conditions. */
  schedule: { state: 'running' | 'done' | 'cancelled' | 'failed'; startedAt: number; changes: number; error: string | null } | null
  readback: { pipes: number | null; rules: number | null; mtu: number | null; failures: { what: string; message: string }[] }
}

export type NetworkState =
  | { kind: 'ready'; status: HelperStatus }
  | { kind: 'down'; reason: string; start: string }
  | { kind: 'forbidden' }
  | { kind: 'unreachable' }
  | { kind: 'refused'; message: string }

type Failure = Exclude<NetworkState, { kind: 'ready' }>
type Answer = { kind: 'ok'; body: Record<string, unknown> } | Failure

async function request(method: string, path: string, body: unknown, fetchFn: typeof fetch): Promise<Answer> {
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
  return { kind: 'ok', body: json }
}

const asState = (a: Answer): NetworkState => (a.kind === 'ok' ? { kind: 'ready', status: a.body as unknown as HelperStatus } : a)

/** The helper's status, which is also its answer to a change: after every change the panel asks again, so it shows what is really applied. */
export async function fetchNetwork(fetchFn: typeof fetch = fetch): Promise<NetworkState> {
  return asState(await request('GET', '', undefined, fetchFn))
}

export async function applyNetwork(change: ({ profile: string } | { conditions: Conditions }) & { link?: LinkMode }, fetchFn: typeof fetch = fetch): Promise<NetworkState> {
  const sent = await request('PUT', '/conditions', change, fetchFn)
  return sent.kind === 'ok' ? fetchNetwork(fetchFn) : sent
}

export async function turnNetworkOff(fetchFn: typeof fetch = fetch): Promise<NetworkState> {
  const sent = await request('DELETE', '/conditions', undefined, fetchFn)
  return sent.kind === 'ok' ? fetchNetwork(fetchFn) : sent
}

export type ScheduleStarted = { kind: 'started'; startedAt: number; changes: number; lengthSec: number } | Failure

/** Starts a schedule on the helper, which keeps the time itself: the first change is applied now and the rest at their seconds. */
export async function startSchedule(steps: ScheduleStep[], fetchFn: typeof fetch = fetch): Promise<ScheduleStarted> {
  const a = await request('POST', '/schedule', { steps }, fetchFn)
  if (a.kind !== 'ok') return a
  return { kind: 'started', startedAt: Number(a.body.startedAt), changes: Number(a.body.changes), lengthSec: Number(a.body.lengthSec) }
}

export async function cancelSchedule(fetchFn: typeof fetch = fetch): Promise<NetworkState> {
  const sent = await request('DELETE', '/schedule', undefined, fetchFn)
  return sent.kind === 'ok' ? fetchNetwork(fetchFn) : sent
}
