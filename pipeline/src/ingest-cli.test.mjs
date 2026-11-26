import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { INGEST_STAGES, ingestOutcome, runIngest } from './ingest-cli.mjs'
import { hashFile } from './ingest.mjs'
import { jobKey } from './job.mjs'
import { STAGES, subgraph } from './stages.mjs'

const stage = (id, over = {}) => ({ id, label: id, needs: [], status: 'success', startedAt: 0, endedAt: 1, progress: 1, summary: null, result: null, log: [], ...over })
const job = (over = {}) => ({
  id: 'k', status: 'success', createdAt: 0, meta: {},
  stages: [
    stage('probe', { result: { info: { bytes: 99, container: 'mov' } }, ...over.probe }),
    stage('validate', { result: { facts: {}, warnings: [{ code: 'W_NO_AUDIO' }, { code: 'W_LOW_FPS' }], errors: [] }, ...over.validate }),
    stage('normalise', { result: { key: 'abcd', decisions: {}, mezzanineBytes: 1 }, ...over.normalise }),
  ],
})
const ctx = { key: '0123456789abcdef', id: 'demo', work: '/w' }

test('the stages are the first three of the upload pipeline, with the upload stage cut out', () => {
  assert.deepEqual(INGEST_STAGES, ['probe', 'validate', 'normalise'])
  const g = subgraph(STAGES, INGEST_STAGES)
  assert.deepEqual(g.map((s) => [s.id, s.needs]), [['probe', []], ['validate', ['probe']], ['normalise', ['validate']]])
})

test('success: exit 0 and the line the CLI always printed, with the warning codes', () => {
  const o = ingestOutcome(job(), ctx)
  assert.equal(o.exitCode, 0)
  assert.deepEqual(o.stdout, ['0123456789abcdef: normalised demo (W_NO_AUDIO, W_LOW_FPS) -> /w/0123456789abcdef/mezzanine.mkv'])
  assert.deepEqual(o.stderr, [])
  assert.equal(o.record, null)
  const clean = ingestOutcome(job({ validate: { result: { warnings: [], errors: [] } } }), ctx)
  assert.match(clean.stdout[0], /\(no warnings\)/)
})

test('a cache hit: exit 0 and says there was nothing to do', () => {
  const o = ingestOutcome(job({ normalise: { status: 'cached' } }), ctx)
  assert.equal(o.exitCode, 0)
  assert.deepEqual(o.stdout, ['0123456789abcdef: already normalised, nothing to do'])
})

test('a file that cannot be read is rejected, exit 2, with the code and the detail apart and a record to write', () => {
  const o = ingestOutcome(job({ probe: { status: 'failed', summary: 'E_UNREADABLE: ffprobe said no', result: { code: 'E_UNREADABLE' } }, validate: { status: 'skipped', result: null }, normalise: { status: 'skipped', result: null } }), ctx)
  assert.equal(o.exitCode, 2)
  assert.deepEqual(o.stderr, ['rejected: E_UNREADABLE ffprobe said no'])
  assert.deepEqual(o.record, { status: 'rejected', errors: [{ code: 'E_UNREADABLE', detail: 'ffprobe said no' }], warnings: [] })
})

test('a file the profile refuses is rejected, exit 2, with every error on its own line and the facts kept for the record', () => {
  const errors = [{ code: 'E_AUDIO_ONLY', message: 'no video stream' }, { code: 'E_TOO_LONG', message: 'too long', detail: '9000 s' }]
  const o = ingestOutcome(job({ validate: { status: 'failed', result: { code: 'E_AUDIO_ONLY', facts: {}, warnings: [{ code: 'W_X' }], errors } }, normalise: { status: 'skipped', result: null } }), ctx)
  assert.equal(o.exitCode, 2)
  assert.deepEqual(o.stderr, ['rejected: E_AUDIO_ONLY no video stream', 'rejected: E_TOO_LONG too long (9000 s)'])
  assert.deepEqual(o.record, { status: 'rejected', errors, warnings: [{ code: 'W_X' }], info: { bytes: 99, container: 'mov' } })
})

test('a normalise that fails to decode is exit 3 with its reason', () => {
  const o = ingestOutcome(job({ normalise: { status: 'failed', summary: 'ffmpeg exited 1', result: { code: 'E_DECODE_FAILED' } } }), ctx)
  assert.equal(o.exitCode, 3)
  assert.deepEqual(o.stderr, ['failed: E_DECODE_FAILED ffmpeg exited 1'])
  assert.equal(o.record, null, 'the normalise step writes its own failed record')
})

test('a failure that is not a verdict about the file is exit 1, not a rejection', () => {
  for (const [id, summary, code] of [['probe', 'boom', 'E_INTERNAL'], ['probe', 'x', 'E_HANDOFF'], ['validate', 'boom', 'E_INTERNAL'], ['normalise', 'boom', 'E_HANDOFF']]) {
    const o = ingestOutcome(job({ [id]: { status: 'failed', summary, result: { code } } }), ctx)
    assert.equal(o.exitCode, 1, `${id} ${code}`)
    assert.deepEqual(o.stderr, [`error: ${summary}`])
    assert.equal(o.record, null)
  }
})

// --- for real ----------------------------------------------------------------------------------------------------

const pipeline = fileURLToPath(new URL('..', import.meta.url))
const has = (cmd) => spawnSync(cmd, ['-version'], { stdio: 'ignore' }).status === 0
const skip = has('ffmpeg') && has('ffprobe') ? false : 'ffmpeg/ffprobe not installed'
let root, fx, work, profile

before(() => {
  if (skip) return
  root = mkdtempSync(join(tmpdir(), 'ingest-cli-'))
  fx = join(root, 'fx')
  work = join(root, 'work')
  execFileSync('bash', [join(pipeline, 'fixtures/generate.sh'), fx], { stdio: 'ignore' })
  profile = JSON.parse(readFileSync(join(pipeline, 'profiles/default.json'), 'utf8'))
})
after(() => root && rmSync(root, { recursive: true, force: true }))

const record = (o, key) => JSON.parse(readFileSync(join(work, key, 'job.json'), 'utf8'))
const keyOf = (o) => /^([0-9a-f]{16}):/.exec(o.stdout[0])?.[1]

test('a real file is normalised through the stage steps, and a second run is a cache hit', { skip }, async () => {
  const first = await runIngest({ file: join(fx, 'clean.mp4'), id: 'clean', work, profile })
  assert.equal(first.exitCode, 0, first.stderr.join())
  const key = keyOf(first)
  assert.ok(existsSync(join(work, key, 'mezzanine.mkv')))
  assert.equal(record(first, key).status, 'normalised')
  const again = await runIngest({ file: join(fx, 'clean.mp4'), id: 'clean', work, profile })
  assert.equal(again.exitCode, 0)
  assert.match(again.stdout[0], /already normalised, nothing to do/)
})

test('a refused file leaves the rejected record the CLI always wrote, with the source facts when they were read', { skip }, async () => {
  const audioOnly = await runIngest({ file: join(fx, 'audio-only.m4a'), id: 'audio', work, profile })
  assert.equal(audioOnly.exitCode, 2)
  assert.match(audioOnly.stderr.join('\n'), /rejected: E_AUDIO_ONLY/)
  const key = jobKey(await hashFile(join(fx, 'audio-only.m4a')), profile)
  const rec = record(audioOnly, key)
  assert.deepEqual(Object.keys(rec).sort(), ['errors', 'id', 'jobKey', 'pipelineVersion', 'profile', 'source', 'status', 'warnings'])
  assert.equal(rec.status, 'rejected')
  assert.equal(rec.errors[0].code, 'E_AUDIO_ONLY')
  assert.deepEqual(Object.keys(rec.source).sort(), ['bytes', 'file', 'info', 'sha256'])

  const cut = await runIngest({ file: join(fx, 'truncated.mp4'), id: 'cut', work, profile })
  assert.equal(cut.exitCode, 2)
  assert.match(cut.stderr.join('\n'), /rejected: E_UNREADABLE /)
  const cutKey = jobKey(await hashFile(join(fx, 'truncated.mp4')), profile)
  const cutRec = record(cut, cutKey)
  assert.deepEqual(Object.keys(cutRec.source).sort(), ['file', 'sha256'], 'nothing was read from a file that could not be probed')
  assert.deepEqual(cutRec.warnings, [])
})
