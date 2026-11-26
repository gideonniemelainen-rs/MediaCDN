// Stage graph and job-snapshot transitions. A job is plain JSON that the UI renders as a workflow
// graph; every transition returns a new job, so they are pure and easy to test.
import { uploadStages } from '../../shared/src/upload-options.ts'

// Stage status: queued | running | success | failed | skipped | cached | awaiting | declined.
// A gate stage is `awaiting` when it has done its part and needs a person; confirming makes it `success`, declining makes it
// `declined` and skips what needs it. The job is `awaiting` while a gate waits, and `success` once the rest is done or skipped.

// The graph of an upload with no options; the page and the server build a job's own from its options (shared/src/upload-options.ts).
export const STAGES = uploadStages()

/** The stages with these ids, with `needs` cut down to the ones kept (a graph for a job that runs only part of the pipeline). */
export function subgraph(stages, ids) {
  const keep = new Set(ids)
  return stages.filter((s) => keep.has(s.id)).map((s) => ({ ...s, needs: s.needs.filter((n) => keep.has(n)) }))
}

const DONE = new Set(['success', 'cached'])
const LOG_LINES = 60

// A stage that ended without failing and without doing its work because a person said no.
const SETTLED = new Set(['success', 'cached', 'skipped', 'declined'])

export function deriveStatus(job) {
  const states = job.stages.map((s) => s.status)
  if (states.includes('failed')) return 'failed'
  // `skipped` without a failure only happens downstream of a declined gate, which is a finished job, not a stuck one.
  if (states.every((s) => SETTLED.has(s))) return 'success'
  if (states.includes('awaiting') && !states.includes('running')) return 'awaiting'
  if (states.every((s) => s === 'queued')) return 'queued'
  return 'running'
}

export function newJob({ id, meta, now, stages = STAGES }) {
  const job = {
    id,
    status: 'queued',
    createdAt: now,
    meta,
    stages: stages.map((s) => ({
      id: s.id,
      label: s.label,
      needs: s.needs,
      ...(s.gate && { gate: true }),
      status: 'queued',
      startedAt: null,
      endedAt: null,
      progress: null,
      summary: null,
      result: null,
      log: [],
    })),
  }
  return job
}

function patch(job, id, fields) {
  const next = { ...job, stages: job.stages.map((s) => (s.id === id ? { ...s, ...fields } : s)) }
  return { ...next, status: deriveStatus(next) }
}

export const startStage = (job, id, now) => patch(job, id, { status: 'running', startedAt: now, progress: null })

/** A gate stage that has done its part and waits for a person: not done, not failed, so what needs it stays queued. */
export function awaitStage(job, id, { summary = null, result = null }, now) {
  const stage = job.stages.find((s) => s.id === id)
  return patch(job, id, { status: 'awaiting', summary, result, startedAt: stage.startedAt ?? now, endedAt: null, progress: null })
}

/** A person's answer to a waiting gate: it succeeds, or is declined and everything that needs it is skipped. */
export function settleGate(job, id, { confirm, summary, result }, now) {
  const stage = job.stages.find((s) => s.id === id)
  const settled = patch(job, id, { status: confirm ? 'success' : 'declined', summary, result: result ?? stage.result, endedAt: now, progress: confirm ? 1 : stage.progress })
  return confirm ? settled : skipDownstream(settled, now)
}

export const setProgress = (job, id, progress) => patch(job, id, { progress })

export function appendLog(job, id, line) {
  const stage = job.stages.find((s) => s.id === id)
  return patch(job, id, { log: [...stage.log, line].slice(-LOG_LINES) })
}

export function finishStage(job, id, { status = 'success', summary = null, result = null }, now) {
  const stage = job.stages.find((s) => s.id === id)
  return patch(job, id, {
    status,
    summary,
    result,
    endedAt: now,
    startedAt: stage.startedAt ?? now,
    progress: status === 'failed' ? stage.progress : 1,
  })
}

/** Stages that have not started and whose dependencies are all done. */
export function readyStages(job) {
  const done = new Set(job.stages.filter((s) => DONE.has(s.status)).map((s) => s.id))
  return job.stages.filter((s) => s.status === 'queued' && s.needs.every((n) => done.has(n)))
}

/** After a failure, everything that (transitively) needs a failed or skipped stage is skipped. */
export function skipDownstream(job, now) {
  let current = job
  for (let changed = true; changed; ) {
    changed = false
    const blocked = new Set(current.stages.filter((s) => s.status === 'failed' || s.status === 'skipped' || s.status === 'declined').map((s) => s.id))
    for (const s of current.stages) {
      if (s.status === 'queued' && s.needs.some((n) => blocked.has(n))) {
        current = patch(current, s.id, { status: 'skipped', endedAt: now })
        changed = true
      }
    }
  }
  return current
}
