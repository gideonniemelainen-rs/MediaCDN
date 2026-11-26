// Pins the shape of every stage's `result` for real uploads: the Upload page, the history database and per-upload analysis
// read these, so moving how stages hand data to each other (handoff.mjs) must not change them. It records keys and types, not
// values (timings and sizes vary). The golden file is golden/result-shapes.json; regenerate it on purpose with UPDATE_GOLDEN=1.
// Skipped when ffmpeg is missing.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import * as stepsModule from './steps.mjs'
import { createPipelineServer } from './server.mjs'

const { createSteps } = stepsModule

const pipeline = fileURLToPath(new URL('..', import.meta.url))
const GOLDEN = fileURLToPath(new URL('./golden/result-shapes.json', import.meta.url))
const has = (cmd) => spawnSync(cmd, ['-version'], { stdio: 'ignore' }).status === 0
const skip = has('ffmpeg') && has('ffprobe') ? false : 'ffmpeg/ffprobe not installed'

/** The structure of a value: keys sorted, primitives by type, arrays by their first element (empty is []). */
export function shapeOf(value) {
  if (value === null) return 'null'
  if (Array.isArray(value)) return value.length ? [shapeOf(value[0])] : []
  if (typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((k) => [k, shapeOf(value[k])]))
  return typeof value
}

let root, fx, base, manager, server

before(async () => {
  if (skip) return
  root = await mkdtemp(join(tmpdir(), 'pipeline-golden-'))
  fx = join(root, 'fx')
  const origin = join(root, 'origin')
  execFileSync('bash', [join(pipeline, 'fixtures/generate.sh'), fx], { stdio: 'ignore' })
  const profile = JSON.parse(await readFile(join(pipeline, 'profiles/default.json'), 'utf8'))
  const work = join(root, 'work')
  ;({ server, manager } = await createPipelineServer({ work, origin, profile, steps: createSteps({ profile, work, origin }), handoff: stepsModule.UPLOAD_HANDOFF }))
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${server.address().port}/api/pipeline`
})

after(async () => {
  if (skip) return
  server.close()
  server.closeAllConnections()
  await rm(root, { recursive: true, force: true })
})

async function run(file) {
  const body = await readFile(join(fx, file))
  const res = await fetch(`${base}/uploads`, { method: 'POST', headers: { 'X-Filename': encodeURIComponent(file) }, body })
  assert.equal(res.status, 202)
  const { id } = await res.json()
  await manager.idle()
  return (await fetch(`${base}/jobs/${id}`)).json()
}

/** Every stage's status and the shape of its result. */
const shapes = (job) => Object.fromEntries(job.stages.map((s) => [s.id, { status: s.status, result: shapeOf(s.result) }]))

test('the shape of every stage\'s result has not changed', { skip }, async () => {
  const observed = {
    'clean.mp4': shapes(await run('clean.mp4')),
    'screen-silent.mp4': shapes(await run('screen-silent.mp4')),
    // the same file again: normalise is a cache hit, and must still say what it decided
    'clean.mp4 again': shapes(await run('clean.mp4')),
    // the two ways an upload is refused: at validate (a verdict) and at probe (nothing readable)
    'audio-only.m4a': shapes(await run('audio-only.m4a')),
    'truncated.mp4': shapes(await run('truncated.mp4')),
  }
  if (process.env.UPDATE_GOLDEN) {
    await writeFile(GOLDEN, JSON.stringify(observed, null, 2) + '\n')
    return
  }
  const golden = JSON.parse(await readFile(GOLDEN, 'utf8'))
  assert.deepEqual(observed, golden)
})
