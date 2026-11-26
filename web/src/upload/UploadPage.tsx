import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_UPLOAD_OPTIONS, type UploadOptions } from '@shared/upload-options.ts'
import { answerGate, fetchCapabilities, fetchHealth, fetchJobs, uploadFile } from './api'
import { draftStages } from './draft'
import { activeStageId, formatBytes } from './format'
import { useJob, useNow } from './hooks'
import { GatePanel } from './GatePanel'
import { OptionsPanel } from './OptionsPanel'
import { draftGraph, repair, type Capabilities } from './options'
import { ResultPlayer } from './ResultPlayer'
import { StageDetails } from './StageDetails'
import type { JobSummary, PublishResult, Stage } from './types'
import { WorkflowGraph } from './WorkflowGraph'
import NavBar from '../NavBar'
import './upload.css'

interface Uploading { name: string; startedAt: number; loaded: number; total: number; options: UploadOptions }

const ACCEPT = 'video/*,.mov,.mp4,.m4v,.mkv,.webm,.avi'

export default function UploadPage() {
  const [health, setHealth] = useState<'checking' | 'up' | 'down'>('checking')
  const [caps, setCaps] = useState<Capabilities | null>(null)
  const [pending, setPending] = useState<File | null>(null)
  const [options, setOptions] = useState<UploadOptions>(DEFAULT_UPLOAD_OPTIONS)
  const [answering, setAnswering] = useState(false)
  const [gateError, setGateError] = useState<string | null>(null)
  const [jobs, setJobs] = useState<JobSummary[]>([])
  const [jobId, setJobId] = useState<string | null>(null)
  const [uploading, setUploading] = useState<Uploading | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  const abort = useRef<(() => void) | null>(null)

  const { job, live } = useJob(jobId)
  const refreshJobs = useCallback(() => void fetchJobs().then(setJobs, () => {}), [])

  const connect = useCallback(async () => {
    setHealth('checking')
    const up = await fetchHealth()
    setHealth(up ? 'up' : 'down')
    if (!up) return
    // An older server cannot say what it can do: the options are then all offered and the server has the last word.
    fetchCapabilities().then(
      (c) => { setCaps(c); setOptions((o) => repair(o, c)) },
      () => setCaps(null),
    )
    refreshJobs()
  }, [refreshJobs])

  useEffect(() => {
    void connect()
  }, [connect])

  // The server has taken over: stop drawing the placeholder. (Also if the stream cannot connect,
  // so the page is not stuck in "uploading".)
  const hasJob = !!job
  useEffect(() => {
    if (hasJob || (jobId && !live)) setUploading(null)
  }, [hasJob, jobId, live])

  // The list changes when a job reaches an end state.
  const jobStatus = job?.status
  useEffect(() => {
    if (jobStatus === 'success' || jobStatus === 'failed') refreshJobs()
  }, [jobStatus, refreshJobs])

  const stages: Stage[] = useMemo(() => {
    if (job) return job.stages
    return uploading ? draftStages(draftGraph(uploading.options), uploading) : []
  }, [job, uploading])

  // A job waiting for a person is not working: its clock should not tick.
  const working = !!uploading || job?.status === 'running' || job?.status === 'queued'
  const now = useNow(working)
  const shown = selected ?? activeStageId(stages)
  const stage = stages.find((s) => s.id === shown)
  const waiting = job?.stages.find((s) => s.status === 'awaiting' && s.gate)
  const published = job?.stages.find((s) => s.id === 'publish' && s.status === 'success')?.result as PublishResult | null | undefined

  // Choosing a file only picks it; nothing is sent until Start, so the options can be read first.
  function choose(file: File | undefined) {
    if (!file || uploading) return
    setError(null)
    setPending(file)
  }

  async function start(file: File, chosen: UploadOptions) {
    if (uploading) return
    setPending(null)
    setError(null)
    setSelected(null)
    setJobId(null)
    const startedAt = Date.now()
    setUploading({ name: file.name, startedAt, loaded: 0, total: file.size, options: chosen })
    const up = uploadFile(file, (loaded, total) => setUploading({ name: file.name, startedAt, loaded, total, options: chosen }), chosen)
    abort.current = up.abort
    try {
      const { id } = await up.promise
      // `uploading` stays set until the job's first snapshot arrives (see the effect above), so
      // the graph does not blink out in between.
      setJobId(id)
      refreshJobs()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setUploading(null)
    } finally {
      abort.current = null
    }
  }

  async function answer(a: 'confirm' | 'decline') {
    if (!job) return
    setAnswering(true)
    setGateError(null)
    try {
      await answerGate(job.id, a)
    } catch (e) {
      setGateError(e instanceof Error ? e.message : String(e))
    } finally {
      setAnswering(false)
    }
  }

  function open(id: string) {
    if (uploading) return
    setSelected(null)
    setJobId(id)
  }

  const statusText = uploading
    ? `Uploading ${uploading.name}, ${Math.round((uploading.loaded / Math.max(1, uploading.total)) * 100)}%`
    : job
      ? `${job.meta.name}: ${job.status}`
      : ''

  return (
    <div className="upload-page">
      <NavBar current="upload" />
      <header className="bar">
        <span className={`health ${health}`}>
          {health === 'checking' && 'connecting to pipeline…'}
          {health === 'up' && 'pipeline connected'}
          {health === 'down' && 'pipeline not reachable'}
        </span>
      </header>

      <main className="up-main">
        {health === 'down' && (
          <section className="detail">
            <p className="note bad">The pipeline server isn't running.</p>
            <p>
              Start it with <code>node pipeline/bin/serve.mjs</code> (and <code>node tools/serve-origin.mjs</code> to play results), then retry.
            </p>
            <button type="button" onClick={() => void connect()}>Retry</button>
          </section>
        )}

        <label
          className={`drop${dragging ? ' over' : ''}${uploading ? ' busy' : ''}`}
          onDragOver={(e) => { e.preventDefault(); setDragging(true) }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault()
            setDragging(false)
            choose(e.dataTransfer.files[0])
          }}
        >
          <input
            type="file"
            accept={ACCEPT}
            disabled={health !== 'up' || !!uploading}
            onChange={(e) => {
              choose(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <strong>{uploading ? `Uploading ${uploading.name}…` : 'Choose a video, or drop one here'}</strong>
          <span className="muted">
            {uploading ? `${formatBytes(uploading.loaded)} of ${formatBytes(uploading.total)}` : 'QuickTime .mov, MP4, MKV or WebM. Screen recordings work well.'}
          </span>
        </label>
        {pending && !uploading && (
          <OptionsPanel file={pending} options={options} onChange={setOptions} caps={caps} onStart={() => void start(pending, options)} onCancel={() => setPending(null)} />
        )}
        {uploading && <button type="button" onClick={() => abort.current?.()}>Cancel upload</button>}
        {error && <p className="note bad" role="alert">{error}</p>}

        <div role="status" aria-live="polite" className="sr-only">{statusText}</div>

        {stages.length > 0 && (
          <>
            <div className="job-head">
              <strong>{uploading?.name ?? job?.meta.name}</strong>
              {job && <span className={`chip ${job.status}`}>{job.status}</span>}
              {job && !live && <span className="muted">reconnecting…</span>}
              {selected !== null && <button type="button" onClick={() => setSelected(null)}>Follow progress</button>}
            </div>
            <WorkflowGraph stages={stages} selected={shown} onSelect={setSelected} now={now} />
            {waiting && <GatePanel stage={waiting} busy={answering} error={gateError} onConfirm={() => void answer('confirm')} onDecline={() => void answer('decline')} />}
            {stage && <StageDetails stage={stage} now={now} />}
            {published && <ResultPlayer id={published.id} />}
          </>
        )}

        {jobs.length > 0 && (
          <section className="detail" aria-label="Recent uploads">
            <h2>Recent uploads</h2>
            <ul className="jobs">
              {jobs.map((j) => (
                <li key={j.id}>
                  <button type="button" className={j.id === jobId ? 'current' : ''} onClick={() => open(j.id)}>
                    <span className={`dot ${j.status}`} aria-hidden="true" />
                    <span className="name">{j.name}</span>
                    <span className="muted">{formatBytes(j.bytes)}</span>
                    <span className={`chip ${j.status}`}>{j.status}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </main>
    </div>
  )
}
