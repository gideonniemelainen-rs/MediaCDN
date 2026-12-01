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

export const BROWSER_COMMAND = 'bash tools/chrome-lab.sh'

/**
 * Which of these lab URLs this browser cannot reach. The server can say Caddy is listening; only the browser knows whether it
 * trusts the lab certificate, which `tools/lab-certs.sh` does not install system-wide: only the Chrome `chrome-lab.sh` starts does.
 * An opaque (no-cors) answer is enough: a failed TLS handshake or refused connection rejects.
 */
export async function probeBrowser(bases: readonly string[], fetchFn: typeof fetch = fetch, timeoutMs = 3000): Promise<string[]> {
  const failed: string[] = []
  await Promise.all(
    bases.map((base) =>
      fetchFn(`${base}/index.json`, { mode: 'no-cors', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) }).then(
        () => undefined,
        () => void failed.push(base),
      ),
    ),
  )
  return bases.filter((b) => failed.includes(b))
}

/** The checks with the browser's added: `failed` null while it has not been asked, empty when it reached them all. No bases means no check. */
export function withBrowser(readiness: Readiness, failed: string[] | null, configured = true): Readiness {
  if (!configured) return readiness
  const check: Check =
    failed === null
      ? { id: 'browser', label: 'This browser and the lab', state: 'warn', detail: 'checking' }
      : failed.length === 0
        ? { id: 'browser', label: 'This browser and the lab', state: 'ok', detail: 'reaches the lab ports over TLS' }
        : {
            id: 'browser',
            label: 'This browser and the lab',
            state: 'fail',
            detail: `could not connect to ${failed.join(', ')}. If Caddy is running above, this browser does not trust the lab certificate: only the Chrome that tools/chrome-lab.sh starts does`,
            fix: BROWSER_COMMAND,
          }
  const checks = [...readiness.checks, check]
  return { ready: checks.every((c) => c.state !== 'fail'), checks }
}
