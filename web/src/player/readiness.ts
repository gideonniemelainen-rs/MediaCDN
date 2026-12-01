// The readiness check of the lab: what the pipeline server could check (helper, Caddy, origin) plus the one thing only the page
// knows, whether the titles have loaded. Pure merging here; the fetching is in `fetchPreflight`.
import { sessionEnded } from '../auth/store'

export interface Check {
  id: string
  label: string
  state: 'ok' | 'warn' | 'fail'
  detail: string
  /** The command that fixes it, when there is one. */
  fix?: string
}

export interface Readiness {
  ready: boolean
  checks: Check[]
}

export type PreflightState = { kind: 'ready'; readiness: Readiness } | { kind: 'unreachable' } | { kind: 'forbidden' }

export async function fetchPreflight(fetchFn: typeof fetch = fetch): Promise<PreflightState> {
  let res: Response
  try {
    res = await fetchFn('/api/pipeline/network/preflight', { cache: 'no-store' })
  } catch {
    return { kind: 'unreachable' }
  }
  if (res.status === 401) sessionEnded()
  if (res.status === 403) return { kind: 'forbidden' }
  if (!res.ok) return { kind: 'unreachable' }
  return { kind: 'ready', readiness: (await res.json()) as Readiness }
}

/** What the page knows of the catalogue: whether the local origin's titles have loaded, and how many. */
export type Titles = { state: 'loading' } | { state: 'error'; message: string } | { state: 'ready'; count: number }

/** The server's checks with the titles check added; ready only if nothing failed. A catalogue still loading is a warning, not a failure. */
export function withTitles(server: Readiness, titles: Titles): Readiness {
  const check: Check =
    titles.state === 'ready'
      ? titles.count > 0
        ? { id: 'titles', label: 'Titles', state: 'ok', detail: `${titles.count} on the local origin` }
        : { id: 'titles', label: 'Titles', state: 'fail', detail: 'the local origin has none: package a title first (Upload page)' }
      : titles.state === 'loading'
        ? { id: 'titles', label: 'Titles', state: 'warn', detail: 'still loading' }
        : { id: 'titles', label: 'Titles', state: 'fail', detail: titles.message, fix: 'Reload titles' }
  const checks = [...server.checks, check]
  return { ready: checks.every((c) => c.state !== 'fail'), checks }
}
