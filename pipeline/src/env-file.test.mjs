import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { loadEnvLocal } from './env-file.mjs'

const dirs = []
const dirWith = (text) => {
  const d = mkdtempSync(join(tmpdir(), 'env-file-'))
  dirs.push(d)
  if (text !== undefined) writeFileSync(join(d, '.env.local'), text)
  return d
}
after(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

test('variables in the file are set, with quotes, comments and blank values read as an env file is', () => {
  const env = {}
  const set = loadEnvLocal(dirWith('# a comment\nS3_BUCKET=my-bucket\nAWS_PROFILE="work profile"\nEMPTY=\n'), env)
  assert.deepEqual([...set].sort(), ['AWS_PROFILE', 'EMPTY', 'S3_BUCKET'])
  assert.deepEqual({ ...env }, { S3_BUCKET: 'my-bucket', AWS_PROFILE: 'work profile', EMPTY: '' })
})

test('what is already in the environment wins over the file, so a one-off override still works', () => {
  const env = { S3_BUCKET: 'from-shell' }
  const set = loadEnvLocal(dirWith('S3_BUCKET=from-file\nPIPELINE_PACKAGER=shaka\n'), env)
  assert.deepEqual(set, ['PIPELINE_PACKAGER'])
  assert.equal(env.S3_BUCKET, 'from-shell')
  assert.equal(env.PIPELINE_PACKAGER, 'shaka')
})

test('a variable that is set but empty in the environment still counts as set', () => {
  const env = { S3_BUCKET: '' }
  loadEnvLocal(dirWith('S3_BUCKET=from-file\n'), env)
  assert.equal(env.S3_BUCKET, '')
})

test('no file is fine and sets nothing', () => {
  assert.deepEqual(loadEnvLocal(dirWith(undefined), {}), [])
  assert.deepEqual(loadEnvLocal(join(tmpdir(), 'does-not-exist-xyz'), {}), [])
})

test('a file that cannot be read for another reason is an error that names it, not silence', () => {
  const d = mkdtempSync(join(tmpdir(), 'env-file-'))
  dirs.push(d)
  mkdirSync(join(d, '.env.local')) // a directory where the file should be: EISDIR, not ENOENT
  assert.throws(() => loadEnvLocal(d, {}), /could not read .*\.env\.local/)
})

test('by default it fills process.env', () => {
  const key = 'ENV_FILE_TEST_KEY_XYZ'
  delete process.env[key]
  try {
    assert.deepEqual(loadEnvLocal(dirWith(`${key}=1\n`)), [key])
    assert.equal(process.env[key], '1')
  } finally {
    delete process.env[key]
  }
})
