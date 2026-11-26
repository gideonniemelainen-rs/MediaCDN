// Job manager for uploads: starts a job per uploaded file and runs it on the shared queue (one heavy job at a time).
// Snapshots, persistence and history are the job store's (jobstore.mjs).
import { join } from 'node:path'
import { uploadStages } from '../../shared/src/upload-options.ts'
import { createJobStore, isTerminal } from './jobstore.mjs'
import { createQueue } from './queue.mjs'
import { runJob } from './run.mjs'
import { finishStage, newJob, settleGate, skipDownstream, startStage } from './stages.mjs'

export { isTerminal }

/** An answer to a gate that cannot be taken: the job is not there, or not waiting. */
export class GateError extends Error {
  constructor(message, status = 409) {
    super(message)
    this.status = status
  }
}

export function summarise(job) {
  return { id: job.id, name: job.meta.name, status: job.status, createdAt: job.createdAt, outputId: job.meta.outputId, bytes: job.meta.bytes }
}

/** What a client may see of a job: no filesystem paths and no owner id. */
export const publicJob = (job) => {
  const { source: _source, userId: _userId, ...meta } = job.meta
  return { ...job, meta }
}

/**
 * `onChange(job)` (optional, may be async) is called when a job's state changes, in order per job.
 * It is for history storage: a failure is logged and never affects the job. `queue` is shared with the workflow runs.
 * `handoff` (handoff.mjs) holds the steps to the outputs they declare (`handoffFor(stages)` builds the tables for a job whose
 * graph is not the base one); `context(meta)` (awaited when a job starts, and not
 * expected to throw) adds what the steps need beyond the job's own meta, such as its packaging settings.
 */
export async function createJobManager({ work, steps, now = Date.now, onChange, queue = createQueue(), handoff, handoffFor, context }) {
  const store = await createJobStore({ dir: join(work, 'jobs'), now, onChange })
  // Jobs stopped at a gate, with what is needed to carry on. Held in memory only: a restart fails a waiting job (jobstore.mjs),
  // and while one waits it is not in the queue, so it does not hold up uploads or runs.
  const waiting = new Map()

  /** Runs `job` until it finishes or reaches a gate, and keeps it if it waits. */
  async function drive(job, ctx, stages, produced, graphHandoff) {
    const final = await runJob(job, steps, ctx, { emit: store.publish, now, handoff: graphHandoff, produced })
    if (final.status === 'awaiting') waiting.set(final.id, { ctx, stages, produced, handoff: graphHandoff })
    return final
  }

  return {
    get: store.get,
    all: store.all,
    list: (visible = () => true) => store.list(visible, summarise),
    subscribe: store.subscribe,

    /** Registers an uploaded file as a job (its upload stage already done) and queues it. */
    create({ id, meta, upload }) {
      const t = now()
      // A job's graph is decided by what was asked for (S3 adds stages), recorded on its meta.
      const stages = uploadStages(meta.options)
      let job = newJob({ id, meta, now: t, stages })
      job = finishStage(startStage(job, 'upload', upload.startedAt), 'upload', { summary: upload.summary, result: upload.result }, upload.endedAt)
      store.publish(job)
      queue.add(async () => {
        let ctx, graphHandoff
        try {
          ctx = { meta, ...(await context?.(meta)) }
          graphHandoff = handoffFor ? handoffFor(stages) : handoff
        } catch (e) {
          // Whatever the job needed before its first stage could not be made: end it where it can be seen, not queued for ever.
          const first = job.stages.find((s) => s.status === 'queued')
          const t = now()
          return store.publish(skipDownstream(finishStage(startStage(job, first.id, t), first.id, { status: 'failed', summary: e.message, result: { code: 'E_INTERNAL' } }, t), t))
        }
        return drive(job, ctx, stages, {}, graphHandoff)
      })
      return job
    },

    /**
     * A person's answer to the gate a job is waiting at: confirm carries on (queued like any other work), decline ends the job
     * without what needed the gate. Each job can be answered once, because answering takes it out of the waiting set.
     * @param {{ confirm: boolean, by?: string }} answer
     */
    resolveGate(id, { confirm, by }) {
      const job = store.get(id)
      if (!job) throw new GateError('no such job', 404)
      const held = waiting.get(id)
      const gate = job.stages.find((s) => s.status === 'awaiting')
      if (!held || !gate) throw new GateError('the job is not waiting for an answer')
      waiting.delete(id)
      const who = by ? ` by ${by}` : ''
      const settled = settleGate(job, gate.id, { confirm, summary: `${confirm ? 'confirmed' : 'declined'}${who}`, result: { ...(gate.result ?? {}), decision: confirm ? 'confirmed' : 'declined', ...(by && { by }) } }, now())
      store.publish(settled)
      if (confirm) queue.add(async () => drive(settled, held.ctx, held.stages, held.produced, held.handoff))
      return settled
    },

    /** Resolves when every queued job has finished and its history writes have landed (for tests). */
    idle: async () => {
      await queue.idle()
      await store.idle()
    },
  }
}
