// Client for the pipeline server (pipeline/bin/serve.mjs), reached through the Vite proxy.
import { sessionEnded } from '../auth/store'
import { encodeUploadOptions, type UploadOptions } from '@shared/upload-options.ts'
import type { Capabilities } from './options'
import type { Job, JobSummary, StageDef } from './types'

const BASE = '/api/pipeline'

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${BASE}${path}`, { cache: 'no-store' })
  if (res.status === 401) sessionEnded()
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  return res.json() as Promise<T>
}

export const fetchHealth = () =>
  getJson<{ ok: boolean }>('/health').then(
    (r) => r.ok,
    () => false,
  )
/** What this machine can do for an upload (which packagers run, whether S3 is set up), with the reason when something is off. */
export const fetchCapabilities = () => getJson<Capabilities>('/capabilities')
export const fetchStages = () => getJson<{ stages: StageDef[] }>('/stages').then((r) => r.stages)
export const fetchJobs = () => getJson<{ jobs: JobSummary[] }>('/jobs').then((r) => r.jobs)

/**
 * Uploads the file as a raw body (not multipart, so the server can stream it to disk). XHR rather
 * than fetch because fetch has no upload progress.
 */
export function uploadFile(file: File, onProgress: (loaded: number, total: number) => void, options?: UploadOptions) {
  const xhr = new XMLHttpRequest()
  const promise = new Promise<{ id: string }>((resolve, reject) => {
    xhr.open('POST', `${BASE}/uploads`)
    xhr.setRequestHeader('X-Filename', encodeURIComponent(file.name))
    if (options) xhr.setRequestHeader('X-Upload-Options', encodeUploadOptions(options))
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded, e.total)
    xhr.onload = () => {
      let body: { id?: string; error?: string; errors?: Record<string, string> } = {}
      try {
        body = JSON.parse(xhr.responseText)
      } catch {}
      if (xhr.status === 401) sessionEnded()
      if (xhr.status === 202 && body.id) resolve({ id: body.id })
      else reject(new Error(body.error ?? `upload failed (${xhr.status})`))
    }
    xhr.onerror = () => reject(new Error('could not reach the pipeline server'))
    xhr.onabort = () => reject(new Error('upload cancelled'))
    xhr.send(file)
  })
  return { promise, abort: () => xhr.abort() }
}

/**
 * Follows a stream of snapshots over server-sent events (a job, or a workflow run: both send the whole snapshot on every
 * change). The server sends the current one first, so a reload or a reconnect recovers state. Returns a function that stops watching.
 */
export function watchSnapshots<T>(path: string, onSnapshot: (snapshot: T) => void, onConnection: (live: boolean) => void): () => void {
  const es = new EventSource(`${BASE}${path}`)
  es.onopen = () => onConnection(true)
  es.onerror = () => onConnection(false)
  es.onmessage = (e) => {
    onConnection(true)
    onSnapshot(JSON.parse(e.data) as T)
  }
  // It finished: stop, or the browser would reconnect and replay it forever.
  es.addEventListener('done', () => es.close())
  return () => es.close()
}

/** Follows one upload job. */
export const watchJob = (id: string, onSnapshot: (job: Job) => void, onConnection: (live: boolean) => void) =>
  watchSnapshots<Job>(`/jobs/${id}/events`, onSnapshot, onConnection)

/**
 * Answers a job that is waiting at a gate: confirm carries on (uploading to S3), decline ends the job without it. The job
 * itself arrives over its event stream; this returns the answer's own snapshot and throws the server's reason when it cannot be taken.
 */
export async function answerGate(id: string, answer: 'confirm' | 'decline'): Promise<Job> {
  let res: Response
  try {
    res = await fetch(`${BASE}/jobs/${id}/${answer}`, { method: 'POST', cache: 'no-store' })
  } catch {
    throw new Error('could not reach the pipeline server')
  }
  if (res.status === 401) sessionEnded()
  const body = (await res.json().catch(() => ({}))) as { error?: string }
  if (!res.ok) throw new Error(body.error ?? `request failed (${res.status})`)
  return body as unknown as Job
}
