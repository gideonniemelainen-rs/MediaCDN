import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { LADDER_CRF } from '../../shared/src/ladder.ts'
import { encodeUploadOptions, uploadStages } from '../../shared/src/upload-options.ts'
import { createRateLimiter } from './auth.mjs'
import { createSessions } from './db/sessions.mjs'
import { SKIP, openTestDb } from './db/testing.mjs'
import { createUsers, seedAdmin } from './db/users.mjs'
import { createPipelineServer } from './server.mjs'
import { createUploadPipeline, uploadHandoff } from './steps.mjs'

const cleanup = []
after(() => Promise.all(cleanup.map((f) => f())))

const quick = (summary) => async () => ({ summary })
// Stub stages that hand on what the real ones declare, so the hand-off checks hold them to the same tables.
const stubSteps = (over = {}) => ({
  probe: async () => ({ out: { info: { video: { displayHeight: 720 } } } }),
  validate: async () => ({ out: { verdict: {} } }),
  normalise: async () => ({ out: { mezzanine: '/m.mkv', fps: 30 } }),
  ladder: async () => ({ out: { ladder: { rungs: [], crf: null } } }),
  package: quick('packaged'), verify: quick('verified'), publish: quick('published'),
  's3-review': quick('reviewed'), 's3-upload': quick('uploaded'), 's3-index': quick('indexed'),
  ...over,
})
const FOUND = (over = {}) => ({
  packagers: { ffmpeg: { available: true }, shaka: { available: true } },
  s3: { available: true, bucket: 'my-bucket', profile: 'p' },
  ...over,
})

async function start({ capabilities, getPackaging = async () => ({}), steps = stubSteps(), auth } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'pipeline-options-'))
  const pipeline = createUploadPipeline({ profile: { name: 't', limits: {}, normalise: {} }, work: join(root, 'work'), origin: join(root, 'origin'), packager: 'ffmpeg', getPackaging, warn: () => {} })
  const seen = []
  const { server, manager } = await createPipelineServer({
    work: join(root, 'work'), origin: join(root, 'origin'), profile: { limits: { maxFileBytes: 1000 } },
    steps: { ...steps, probe: async (ctx, h) => (seen.push(ctx.packaging), steps.probe(ctx, h)) },
    handoff: pipeline.handoff, handoffFor: pipeline.handoffFor, context: pipeline.context, ...(capabilities && { capabilities }), ...(auth && { auth }),
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  cleanup.push(async () => { server.close(); server.closeAllConnections(); await rm(root, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${server.address().port}/api/pipeline`
  const upload = (options, headers = {}) =>
    fetch(`${base}/uploads`, { method: 'POST', headers: { 'X-Filename': 'clip.mov', ...(options !== undefined && { 'X-Upload-Options': typeof options === 'string' ? options : encodeUploadOptions(options) }), ...headers }, body: 'x'.repeat(100) })
  const job = async (id) => (await manager.idle(), (await fetch(`${base}/jobs/${id}`, { headers: headers0 })).json())
  const headers0 = {}
  return { base, upload, job, seen, manager }
}

test('no options is an upload as it always was: the setting decides the packager and the graph has no S3 stages', async () => {
  const t = await start({ getPackaging: async () => ({ packager: 'ffmpeg' }) })
  const res = await t.upload(undefined)
  assert.equal(res.status, 202)
  const job = await t.job((await res.json()).id)
  assert.deepEqual(job.meta.options, { packager: 'default', publishToS3: false })
  assert.deepEqual(job.stages.map((s) => s.id), ['upload', 'probe', 'validate', 'normalise', 'ladder', 'package', 'verify', 'publish'])
  assert.equal(job.status, 'success')
  assert.equal(t.seen[0].packager, 'ffmpeg')
})

test('the upload\'s own packager wins over the setting, and the setting still decides when it says default', async () => {
  const t = await start({ getPackaging: async () => ({ packager: 'ffmpeg', ladderCrf: 25, image: 'x/y:1' }) })
  const { id } = await (await t.upload({ packager: 'shaka', publishToS3: false })).json()
  const job = await t.job(id)
  assert.equal(job.meta.options.packager, 'shaka')
  assert.deepEqual(t.seen[0], { packager: 'shaka', image: 'x/y:1', ladderCrf: 25 }, 'only the packager is the upload\'s; the rest is the setting\'s')
  const t2 = await start({ getPackaging: async () => ({ packager: 'shaka' }) })
  await t2.job((await (await t2.upload({ packager: 'default', publishToS3: false })).json()).id)
  assert.equal(t2.seen[0].packager, 'shaka')
  const t3 = await start({ getPackaging: async () => ({ packager: 'shaka' }) })
  await t3.job((await (await t3.upload({ packager: 'ffmpeg', publishToS3: false })).json()).id)
  assert.equal(t3.seen[0].packager, 'ffmpeg', 'an upload can choose the plain packager when the setting says shaka')
  assert.equal(t3.seen[0].ladderCrf, LADDER_CRF)
})

test('asking for S3 gives the job the S3 stages after publish, drawn in the same order the page draws them', async () => {
  const t = await start()
  const { id } = await (await t.upload({ packager: 'default', publishToS3: true })).json()
  const job = await t.job(id)
  assert.deepEqual(job.stages.map((s) => s.id).slice(7), ['publish', 's3-review', 's3-upload', 's3-index'])
  assert.equal(job.status, 'success')
  assert.deepEqual(job.stages.find((s) => s.id === 's3-review').needs, ['publish'])
})

test('a refused option costs no upload: the answer is a 400 with the field, and no job exists', async () => {
  const t = await start()
  for (const [options, field] of [[{ packager: 'docker', publishToS3: false }, 'packager'], [{ packager: 'default', publishToS3: 'yes' }, 'publishToS3'], ['{"bucket":"x"}', 'bucket']]) {
    const res = await t.upload(options)
    assert.equal(res.status, 400)
    const body = await res.json()
    assert.equal(body.error, 'invalid upload options')
    assert.ok(field in body.errors, field)
  }
  assert.equal((await t.upload('not json')).status, 400)
  assert.equal((await t.upload('x'.repeat(400))).status, 400)
  assert.deepEqual(t.manager.list(), [])
})

test('when the machine cannot do it the answer says why, before any upload', async () => {
  const caps = (over) => ({ probe: async () => FOUND(over) })
  const noShaka = await start({ capabilities: caps({ packagers: { ffmpeg: { available: true }, shaka: { available: false, reason: 'Docker was not found' } } }) })
  const res = await noShaka.upload({ packager: 'shaka', publishToS3: false })
  assert.equal(res.status, 400)
  assert.deepEqual(await res.json(), { error: 'cannot use the shaka packager: Docker was not found', errors: { packager: 'Docker was not found' } })
  assert.equal((await noShaka.upload({ packager: 'ffmpeg', publishToS3: false })).status, 202, 'the other packager is unaffected')

  const noS3 = await start({ capabilities: caps({ s3: { available: false, reason: 'no bucket is configured on the server (set S3_BUCKET)' } }) })
  const s3 = await noS3.upload({ packager: 'default', publishToS3: true })
  assert.equal(s3.status, 400)
  assert.match((await s3.json()).error, /S3 publishing is not available: no bucket/)
  assert.equal((await noS3.upload({ packager: 'default', publishToS3: false })).status, 202)
})

test('a setting that says shaka is held to the same check when the upload says default', async () => {
  const t = await start({ getPackaging: async () => ({ packager: 'shaka' }), capabilities: { probe: async () => FOUND({ packagers: { ffmpeg: { available: true }, shaka: { available: false, reason: 'the worker image is missing' } } }) } })
  assert.equal((await t.upload({ packager: 'default', publishToS3: false })).status, 400)
  assert.equal((await t.upload({ packager: 'ffmpeg', publishToS3: false })).status, 202)
})

test('the base tables fit a graph with the S3 stages, and a stage that declares nothing hands on nothing', () => {
  const h = uploadHandoff(uploadStages({ publishToS3: true }))
  assert.doesNotThrow(() => h.checkOutput('s3-review', undefined))
  assert.throws(() => h.checkOutput('s3-review', { files: 3 }), /declares no outputs/)
  assert.deepEqual(h.outputs.normalise, ['mezzanine', 'fps'])
})

// --- who may ask for S3 ---------------------------------------------------------------------------------------------

const db = await openTestDb()
describe('S3 is for admins', { skip: !db && SKIP }, () => {
  // Servers first, then the database they use: closing the schema under a running server leaves the process waiting.
  after(async () => {
    await Promise.all(cleanup.splice(0).map((f) => f()))
    await db?.close()
  })
  test('an admin can ask for it; anyone else is refused, and may still choose a packager', async () => {
    const users = createUsers(db.pool)
    await db.pool.query('TRUNCATE users CASCADE')
    await seedAdmin(users)
    await users.create({ username: 'bob', password: 'a-long-enough-password', role: 'user' })
    const auth = { users, sessions: createSessions(db.pool), limiter: createRateLimiter({ limit: 50 }), dbStatus: async () => null }
    const t = await start({ auth })
    const login = async (username, password) => {
      const res = await fetch(`${t.base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })
      return { Cookie: `sid=${/sid=([^;]+)/.exec(res.headers.get('set-cookie'))[1]}` }
    }
    const admin = await login('admin', 'admin')
    const bob = await login('bob', 'a-long-enough-password')
    const refused = await t.upload({ packager: 'default', publishToS3: true }, bob)
    assert.equal(refused.status, 400)
    assert.deepEqual((await refused.json()).errors, { publishToS3: 'only an admin can publish to S3' })
    assert.equal((await t.upload({ packager: 'shaka', publishToS3: false }, bob)).status, 202)
    assert.equal((await t.upload({ packager: 'default', publishToS3: true }, admin)).status, 202)
    await t.manager.idle()
  })
})
