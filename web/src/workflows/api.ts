// Client for the pipeline server's /workflows and /runs routes (admin only). Validation happens before anything is sent,
// with the same module the server uses, so what comes back as 'invalid' is a form the server saw differently (a stale page).
import type { Params, WorkflowId } from '@shared/workflows.ts'
import { watchSnapshots } from '../upload/api'
import { sessionEnded } from '../auth/store'
import type { Run } from '../upload/types'

const BASE = '/api/pipeline'

export type WorkflowErrorKind = 'invalid' | 'refused' | 'notFound' | 'forbidden' | 'unauthorized' | 'unreachable' | 'failed'

export class WorkflowError extends Error {
  readonly kind: WorkflowErrorKind
  /** Per-parameter messages from the server (kind 'invalid'), by parameter key. */
  readonly errors?: Record<string, string>
  constructor(kind: WorkflowErrorKind, message: string, errors?: Record<string, string>) {
    super(message)
    this.kind = kind
    this.errors = errors
  }
}

async function call(path: string, init: RequestInit | undefined, fetchFn: typeof fetch): Promise<unknown> {
  let res: Response
  try {
    res = await fetchFn(`${BASE}${path}`, { ...init, cache: 'no-store', headers: init?.body ? { 'Content-Type': 'application/json' } : undefined })
  } catch {
    throw new WorkflowError('unreachable', 'could not reach the pipeline server')
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; errors?: Record<string, string> }
  if (res.ok) return json
  const message = json.error ?? `request failed (${res.status})`
  if (res.status === 401) {
    sessionEnded()
    throw new WorkflowError('unauthorized', 'sign in again')
  }
  if (res.status === 403) throw new WorkflowError('forbidden', 'only an admin can run workflows')
  if (res.status === 404) throw new WorkflowError('notFound', message)
  if (res.status === 400) throw new WorkflowError('invalid', message, json.errors)
  if (res.status === 409) throw new WorkflowError('refused', message)
  throw new WorkflowError('failed', message)
}

export interface Catalog {
  /** Which workflows this server can run (a guide, or one it has no implementation of, is false). */
  runnable: Partial<Record<WorkflowId, boolean>>
  /** The server's default S3 bucket, if it has one. */
  bucket: string | null
}

export async function fetchCatalog(fetchFn: typeof fetch = fetch): Promise<Catalog> {
  const body = (await call('/workflows', undefined, fetchFn)) as { workflows?: { id: WorkflowId; runnable: boolean }[]; defaults?: { bucket?: unknown } }
  if (!Array.isArray(body.workflows)) throw new WorkflowError('failed', 'unexpected answer from the server')
  return {
    runnable: Object.fromEntries(body.workflows.map((w) => [w.id, w.runnable === true])),
    bucket: typeof body.defaults?.bucket === 'string' ? body.defaults.bucket : null,
  }
}

/** Starts a run with parameters already validated; returns its first snapshot. */
export async function startRun(id: WorkflowId, params: Params, fetchFn: typeof fetch = fetch): Promise<Run> {
  const run = (await call(`/workflows/${id}/runs`, { method: 'POST', body: JSON.stringify(params) }, fetchFn)) as Run
  if (typeof run?.id !== 'string' || !Array.isArray(run.stages)) throw new WorkflowError('failed', 'unexpected answer from the server')
  return run
}

/** Follows one run. */
export const watchRun = (id: string, onSnapshot: (run: Run) => void, onConnection: (live: boolean) => void) =>
  watchSnapshots<Run>(`/runs/${id}/events`, onSnapshot, onConnection)

/** One row of the run history (pipeline/src/db/runs.mjs). */
export interface RunRow {
  id: string
  workflow: string
  params: Record<string, unknown>
  dryRun: boolean
  status: 'queued' | 'running' | 'success' | 'failed'
  createdAt: number
  endedAt: number | null
  durationMs: number | null
  errorCode: string | null
  owner: string
}

export interface RunPage {
  runs: RunRow[]
  /** A cursor for the next (older) page, or null at the end. */
  next: string | null
}

/** One page of the history, newest first. `before` is the previous page's `next`. */
export async function fetchRuns({ before, workflow, limit = 15 }: { before?: string | null; workflow?: string | null; limit?: number } = {}, fetchFn: typeof fetch = fetch): Promise<RunPage> {
  const q = new URLSearchParams({ limit: String(limit) })
  if (before) q.set('before', before)
  if (workflow) q.set('workflow', workflow)
  const body = (await call(`/runs?${q}`, undefined, fetchFn)) as { runs?: RunRow[]; next?: unknown }
  if (!Array.isArray(body.runs)) throw new WorkflowError('failed', 'unexpected answer from the server')
  return { runs: body.runs, next: typeof body.next === 'string' ? body.next : null }
}
