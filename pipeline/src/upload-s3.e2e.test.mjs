// An upload that asks for S3, end to end with the real stages and real ffmpeg: it packages and publishes locally, stops at the
// review with what would be uploaded, and writes to the bucket only after a Confirm. The AWS CLI is a stand-in that records every
// call, so nothing leaves the machine. Skipped when ffmpeg is missing.
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { encodeUploadOptions } from '../../shared/src/upload-options.ts'
import { createPipelineServer } from './server.mjs'
import { createUploadPipeline } from './steps.mjs'
import { installFakeAws, s3Root } from './testing/fake-aws.mjs'

const pipeline = fileURLToPath(new URL('..', import.meta.url))
const has = (cmd) => spawnSync(cmd, ['-version'], { stdio: 'ignore' }).status === 0
const skip = has('ffmpeg') && has('ffprobe') ? false : 'ffmpeg/ffprobe not installed'

let root, fx, profile
const servers = []

before(async () => {
  if (skip) return
  root = await mkdtemp(join(tmpdir(), 'pipeline-upload-s3-'))
  fx = join(root, 'fx')
  execFileSync('bash', [join(pipeline, 'fixtures/generate.sh'), fx], { stdio: 'ignore' })
  profile = JSON.parse(await readFile(join(pipeline, 'profiles/default.json'), 'utf8'))
})
after(async () => {
  if (skip) return
  for (const s of servers) {
    s.server.close()
    s.server.closeAllConnections()
  }
  await rm(root, { recursive: true, force: true })
})

async function start(awsEnv = {}, extra = {}) {
  const dir = await mkdtemp(join(root, 'run-'))
  const aws = installFakeAws(dir)
  const s3r = s3Root(dir)
  const origin = join(s3r, 'origin') // the S3 scripts read the Title from <root>/origin/<id>
  const work = join(dir, 'work')
  const up = createUploadPipeline({ profile, work, origin, s3: { bucket: 'my-bucket', root: s3r, env: { ...aws.env, ...awsEnv }, hostEnv: { HOME: '/home/someone' } }, ...extra })
  const found = { packagers: { ffmpeg: { available: true }, shaka: { available: true } }, s3: { available: true, bucket: 'my-bucket' } }
  const s = await createPipelineServer({ work, origin, profile, ...up, capabilities: { probe: async () => found } })
  servers.push(s)
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${s.server.address().port}/api/pipeline`
  const upload = async (file, options) => {
    const res = await fetch(`${base}/uploads`, { method: 'POST', headers: { 'X-Filename': encodeURIComponent(file), 'X-Upload-Options': encodeUploadOptions(options) }, body: await readFile(join(fx, file)) })
    assert.equal(res.status, 202, await res.clone().text())
    return (await res.json()).id
  }
  const job = async (id) => (await s.manager.idle(), (await fetch(`${base}/jobs/${id}`)).json())
  return { base, origin, upload, job, aws, manager: s.manager, answer: (id, what) => fetch(`${base}/jobs/${id}/${what}`, { method: 'POST' }) }
}
const stage = (job, id) => job.stages.find((s) => s.id === id)
const writes = (calls) => calls.filter((c) => (c.args[0] === 's3' && c.args[1] === 'sync' && !c.args.includes('--dryrun')) || (c.args[0] === 's3' && c.args[1] === 'cp'))

test('it packages and publishes locally, then waits at the review with what would be uploaded, and has written nothing', { skip }, async () => {
  const t = await start()
  const id = await t.upload('clean.mp4', { packager: 'ffmpeg', publishToS3: true })
  const job = await t.job(id)
  assert.equal(job.status, 'awaiting', JSON.stringify(job.stages.map((s) => [s.id, s.status, s.summary])))
  for (const s of ['probe', 'validate', 'normalise', 'ladder', 'package', 'verify', 'publish']) assert.equal(stage(job, s).status, 'success', s)
  assert.ok(existsSync(join(t.origin, 'ugc-clean', 'master.m3u8')), 'the Title is published locally already')
  const review = stage(job, 's3-review')
  assert.equal(review.status, 'awaiting')
  assert.equal(review.result.bucket, 'my-bucket')
  assert.equal(review.result.destination, 's3://my-bucket/media/ugc-clean/')
  assert.ok(review.result.files > 0, 'it counted the files a sync would copy')
  assert.equal(review.result.exists, true)
  assert.match(review.summary, /would upload \d+ files .* to s3:\/\/my-bucket\/media\/ugc-clean\/\. It is already in the bucket/)
  assert.deepEqual(writes(t.aws.calls()), [], 'the bucket has not been written to')
  assert.ok(t.aws.calls().length > 0 && t.aws.calls().every((c) => !c.hasKey), 'the AWS CLI was asked, with no access keys')
  assert.deepEqual(['s3-upload', 's3-index'].map((s) => stage(job, s).status), ['queued', 'queued'])
})

test('a title that is not in the bucket yet says so, without the replacing warning', { skip }, async () => {
  const t = await start({ AWS_EMPTY: '1' })
  const job = await t.job(await t.upload('clean.mp4', { packager: 'ffmpeg', publishToS3: true }))
  assert.equal(stage(job, 's3-review').result.exists, false)
  assert.doesNotMatch(stage(job, 's3-review').summary, /already in the bucket/)
})

test('confirming uploads segments, then manifests, then the index, and the job succeeds', { skip }, async () => {
  const t = await start()
  const id = await t.upload('clean.mp4', { packager: 'ffmpeg', publishToS3: true })
  await t.job(id)
  assert.equal((await t.answer(id, 'confirm')).status, 200)
  const done = await t.job(id)
  assert.equal(done.status, 'success', JSON.stringify(done.stages.map((s) => [s.id, s.status, s.summary])))
  assert.equal(stage(done, 's3-review').result.decision, 'confirmed')
  assert.match(stage(done, 's3-upload').summary, /uploaded \d+ files to s3:\/\/my-bucket\/media\/ugc-clean\//)
  const w = writes(t.aws.calls())
  assert.deepEqual(w.map((c) => (c.args[1] === 'sync' ? c.args[c.args.indexOf('--include') + 1] : 'cp')), ['*.m4s', '*.m3u8', '*.mpd', 'cp'])
  assert.ok(w.at(-1).args.includes('s3://my-bucket/media/index.json'))
  assert.ok(w.every((c) => c.profile === 'mediacdn-uploader' && !c.hasKey))
})

test('declining leaves the bucket untouched and the local Title published', { skip }, async () => {
  const t = await start()
  const id = await t.upload('clean.mp4', { packager: 'ffmpeg', publishToS3: true })
  await t.job(id)
  assert.equal((await t.answer(id, 'decline')).status, 200)
  const done = await t.job(id)
  assert.equal(done.status, 'success')
  assert.equal(stage(done, 's3-review').status, 'declined')
  assert.deepEqual(['s3-upload', 's3-index'].map((s) => stage(done, s).status), ['skipped', 'skipped'])
  assert.deepEqual(writes(t.aws.calls()), [])
  assert.ok(existsSync(join(t.origin, 'ugc-clean', 'master.m3u8')))
})

test('an upload without the S3 option never touches the AWS CLI', { skip }, async () => {
  const t = await start()
  const done = await t.job(await t.upload('clean.mp4', { packager: 'ffmpeg', publishToS3: false }))
  assert.equal(done.status, 'success')
  assert.equal(done.stages.length, 8)
  assert.deepEqual(t.aws.calls(), [])
})

test('a server with no bucket fails the S3 stage with a clear reason instead of guessing', { skip }, async () => {
  const dir = await mkdtemp(join(root, 'nobucket-'))
  const origin = join(dir, 'origin')
  const work = join(dir, 'work')
  const up = createUploadPipeline({ profile, work, origin })
  const s = await createPipelineServer({ work, origin, profile, ...up })
  servers.push(s)
  await new Promise((r) => s.server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${s.server.address().port}/api/pipeline`
  const res = await fetch(`${base}/uploads`, { method: 'POST', headers: { 'X-Filename': 'clean.mp4', 'X-Upload-Options': encodeUploadOptions({ packager: 'ffmpeg', publishToS3: true }) }, body: await readFile(join(fx, 'clean.mp4')) })
  const { id } = await res.json()
  await s.manager.idle()
  const job = await (await fetch(`${base}/jobs/${id}`)).json()
  assert.equal(job.status, 'failed')
  assert.equal(stage(job, 's3-review').result.code, 'E_S3_NOT_CONFIGURED')
  assert.equal(stage(job, 'publish').status, 'success', 'the local publish stands')
})

test('the bucket in Settings → Publishing is the one an upload is published to, over the environment\'s', { skip }, async () => {
  const t = await start({}, { getPublishing: async () => ({ s3Bucket: 'settings-bucket' }) })
  const id = await t.upload('clean.mp4', { packager: 'ffmpeg', publishToS3: true })
  const job = await t.job(id)
  assert.equal(stage(job, 's3-review').result.bucket, 'settings-bucket')
  assert.equal(stage(job, 's3-review').result.destination, 's3://settings-bucket/media/ugc-clean/')
  assert.equal((await t.answer(id, 'confirm')).status, 200)
  await t.job(id)
  assert.ok(writes(t.aws.calls()).some((c) => c.args.includes('s3://settings-bucket/media/index.json')))
  assert.ok(!t.aws.calls().some((c) => c.args.some((a) => String(a).includes('my-bucket'))), 'the environment\'s bucket was not used')
})
