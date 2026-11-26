// Job runner: executes the stages of a job in dependency order and emits a full snapshot after
// every change. A stage that throws fails, and everything downstream of it is skipped.
import { appendLog, awaitStage, finishStage, readyStages, setProgress, skipDownstream, startStage } from './stages.mjs'

/** A failure with a stable code (and optionally a result to show in the UI). */
export class StageError extends Error {
  constructor(code, message, { result } = {}) {
    super(message)
    this.code = code
    this.result = result
  }
}

/**
 * `steps[stageId](ctx, helpers)` returns `{ status?, summary?, result?, out? }` (status defaults to
 * `success`; a step reports a cache hit as `cached`). `out` is what the stage hands to later stages, not what is shown.
 * With a `handoff` (handoff.mjs) each step gets `ctx.in`, a view of the outputs it declared reading, and its `out` is held
 * to what it declared. Helpers: `progress(0..1)` and `log(line)`.
 * Stages whose dependencies are done run together, so a fan-out in the graph runs in parallel.
 *
 * A step that returns `status: 'awaiting'` is a gate: the job stops there (what needs it stays queued) and `runJob` returns.
 * Answering the gate and calling `runJob` again with the same `produced` carries on from where it stopped.
 */
export async function runJob(job, steps, ctx, { emit = () => {}, now = Date.now, progressEveryMs = 200, handoff, produced = {} } = {}) {
  let current = job
  // `produced`: each finished stage's `out`, by stage id. A caller that resumes a job after a gate passes the same object back.
  const update = (fn) => {
    current = fn(current)
    emit(current)
  }

  for (;;) {
    const ready = readyStages(current)
    if (!ready.length) break
    await Promise.all(
      ready.map(async ({ id }) => {
        update((j) => startStage(j, id, now()))
        let lastEmit = 0
        const throttled = (fn) => {
          const t = now()
          if (t - lastEmit < progressEveryMs) current = fn(current)
          else {
            lastEmit = t
            update(fn)
          }
        }
        const helpers = {
          progress: (p) => throttled((j) => setProgress(j, id, Math.max(0, Math.min(1, p)))),
          log: (line) => throttled((j) => appendLog(j, id, line)),
        }
        try {
          const step = steps[id]
          if (!step) throw new StageError('E_NO_STEP', `no step implemented for ${id}`)
          // A copy of ctx per stage, so stages running together each have their own `in`.
          const returned = (await step(handoff ? { ...ctx, in: handoff.inputsFor(id, produced) } : ctx, helpers)) ?? {}
          if (handoff) {
            handoff.checkOutput(id, returned.out)
            if (returned.out !== undefined && returned.out !== null) produced[id] = returned.out
          }
          if (returned.status === 'awaiting') update((j) => awaitStage(j, id, { summary: returned.summary, result: returned.result }, now()))
          else update((j) => finishStage(j, id, { status: returned.status ?? 'success', summary: returned.summary, result: returned.result }, now()))
        } catch (e) {
          const result = { code: e.code ?? 'E_INTERNAL', ...(e.result ?? {}) }
          update((j) => skipDownstream(finishStage(j, id, { status: 'failed', summary: e.message, result }, now()), now()))
        }
      }),
    )
  }
  return current
}
