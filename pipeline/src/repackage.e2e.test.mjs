// Packaging a Title again from the file kept for it, end to end with the real stages and real ffmpeg: a new upload job on the
// same file replaces the same Title, and reuses the normalised intermediate. Skipped when ffmpeg is missing.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { createPipelineServer } from './server.mjs'
import { createUploadPipeline } from './steps.mjs'
import { createTitles } from './titles.mjs'

const pipeline = fileURLToPath(new URL('..', import.meta.url))
const has = (cmd) => spawnSync(cmd, ['-version'], { stdio: 'ignore' }).status === 0
const skip = has('ffmpeg') && has('ffprobe') ? false : 'ffmpeg/ffprobe not installed'

let root, fx, profile, server
before(async () => {
  if (skip) return
  root = await mkdtemp(join(tmpdir(), 'pipeline-repackage-e2e-'))
  fx = join(root, 'fx')
  execFileSync('bash', [join(pipeline, 'fixtures/generate.sh'), fx], { stdio: 'ignore' })
  profile = JSON.parse(await readFile(join(pipeline, 'profiles/default.json'), 'utf8'))
})
after(async () => {
  if (skip) return
  server?.server.close()
  server?.server.closeAllConnections()
  await rm(root, { recursive: true, force: true })
})

test('a Title is packaged again from its kept upload: the same Title is replaced and the intermediate is reused', { skip }, async () => {
  const work = join(root, 'work')
  const origin = join(root, 'origin')
  const up = createUploadPipeline({ profile, work, origin })
  // The records the Titles module joins, read from the jobs themselves: the second adapter of that seam, with no database.
  const records = {
    uploads: async () => server.manager.all().filter((j) => j.meta.outputId).map((j) => ({ id: j.id, userId: null, owner: 'me', name: j.meta.name, bytes: j.meta.bytes, sha256: j.meta.sha256, status: j.status, outputId: j.meta.outputId, at: j.createdAt, durationMs: 1, options: j.meta.options, s3: false })),
    workflowRuns: async () => [],
    benchmarkSessions: async () => [],
    uploadSnapshot: async () => undefined,
  }
  server = await createPipelineServer({ work, origin, profile, ...up, titles: createTitles({ origin, work, records }) })
  await new Promise((r) => server.server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.server.address().port}/api/pipeline`
  const job = async (id) => (await server.manager.idle(), (await fetch(`${base}/jobs/${id}`)).json())
  const stage = (j, id) => j.stages.find((s) => s.id === id)

  const res = await fetch(`${base}/uploads`, { method: 'POST', headers: { 'X-Filename': 'clean.mp4' }, body: await readFile(join(fx, 'clean.mp4')) })
  assert.equal(res.status, 202)
  const first = await job((await res.json()).id)
  assert.equal(first.status, 'success', JSON.stringify(first.stages.map((s) => [s.id, s.status, s.summary])))
  assert.equal(stage(first, 'normalise').status, 'success', 'normalised the first time')
  const published = JSON.parse(await readFile(join(origin, 'ugc-clean', 'source.json'), 'utf8'))
  assert.equal(published.uploadId, first.id)

  const detail = await (await fetch(`${base}/titles/ugc-clean`)).json()
  assert.equal(detail.kept.present, true, JSON.stringify(detail))

  const started = await fetch(`${base}/titles/ugc-clean/repackage`, { method: 'POST', body: JSON.stringify({ options: { packager: 'ffmpeg' } }) })
  assert.equal(started.status, 202, await started.clone().text())
  const second = await job((await started.json()).id)
  assert.equal(second.status, 'success', JSON.stringify(second.stages.map((s) => [s.id, s.status, s.summary])))
  assert.equal(second.meta.outputId, 'ugc-clean')
  assert.equal(second.meta.repackagedFrom, first.id)
  assert.equal(stage(second, 'normalise').status, 'cached', 'the intermediate was reused')
  for (const s of ['probe', 'validate', 'ladder', 'package', 'verify', 'publish']) assert.equal(stage(second, s).status, 'success', s)
  assert.ok(existsSync(join(origin, 'ugc-clean', 'master.m3u8')))
  const replaced = JSON.parse(await readFile(join(origin, 'ugc-clean', 'source.json'), 'utf8'))
  assert.equal(replaced.uploadId, second.id, 'the Title is now the new job\'s')
  assert.equal(replaced.sha256, published.sha256)
})
