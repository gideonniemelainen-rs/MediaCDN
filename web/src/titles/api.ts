// Client for the pipeline server's /titles routes. Any signed-in user may read them; what comes back is already scoped.
import { sessionEnded } from '../auth/store'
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
