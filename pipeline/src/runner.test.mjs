import assert from 'node:assert/strict'
import { test } from 'node:test'
import { StageError, runJob } from './run.mjs'
import { STAGES, deriveStatus, finishStage, newJob, readyStages, skipDownstream, startStage } from './stages.mjs'

const fresh = () => newJob({ id: 'a1b2c3d4', meta: { name: 'x.mov' }, now: 0 })
const statuses = (job) => Object.fromEntries(job.stages.map((s) => [s.id, s.status]))
const ok = (summary) => async () => ({ summary })

// Steps for every stage except upload (the server completes that one itself).
const allOk = () => Object.fromEntries(STAGES.filter((s) => s.id !== 'upload').map((s) => [s.id, ok(`${s.id} done`)]))
const withUpload = (job) => finishStage(startStage(job, 'upload', 1), 'upload', { summary: 'received' }, 2)

test('a new job is queued and only stages with no needs are ready', () => {
  const job = fresh()
  assert.equal(job.status, 'queued')
  assert.deepEqual(readyStages(job).map((s) => s.id), ['upload'])
})

test('status is derived from the stages', () => {
  let job = fresh()
  job = startStage(job, 'upload', 1)
  assert.equal(job.status, 'running')
  job = finishStage(job, 'upload', {}, 2)
  assert.equal(job.status, 'running')
  assert.equal(deriveStatus({ stages: [{ status: 'success' }, { status: 'cached' }] }), 'success')
  assert.equal(deriveStatus({ stages: [{ status: 'failed' }, { status: 'skipped' }] }), 'failed')
})

test('runs every stage in dependency order and ends successful', async () => {
  const order = []
  const steps = Object.fromEntries(Object.keys(allOk()).map((id) => [id, async () => { order.push(id); return { summary: id } }]))
  const final = await runJob(withUpload(fresh()), steps, {})
  assert.deepEqual(order, ['probe', 'validate', 'normalise', 'ladder', 'package', 'verify', 'publish'])
  assert.equal(final.status, 'success')
  assert.ok(final.stages.every((s) => s.status === 'success' && s.progress === 1))
})

test('a failing stage records its code and skips everything downstream', async () => {
  const steps = {
    ...allOk(),
    validate: async () => { throw new StageError('E_AUDIO_ONLY', 'audio-only input', { result: { errors: [1] } }) },
  }
  const final = await runJob(withUpload(fresh()), steps, {})
  assert.deepEqual(statuses(final), {
    upload: 'success', probe: 'success', validate: 'failed',
    normalise: 'skipped', ladder: 'skipped', package: 'skipped', verify: 'skipped', publish: 'skipped',
  })
  const failed = final.stages.find((s) => s.id === 'validate')
  assert.equal(failed.summary, 'audio-only input')
  assert.deepEqual(failed.result, { code: 'E_AUDIO_ONLY', errors: [1] })
  assert.equal(final.status, 'failed')
})

test('an unexpected exception fails the stage with E_INTERNAL', async () => {
  const final = await runJob(withUpload(fresh()), { ...allOk(), probe: async () => { throw new TypeError('boom') } }, {})
  assert.equal(final.stages.find((s) => s.id === 'probe').result.code, 'E_INTERNAL')
  assert.equal(final.stages.find((s) => s.id === 'publish').status, 'skipped')
})

test('a missing step fails clearly instead of hanging', async () => {
  const { probe: _omitted, ...steps } = allOk()
  const final = await runJob(withUpload(fresh()), steps, {})
  assert.equal(final.stages.find((s) => s.id === 'probe').result.code, 'E_NO_STEP')
})

test('a step can report a cache hit', async () => {
  const steps = { ...allOk(), normalise: async () => ({ status: 'cached', summary: 'already normalised' }) }
  const final = await runJob(withUpload(fresh()), steps, {})
  assert.equal(final.stages.find((s) => s.id === 'normalise').status, 'cached')
  assert.equal(final.status, 'success')
})

test('steps share state through ctx and report progress and log lines', async () => {
  const ctx = { shared: {} }
  const steps = {
    ...allOk(),
    probe: async (c) => { c.shared.n = 7 },
    validate: async (c, h) => { h.progress(0.5); h.log('half way'); return { summary: String(c.shared.n) } },
  }
  const snapshots = []
  const final = await runJob(withUpload(fresh()), steps, ctx, { emit: (j) => snapshots.push(j), progressEveryMs: 0 })
  const v = final.stages.find((s) => s.id === 'validate')
  assert.equal(v.summary, '7')
  assert.deepEqual(v.log, ['half way'])
  assert.ok(snapshots.some((j) => j.stages.find((s) => s.id === 'validate').progress === 0.5))
})

test('stages that become ready together run in parallel', async () => {
  const diamond = [
    { id: 'a', label: 'A', needs: [] },
    { id: 'b', label: 'B', needs: ['a'] },
    { id: 'c', label: 'C', needs: ['a'] },
    { id: 'd', label: 'D', needs: ['b', 'c'] },
  ]
  let running = 0
  let peak = 0
  const slow = async () => {
    peak = Math.max(peak, ++running)
    await new Promise((r) => setTimeout(r, 20))
    running--
  }
  const final = await runJob(newJob({ id: 'a1b2c3d4', meta: {}, now: 0, stages: diamond }), { a: slow, b: slow, c: slow, d: slow }, {})
  assert.equal(peak, 2)
  assert.equal(final.status, 'success')
})

test('skipDownstream follows the graph transitively and leaves independent branches alone', () => {
  const stages = [
    { id: 'a', label: 'A', needs: [] },
    { id: 'b', label: 'B', needs: ['a'] },
    { id: 'c', label: 'C', needs: ['b'] },
    { id: 'x', label: 'X', needs: [] },
  ]
  let job = newJob({ id: 'a1b2c3d4', meta: {}, now: 0, stages })
  job = finishStage(startStage(job, 'a', 1), 'a', { status: 'failed' }, 2)
  job = skipDownstream(job, 3)
  assert.deepEqual(statuses(job), { a: 'failed', b: 'skipped', c: 'skipped', x: 'queued' })
})

// --- the hand-off between stages ----------------------------------------------------------------------------------

import { createHandoff } from './handoff.mjs'

const chain3 = [
  { id: 'a', label: 'A', needs: [] },
  { id: 'b', label: 'B', needs: ['a'] },
  { id: 'c', label: 'C', needs: ['b'] },
]
const chainJob = () => newJob({ id: 'a1b2c3d4', meta: {}, now: 0, stages: chain3 })
const tables = { outputs: { a: ['x'], b: ['y'] }, reads: { b: { a: ['x'] }, c: { a: ['x'], b: ['y'] } } }
const hand = (over = {}) => createHandoff({ stages: chain3, ...tables, ...over })
const status = (job) => Object.fromEntries(job.stages.map((s) => [s.id, s.status]))

test('a stage reads what its ancestors handed on, through ctx.in', async () => {
  const seen = []
  const steps = {
    a: async () => ({ out: { x: 1 } }),
    b: async (ctx) => ({ out: { y: ctx.in.a.x + 1 } }),
    c: async (ctx) => { seen.push([ctx.in.a.x, ctx.in.b.y]); return { summary: 'done' } },
  }
  const final = await runJob(chainJob(), steps, {}, { handoff: hand() })
  assert.equal(final.status, 'success')
  assert.deepEqual(seen, [[1, 2]])
})

test('the out is not part of what is shown or stored', async () => {
  const steps = { a: async () => ({ summary: 's', result: { shown: true }, out: { x: 1 } }), b: async () => ({ out: { y: 2 } }), c: async () => ({}) }
  const final = await runJob(chainJob(), steps, {}, { handoff: hand() })
  assert.deepEqual(final.stages[0].result, { shown: true })
  assert.ok(!JSON.stringify(final).includes('"x"'))
})

test('a stage that does not hand on what it declared fails, with the hand-off code, and its dependants are skipped', async () => {
  const steps = { a: async () => ({ out: {} }), b: async () => ({ out: { y: 1 } }), c: async () => ({}) }
  const final = await runJob(chainJob(), steps, {}, { handoff: hand() })
  assert.deepEqual(status(final), { a: 'failed', b: 'skipped', c: 'skipped' })
  assert.equal(final.stages[0].result.code, 'E_HANDOFF')
  assert.match(final.stages[0].summary, /a did not hand on x/)
})

test('a stage that hands on more than it declared fails', async () => {
  const steps = { a: async () => ({ out: { x: 1, extra: 2 } }), b: async () => ({ out: { y: 1 } }), c: async () => ({}) }
  const final = await runJob(chainJob(), steps, {}, { handoff: hand() })
  assert.match(final.stages[0].summary, /does not declare/)
})

test('a stage that reads what it did not declare fails at the read', async () => {
  const steps = { a: async () => ({ out: { x: 1 } }), b: async (ctx) => ({ out: { y: ctx.in.c } }), c: async () => ({}) }
  const final = await runJob(chainJob(), steps, {}, { handoff: hand() })
  assert.deepEqual(status(final), { a: 'success', b: 'failed', c: 'skipped' })
  assert.equal(final.stages[1].result.code, 'E_HANDOFF')
  assert.match(final.stages[1].summary, /b reads c, which it did not declare/)
})

test('a cache hit hands on like any other result', async () => {
  const steps = { a: async () => ({ status: 'cached', out: { x: 7 } }), b: async (ctx) => ({ out: { y: ctx.in.a.x } }), c: async (ctx) => ({ summary: String(ctx.in.b.y) }) }
  const final = await runJob(chainJob(), steps, {}, { handoff: hand() })
  assert.equal(final.stages[0].status, 'cached')
  assert.equal(final.stages[2].summary, '7')
})

test('stages that run in parallel each get their own view and keep their outputs apart', async () => {
  const diamond = [
    { id: 'a', label: 'A', needs: [] },
    { id: 'b', label: 'B', needs: ['a'] },
    { id: 'c', label: 'C', needs: ['a'] },
    { id: 'd', label: 'D', needs: ['b', 'c'] },
  ]
  const h = createHandoff({ stages: diamond, outputs: { a: ['seed'], b: ['v'], c: ['v'] }, reads: { b: { a: ['seed'] }, c: { a: ['seed'] }, d: { b: ['v'], c: ['v'] } } })
  const slow = (ms, v) => async (ctx) => { await new Promise((r) => setTimeout(r, ms)); return { out: { v: `${v}${ctx.in.a.seed}` } } }
  const steps = { a: async () => ({ out: { seed: 1 } }), b: slow(20, 'b'), c: slow(5, 'c'), d: async (ctx) => ({ summary: `${ctx.in.b.v},${ctx.in.c.v}` }) }
  const final = await runJob(newJob({ id: 'a1b2c3d4', meta: {}, now: 0, stages: diamond }), steps, {}, { handoff: h })
  assert.equal(final.status, 'success')
  assert.equal(final.stages.find((s) => s.id === 'd').summary, 'b1,c1')
})

test('without a handoff nothing changes: ctx is passed as it was and out is ignored', async () => {
  const ctx = { shared: {} }
  const steps = { a: async (c) => { c.shared.n = 1; return { out: { ignored: true } } }, b: async (c) => ({ summary: String(c.shared.n), in: undefined }), c: async (c) => ({ summary: String('in' in c) }) }
  const final = await runJob(chainJob(), steps, ctx, {})
  assert.equal(final.stages[1].summary, '1')
  assert.equal(final.stages[2].summary, 'false')
})
