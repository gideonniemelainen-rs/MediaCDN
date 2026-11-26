import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PACKAGERS } from './settings.ts'
import {
  BASE_UPLOAD_STAGES, DEFAULT_UPLOAD_OPTIONS, S3_UPLOAD_STAGES, effectivePackager, encodeUploadOptions, parseUploadOptions, uploadStages, validateUploadOptions,
} from './upload-options.ts'

const admin = { canPublishToS3: true }
const user = { canPublishToS3: false }
const ok = (input: unknown, access = admin) => {
  const r = validateUploadOptions(input, access)
  assert.ok(r.ok, JSON.stringify(r))
  return r.options
}
const errors = (input: unknown, access = admin) => {
  const r = validateUploadOptions(input, access)
  assert.ok(!r.ok, 'expected errors')
  return r.errors
}

test('no options is the defaults: the setting decides the packager, and nothing goes to S3', () => {
  assert.deepEqual(ok(undefined), { packager: 'default', publishToS3: false })
  assert.deepEqual(ok(null), DEFAULT_UPLOAD_OPTIONS)
  assert.deepEqual(ok({}), DEFAULT_UPLOAD_OPTIONS)
})

test('each option is checked, and a valid one is kept', () => {
  assert.deepEqual(ok({ packager: 'shaka' }), { packager: 'shaka', publishToS3: false })
  assert.deepEqual(ok({ packager: 'ffmpeg', publishToS3: true }), { packager: 'ffmpeg', publishToS3: true })
  for (const p of ['default', ...PACKAGERS]) assert.equal(ok({ packager: p }).packager, p)
  assert.deepEqual(errors({ packager: 'docker' }), { packager: 'must be one of default, ffmpeg, shaka' })
  assert.deepEqual(errors({ packager: 3 }), { packager: 'must be one of default, ffmpeg, shaka' })
  assert.deepEqual(errors({ publishToS3: 'yes' }), { publishToS3: 'must be true or false' })
  assert.deepEqual(Object.keys(errors({ packager: 'x', publishToS3: 1 })).sort(), ['packager', 'publishToS3'])
})

test('unknown options and the wrong kind of value are refused, hostile keys included', () => {
  assert.deepEqual(errors({ bucket: 'other-bucket' }), { bucket: 'unknown option' })
  assert.deepEqual(Object.keys(errors(JSON.parse('{"__proto__":{"x":1},"constructor":2}'))).sort(), ['__proto__', 'constructor'])
  for (const bad of ['shaka', 5, true, ['shaka']]) assert.ok('' in errors(bad), JSON.stringify(bad))
})

test('only someone who may publish to S3 can ask for it; asking is refused, not ignored', () => {
  assert.deepEqual(errors({ publishToS3: true }, user), { publishToS3: 'only an admin can publish to S3' })
  assert.deepEqual(ok({ publishToS3: false }, user), DEFAULT_UPLOAD_OPTIONS)
  assert.equal(ok({ packager: 'shaka' }, user).packager, 'shaka', 'the packager is for everyone')
})

test('the stage graph is the base stages, plus the S3 stages after publish when asked for', () => {
  assert.deepEqual(uploadStages().map((s) => s.id), ['upload', 'probe', 'validate', 'normalise', 'ladder', 'package', 'verify', 'publish'])
  assert.deepEqual(uploadStages({ publishToS3: false }), uploadStages())
  const withS3 = uploadStages({ publishToS3: true })
  assert.deepEqual(withS3.map((s) => s.id).slice(8), ['s3-review', 's3-upload', 's3-index'])
  assert.deepEqual(withS3.find((s) => s.id === 's3-review')?.needs, ['publish'])
})

test('every stage needs one that comes before it, and only the review is a gate', () => {
  for (const stages of [uploadStages(), uploadStages({ publishToS3: true })]) {
    const seen = new Set<string>()
    for (const s of stages) {
      for (const n of s.needs) assert.ok(seen.has(n), `${s.id} needs ${n}, which is not before it`)
      seen.add(s.id)
    }
    assert.equal(seen.size, stages.length, 'ids are unique')
  }
  assert.deepEqual(uploadStages({ publishToS3: true }).filter((s) => s.gate).map((s) => s.id), ['s3-review'])
  assert.ok(!uploadStages().some((s) => s.gate))
})

test('a graph is a copy, so one job\'s graph cannot change another\'s', () => {
  const a = uploadStages({ publishToS3: true })
  a[1].needs.push('x')
  a[1].label = 'changed'
  assert.deepEqual(uploadStages()[1], { id: 'probe', label: 'Probe', needs: ['upload'] })
  assert.deepEqual(BASE_UPLOAD_STAGES[1].needs, ['upload'])
  assert.equal(S3_UPLOAD_STAGES.length, 3)
})

test('the packager an upload uses is its own choice, else the setting\'s', () => {
  assert.equal(effectivePackager({ packager: 'default' }, 'ffmpeg'), 'ffmpeg')
  assert.equal(effectivePackager({ packager: 'default' }, 'shaka'), 'shaka')
  assert.equal(effectivePackager({ packager: 'shaka' }, 'ffmpeg'), 'shaka')
  assert.equal(effectivePackager({ packager: 'ffmpeg' }, 'shaka'), 'ffmpeg')
})

test('options travel in a header: absent is the defaults, and a bad header is refused', () => {
  const header = encodeUploadOptions({ packager: 'shaka', publishToS3: true })
  assert.equal(header, '{"packager":"shaka","publishToS3":true}')
  assert.deepEqual(parseUploadOptions(header, admin), { ok: true, options: { packager: 'shaka', publishToS3: true } })
  assert.deepEqual(parseUploadOptions(undefined, user), { ok: true, options: DEFAULT_UPLOAD_OPTIONS })
  assert.deepEqual(parseUploadOptions('', user), { ok: true, options: DEFAULT_UPLOAD_OPTIONS })
  assert.deepEqual(parseUploadOptions('not json', admin), { ok: false, errors: { '': 'options header is not JSON' } })
  assert.deepEqual(parseUploadOptions('x'.repeat(300), admin), { ok: false, errors: { '': 'options header is too long' } })
  assert.deepEqual(parseUploadOptions('{"publishToS3":true}', user), { ok: false, errors: { publishToS3: 'only an admin can publish to S3' } })
  assert.deepEqual(parseUploadOptions('[1]', admin), { ok: false, errors: { '': 'must be an object of options' } })
})

test('encoding then parsing returns the same options', () => {
  for (const packager of ['default', 'ffmpeg', 'shaka'] as const) {
    for (const publishToS3 of [false, true]) {
      const r = parseUploadOptions(encodeUploadOptions({ packager, publishToS3 }), admin)
      assert.deepEqual(r, { ok: true, options: { packager, publishToS3 } })
    }
  }
})
