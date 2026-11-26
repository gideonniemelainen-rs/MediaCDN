import assert from 'node:assert/strict'
import { test } from 'node:test'
import { LADDER_CRF, selectRungs } from '../../shared/src/ladder.ts'
import { HandoffError } from './handoff.mjs'
import { UPLOAD_HANDOFF, createSteps, createUploadPipeline } from './steps.mjs'

const profile = { name: 'test', limits: {}, normalise: {} }
const info = { duration: 30, video: { displayWidth: 1280, displayHeight: 720 } }
const h = { progress() {}, log: (l) => h.lines.push(l), lines: [] }

// A stage is given exactly what UPLOAD_HANDOFF says it reads, from the outputs the stages before it would have handed on,
// so these tests cannot pass on an input the real pipeline would not provide.
const produced = (over = {}) => ({ probe: { info }, normalise: { mezzanine: '/m.mkv', fps: 30 }, ...over })
const ctxFor = (stage, packaging, over = {}) => ({ meta: { uploadId: 'u1' }, packaging, in: UPLOAD_HANDOFF.inputsFor(stage, produced(over)) })
const packaging = (over = {}) => ({ packager: 'ffmpeg', image: 'img:1', ladderCrf: LADDER_CRF, ...over })
const ladder = (opts, p, over) => createSteps({ profile, work: '/w', origin: '/o', ...opts }).ladder(ctxFor('ladder', p, over), h)

test('the ffmpeg packager gets the fixed ladder, and says why', async () => {
  const r = await ladder({ measure: async () => assert.fail('must not probe') }, packaging())
  assert.deepEqual(r.result.rungs, selectRungs(720))
  assert.equal(r.result.fixed, true)
  assert.match(r.summary, /fixed ladder \(the ffmpeg packager uses a fixed table\)/)
  assert.deepEqual(r.out, { ladder: { rungs: selectRungs(720), crf: null } }, 'no constant quality is passed to it')
})

test('a failed probe falls back to the fixed ladder instead of failing the upload', async () => {
  h.lines.length = 0
  const r = await ladder({ measure: async () => { throw new Error('ffmpeg exploded') } }, packaging({ packager: 'shaka' }))
  assert.equal(r.result.fixed, true)
  assert.equal(r.result.reason, 'complexity probe failed')
  assert.ok(h.lines.some((l) => /ffmpeg exploded/.test(l)), 'the reason is in the stage log')
  assert.deepEqual(r.out.ladder.rungs, selectRungs(720))
})

const planMeasure = async () => ({ measured: [{ height: 240, kbps: 260 }, { height: 360, kbps: 538 }, { height: 480, kbps: 850 }, { height: 720, kbps: 1360 }], windows: [], seconds: 1 })

test('a measurement becomes the ladder the package stage will use', async () => {
  const measure = async (o) => {
    assert.deepEqual(o.heights, [240, 360, 480, 720])
    assert.equal(o.crf, LADDER_CRF)
    assert.equal(o.gop, 120, '30 fps, 4 s segments')
    assert.equal(o.mezzanine, '/m.mkv')
    return planMeasure()
  }
  const r = await ladder({ measure }, packaging({ packager: 'shaka' }))
  assert.equal(r.result.fixed, false)
  assert.equal(r.result.class, 'film')
  assert.deepEqual(r.out, { ladder: { rungs: r.result.rungs, crf: LADDER_CRF } })
  assert.equal(r.summary, '4 rungs, 260–1360 kbps · film content')
})

test('the stored quality reaches the measurement and the ladder it hands on', async () => {
  let crf
  const r = await ladder({ measure: async (o) => ((crf = o.crf), planMeasure()) }, packaging({ packager: 'shaka', ladderCrf: 25 }))
  assert.equal(crf, 25)
  assert.equal(r.out.ladder.crf, 25)
})

test('a stage reads only what it declared: the ladder stage cannot see the verdict', async () => {
  const c = ctxFor('ladder', packaging(), { validate: { verdict: {} } })
  assert.throws(() => c.in.validate, (e) => e instanceof HandoffError && /ladder reads validate, which it did not declare/.test(e.message))
})

test('a job with no packaging settings fails with a clear error, not a crash on undefined', async () => {
  await assert.rejects(ladder({}, undefined), (e) => e instanceof HandoffError && /no packaging settings/.test(e.message))
})

// --- the packaging settings of a job ------------------------------------------------------------------------------

const pipeline = (opts) => createUploadPipeline({ profile, work: '/w', origin: '/o', warn: () => {}, ...opts })

test('the settings chosen in the GUI reach the next job, laid over the env defaults', async () => {
  let stored = {}
  const p = pipeline({ packager: 'ffmpeg', getPackaging: async () => stored })
  assert.equal((await p.context({})).packaging.packager, 'ffmpeg')
  stored = { packager: 'shaka', ladderCrf: 25, image: 'x/y:1' }
  assert.deepEqual((await p.context({})).packaging, { packager: 'shaka', image: 'x/y:1', ladderCrf: 25 })
  stored = {}
  assert.equal((await p.context({})).packaging.packager, 'ffmpeg', 'an override removed puts the default back')
})

test('the defaults are the env values, and the image the packager default', async () => {
  const c = await pipeline({ packager: 'shaka', image: 'mine:2' }).context({})
  assert.deepEqual(c.packaging, { packager: 'shaka', image: 'mine:2', ladderCrf: LADDER_CRF })
  assert.equal((await pipeline({}).context({})).packaging.image.length > 0, true)
})

test('unusable stored values are ignored, and an unreachable store means the defaults, with a warning', async () => {
  const bad = await pipeline({ packager: 'ffmpeg', getPackaging: async () => ({ packager: 'nope', ladderCrf: 3 }) }).context({})
  assert.equal(bad.packaging.packager, 'ffmpeg')
  assert.equal(bad.packaging.ladderCrf, LADDER_CRF)

  const warnings = []
  const down = await pipeline({ packager: 'ffmpeg', getPackaging: async () => { throw new Error('db down') }, warn: (m) => warnings.push(m) }).context({})
  assert.equal(down.packaging.packager, 'ffmpeg')
  assert.match(warnings[0], /db down/)
})

test('an unknown packager in the environment is refused when the pipeline is made', () => {
  assert.throws(() => pipeline({ packager: 'shakka' }), /must be one of ffmpeg, shaka/)
})

test('the pipeline hands over its steps with the tables that hold them', () => {
  const p = pipeline({})
  assert.equal(p.handoff, UPLOAD_HANDOFF)
  assert.deepEqual(Object.keys(p.steps).sort(), ['ladder', 'normalise', 'package', 'probe', 'publish', 's3-index', 's3-review', 's3-upload', 'validate', 'verify'])
  assert.equal(typeof p.handoffFor, 'function')
})

test('the S3 bucket is the Publishing setting if there is one, else the environment\'s, else none', async () => {
  assert.equal((await pipeline({ s3: { bucket: 'from-env' } }).context({})).s3Bucket, 'from-env')
  assert.equal((await pipeline({ s3: { bucket: 'from-env' }, getPublishing: async () => ({ s3Bucket: 'from-settings' }) }).context({})).s3Bucket, 'from-settings')
  assert.equal((await pipeline({ getPublishing: async () => ({ s3Bucket: 'only-settings' }) }).context({})).s3Bucket, 'only-settings')
  assert.equal((await pipeline({}).context({})).s3Bucket, null)
  assert.equal((await pipeline({ s3: { bucket: 'from-env' }, getPublishing: async () => ({ s3Bucket: 'Not A Bucket' }) }).context({})).s3Bucket, 'from-env', 'an invalid stored value falls back')
})

test('a settings store that cannot be read means the defaults for the bucket too, with a warning', async () => {
  const warnings = []
  const c = await pipeline({ s3: { bucket: 'from-env' }, getPublishing: async () => { throw new Error('db down') }, warn: (m) => warnings.push(m) }).context({})
  assert.equal(c.s3Bucket, 'from-env')
  assert.match(warnings[0], /db down/)
})
