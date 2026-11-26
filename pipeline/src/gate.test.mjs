import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { uploadStages } from '../../shared/src/upload-options.ts'
import { createHandoff } from './handoff.mjs'
import { GateError, createJobManager } from './jobs.mjs'
import { runJob } from './run.mjs'
import { awaitStage, deriveStatus, finishStage, newJob, settleGate, skipDownstream, startStage } from './stages.mjs'

const dirs = []
const dir = () => (dirs.push(mkdtempSync(join(tmpdir(), 'gate-'))), dirs.at(-1))
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

const stages = [
  { id: 'a', label: 'A', needs: [] },
  { id: 'gate', label: 'Gate', needs: ['a'], gate: true },
  { id: 'b', label: 'B', needs: ['gate'] },
  { id: 'c', label: 'C', needs: ['b'] },
]
const status = (job) => Object.fromEntries(job.stages.map((s) => [s.id, s.status]))
const fresh = () => newJob({ id: 'a1b2c3d4', meta: {}, now: 0, stages })

// --- the transitions ----------------------------------------------------------------------------------------------

test('a gate stage is marked as one in the snapshot', () => {
  assert.equal(fresh().stages.find((s) => s.id === 'gate').gate, true)
  assert.ok(!('gate' in fresh().stages[0]))
})

test('a waiting gate makes the job awaiting, not running and not finished', () => {
  let job = finishStage(startStage(fresh(), 'a', 1), 'a', {}, 2)
  job = awaitStage(startStage(job, 'gate', 3), 'gate', { summary: 'listed', result: { files: 3 } }, 4)
  assert.equal(job.status, 'awaiting')
  const g = job.stages.find((s) => s.id === 'gate')
  assert.deepEqual([g.status, g.summary, g.endedAt, g.startedAt], ['awaiting', 'listed', null, 3])
  assert.deepEqual(g.result, { files: 3 })
})

test('confirming a gate makes it a success and lets what needs it run', () => {
  let job = awaitStage(finishStage(startStage(fresh(), 'a', 1), 'a', {}, 2), 'gate', { summary: 's' }, 3)
  job = settleGate(job, 'gate', { confirm: true, summary: 'confirmed by admin', result: { decision: 'confirmed' } }, 5)
  assert.equal(job.stages.find((s) => s.id === 'gate').status, 'success')
  assert.equal(job.status, 'running')
})

test('declining a gate skips everything that needs it, and the job counts as finished, not failed', () => {
  let job = awaitStage(finishStage(startStage(fresh(), 'a', 1), 'a', {}, 2), 'gate', {}, 3)
  job = settleGate(job, 'gate', { confirm: false, summary: 'declined', result: { decision: 'declined' } }, 5)
  assert.deepEqual(status(job), { a: 'success', gate: 'declined', b: 'skipped', c: 'skipped' })
  assert.equal(job.status, 'success')
})

test('a failure is still a failure, and a skipped stage after it does not make the job a success', () => {
  let job = startStage(fresh(), 'a', 1)
  job = skipDownstream(finishStage(job, 'a', { status: 'failed' }, 2), 3)
  assert.equal(job.status, 'failed')
  assert.equal(deriveStatus({ stages: [{ status: 'running' }, { status: 'queued' }] }), 'running')
  assert.equal(deriveStatus({ stages: [{ status: 'awaiting' }, { status: 'queued' }] }), 'awaiting')
  assert.equal(deriveStatus({ stages: [{ status: 'awaiting' }, { status: 'running' }] }), 'running', 'a stage still running outranks a waiting one')
})

// --- the runner ---------------------------------------------------------------------------------------------------

test('a step that returns awaiting stops the job there, and running it again after the answer carries on with what was produced', async () => {
  const handoff = createHandoff({ stages, outputs: { a: ['x'] }, reads: { b: { a: ['x'] } } })
  const produced = {}
  const ran = []
  const steps = {
    a: async () => (ran.push('a'), { out: { x: 41 } }),
    gate: async () => (ran.push('gate'), { status: 'awaiting', summary: 'listed', result: { files: 2 } }),
    b: async (ctx) => (ran.push('b'), { summary: String(ctx.in.a.x + 1) }),
    c: async () => (ran.push('c'), {}),
  }
  const first = await runJob(fresh(), steps, {}, { handoff, produced })
  assert.deepEqual(ran, ['a', 'gate'])
  assert.equal(first.status, 'awaiting')
  assert.deepEqual(status(first), { a: 'success', gate: 'awaiting', b: 'queued', c: 'queued' })

  const settled = settleGate(first, 'gate', { confirm: true, summary: 'ok' }, 10)
  const final = await runJob(settled, steps, {}, { handoff, produced })
  assert.deepEqual(ran, ['a', 'gate', 'b', 'c'], 'the gate step does not run again')
  assert.equal(final.status, 'success')
  assert.equal(final.stages.find((s) => s.id === 'b').summary, '42', 'b read what a handed on before the gate')
})

// --- the job manager ----------------------------------------------------------------------------------------------

const quick = (summary = 'ok', out) => async () => ({ summary, ...(out && { out }) })
const upload = { startedAt: 0, endedAt: 1, summary: 'received', result: {} }

function s3Steps(log = []) {
  return {
    probe: async () => (log.push('probe'), { out: { info: {} } }),
    validate: async () => ({ out: { verdict: {} } }),
    normalise: async () => ({ out: { mezzanine: '/m', fps: 30 } }),
    ladder: async () => ({ out: { ladder: {} } }),
    package: quick(), verify: quick(),
    publish: async () => (log.push('publish'), { summary: 'published', out: { id: 'ugc-clip' } }),
    's3-review': async () => (log.push('review'), { status: 'awaiting', summary: 'would upload 5 files', result: { files: 5 } }),
    's3-upload': async (ctx) => (log.push(`upload ${ctx.in.publish.id}`), { summary: 'uploaded' }),
    's3-index': async () => (log.push('index'), { summary: 'indexed' }),
  }
}
// The tables for the biggest graph, cut down to the one a job has (as the real `uploadHandoff` does by declaring nothing for S3).
const tables = (graph) => full.restrictTo(graph)
const full = createHandoff({
  stages: uploadStages({ publishToS3: true }),
  outputs: { probe: ['info'], validate: ['verdict'], normalise: ['mezzanine', 'fps'], ladder: ['ladder'], publish: ['id'] },
  reads: { validate: { probe: ['info'] }, normalise: { probe: ['info'], validate: ['verdict'] }, ladder: { probe: ['info'], normalise: ['mezzanine', 'fps'] }, package: { probe: ['info'], normalise: ['mezzanine'], ladder: ['ladder'] }, 's3-upload': { publish: ['id'] } },
})
const manager = (steps, over = {}) => createJobManager({ work: dir(), steps, handoffFor: tables, ...over })
const withS3 = { options: { packager: 'default', publishToS3: true } }

test('a job that asked for S3 stops at the review with its listing, after the local publish', async () => {
  const log = []
  const m = await manager(s3Steps(log))
  const job = m.create({ id: 'a1b2c3d4', meta: { ...withS3 }, upload })
  await m.idle()
  const now = m.get(job.id)
  assert.equal(now.status, 'awaiting')
  assert.deepEqual(log, ['probe', 'publish', 'review'])
  assert.deepEqual(now.stages.find((s) => s.id === 's3-review').result, { files: 5 })
  assert.equal(now.stages.find((s) => s.id === 's3-upload').status, 'queued')
})

test('a waiting job does not hold the queue: another upload runs to the end while it waits', async () => {
  const m = await manager(s3Steps())
  m.create({ id: 'a1b2c3d4', meta: { ...withS3 }, upload })
  await m.idle()
  const other = m.create({ id: 'b1b2c3d4', meta: {}, upload })
  await m.idle()
  assert.equal(m.get(other.id).status, 'success')
  assert.equal(m.get('a1b2c3d4').status, 'awaiting')
})

test('confirming carries on from the gate, with what the earlier stages handed on, and the job succeeds', async () => {
  const log = []
  const m = await manager(s3Steps(log))
  m.create({ id: 'a1b2c3d4', meta: { ...withS3 }, upload })
  await m.idle()
  const settled = m.resolveGate('a1b2c3d4', { confirm: true, by: 'admin' })
  assert.equal(settled.stages.find((s) => s.id === 's3-review').summary, 'confirmed by admin')
  assert.equal(settled.stages.find((s) => s.id === 's3-review').result.by, 'admin')
  assert.equal(settled.stages.find((s) => s.id === 's3-review').result.files, 5, 'the listing is kept')
  await m.idle()
  assert.deepEqual(log, ['probe', 'publish', 'review', 'upload ugc-clip', 'index'], 'the upload read the id the publish stage handed on before the wait')
  assert.equal(m.get('a1b2c3d4').status, 'success')
})

test('declining ends the job without the S3 stages, and it is still a success: the local Title is published', async () => {
  const log = []
  const m = await manager(s3Steps(log))
  m.create({ id: 'a1b2c3d4', meta: { ...withS3 }, upload })
  await m.idle()
  m.resolveGate('a1b2c3d4', { confirm: false, by: 'admin' })
  await m.idle()
  const job = m.get('a1b2c3d4')
  assert.deepEqual(status(job), { upload: 'success', probe: 'success', validate: 'success', normalise: 'success', ladder: 'success', package: 'success', verify: 'success', publish: 'success', 's3-review': 'declined', 's3-upload': 'skipped', 's3-index': 'skipped' })
  assert.equal(job.status, 'success')
  assert.ok(!log.includes('index'))
})

test('a job can be answered once, and only while it waits', async () => {
  const m = await manager(s3Steps())
  m.create({ id: 'a1b2c3d4', meta: { ...withS3 }, upload })
  const plain = m.create({ id: 'b1b2c3d4', meta: {}, upload })
  await m.idle()
  m.resolveGate('a1b2c3d4', { confirm: true })
  assert.throws(() => m.resolveGate('a1b2c3d4', { confirm: true }), (e) => e instanceof GateError && e.status === 409 && /not waiting/.test(e.message))
  assert.throws(() => m.resolveGate('a1b2c3d4', { confirm: false }), GateError)
  assert.throws(() => m.resolveGate(plain.id, { confirm: true }), (e) => e instanceof GateError && e.status === 409)
  assert.throws(() => m.resolveGate('ffffffff', { confirm: true }), (e) => e instanceof GateError && e.status === 404)
  await m.idle()
})

test('the packaging context is made once per job, not again after the wait', async () => {
  let made = 0
  const m = await manager(s3Steps(), { context: async () => (made++, { packaging: { packager: 'ffmpeg' } }) })
  m.create({ id: 'a1b2c3d4', meta: { ...withS3 }, upload })
  await m.idle()
  m.resolveGate('a1b2c3d4', { confirm: true })
  await m.idle()
  assert.equal(made, 1)
})

test('a job with no S3 option has no gate and runs straight through', async () => {
  const m = await manager(s3Steps())
  const job = m.create({ id: 'a1b2c3d4', meta: {}, upload })
  await m.idle()
  assert.equal(m.get(job.id).status, 'success')
  assert.equal(m.get(job.id).stages.length, uploadStages().length)
})

test('a restart fails a job that was waiting, saying it was interrupted, and nothing can answer it', async () => {
  const work = dir()
  const first = await createJobManager({ work, steps: s3Steps(), handoffFor: tables })
  first.create({ id: 'a1b2c3d4', meta: { ...withS3 }, upload })
  await first.idle()
  await new Promise((r) => setTimeout(r, 30)) // the snapshot lands on disk
  const second = await createJobManager({ work, steps: s3Steps(), handoffFor: tables })
  const job = second.get('a1b2c3d4')
  assert.equal(job.status, 'failed')
  const gate = job.stages.find((s) => s.id === 's3-review')
  assert.equal(gate.status, 'failed')
  assert.equal(gate.result.code, 'E_INTERRUPTED')
  assert.equal(job.stages.find((s) => s.id === 'publish').status, 'success', 'the local publish stays')
  assert.throws(() => second.resolveGate('a1b2c3d4', { confirm: true }), GateError)
})

test('a job whose context or tables cannot be made fails at its first stage instead of staying queued', async () => {
  const broken = await manager(s3Steps(), { context: async () => { throw new Error('packaging settings exploded') } })
  const job = broken.create({ id: 'a1b2c3d4', meta: {}, upload })
  await broken.idle()
  const done = broken.get(job.id)
  assert.equal(done.status, 'failed')
  assert.match(done.stages.find((s) => s.id === 'probe').summary, /packaging settings exploded/)
  assert.equal(done.stages.find((s) => s.id === 'probe').result.code, 'E_INTERNAL')

  const bad = await manager(s3Steps(), { handoffFor: () => { throw new Error('tables do not fit') } })
  const j2 = bad.create({ id: 'b1b2c3d4', meta: {}, upload })
  await bad.idle()
  assert.equal(bad.get(j2.id).status, 'failed')
})
