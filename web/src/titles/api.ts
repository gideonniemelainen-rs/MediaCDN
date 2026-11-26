// Client for the pipeline server's /titles routes. Any signed-in user may read them; what comes back is already scoped.
import { sessionEnded } from '../auth/store'
import type { UploadOptions } from '@shared/upload-options.ts'
import type { TitleAnalysis, TitleDetail, TitleSummary } from './types'

const BASE = '/api/pipeline'

export type TitleErrorKind = 'notFound' | 'unauthorized' | 'unreachable' | 'failed'
export class TitleError extends Error {
  readonly kind: TitleErrorKind
  constructor(kind: TitleErrorKind, message: string) {
    super(message)
    this.kind = kind
  }
}

async function call<T>(path: string, fetchFn: typeof fetch): Promise<T> {
  let res: Response
  try {
    res = await fetchFn(`${BASE}${path}`, { cache: 'no-store' })
  } catch {
    throw new TitleError('unreachable', 'could not reach the pipeline server')
  }
  if (res.status === 401) {
    sessionEnded()
    throw new TitleError('unauthorized', 'sign in again')
  }
  const body = (await res.json().catch(() => ({}))) as { error?: string }
  if (res.status === 404) throw new TitleError('notFound', 'that Title is not here, or is not yours to see')
  if (!res.ok) throw new TitleError('failed', body.error ?? `request failed (${res.status})`)
  return body as T
}

export const fetchTitles = async (fetchFn: typeof fetch = fetch): Promise<TitleSummary[]> =>
  (await call<{ titles: TitleSummary[] }>('/titles', fetchFn)).titles

export const fetchTitle = (id: string, fetchFn: typeof fetch = fetch): Promise<TitleDetail> =>
  call<TitleDetail>(`/titles/${encodeURIComponent(id)}`, fetchFn)

export const fetchAnalysis = (id: string, fetchFn: typeof fetch = fetch): Promise<TitleAnalysis> =>
  call<TitleAnalysis>(`/titles/${encodeURIComponent(id)}/analysis`, fetchFn)

/** Packages a Title again from its kept upload, as a new upload job; resolves to that job's id. */
export async function repackageTitle(id: string, options: UploadOptions, fetchFn: typeof fetch = fetch): Promise<string> {
  let res: Response
  try {
    res = await fetchFn(`${BASE}/titles/${encodeURIComponent(id)}/repackage`, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ options }) })
  } catch {
    throw new TitleError('unreachable', 'could not reach the pipeline server')
  }
  if (res.status === 401) {
    sessionEnded()
    throw new TitleError('unauthorized', 'sign in again')
  }
  const body = (await res.json().catch(() => ({}))) as { id?: string; error?: string; errors?: Record<string, string> }
  if (res.ok && typeof body.id === 'string') return body.id
  if (res.status === 404) throw new TitleError('notFound', 'there is no kept upload to package this Title from')
  const detail = body.errors ? Object.values(body.errors).join('; ') : ''
  throw new TitleError('failed', [body.error, detail].filter(Boolean).join(': ') || `request failed (${res.status})`)
}

async function remove(path: string, fetchFn: typeof fetch): Promise<{ freed: number }> {
  let res: Response
  try {
    res = await fetchFn(`${BASE}${path}`, { method: 'DELETE', cache: 'no-store' })
  } catch {
    throw new TitleError('unreachable', 'could not reach the pipeline server')
  }
  if (res.status === 401) {
    sessionEnded()
    throw new TitleError('unauthorized', 'sign in again')
  }
  const body = (await res.json().catch(() => ({}))) as { freed?: number; error?: string }
  if (res.ok && typeof body.freed === 'number') return { freed: body.freed }
  if (res.status === 404) throw new TitleError('notFound', 'that Title is not here, is not yours, or has nothing to remove')
  throw new TitleError('failed', body.error ?? `request failed (${res.status})`)
}

/** Lets go of the uploaded files and intermediates kept for a Title; it still plays. */
export const removeKept = (id: string, fetchFn: typeof fetch = fetch) => remove(`/titles/${encodeURIComponent(id)}/kept`, fetchFn)
/** Removes a Title's packaged files from the local origin. S3 is not touched. */
export const removeLocal = (id: string, fetchFn: typeof fetch = fetch) => remove(`/titles/${encodeURIComponent(id)}`, fetchFn)
