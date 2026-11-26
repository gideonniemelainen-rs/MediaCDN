import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCapabilities, runCommand } from './capabilities.mjs'

/** A machine: which commands exist and how `docker image inspect` answers. */
function machine({ ffmpeg = true, ffprobe = true, docker = 'ok', aws = true } = {}) {
  const calls = []
  const run = async (cmd, args) => {
    calls.push([cmd, ...args])
    if (cmd === 'ffmpeg') return { code: ffmpeg ? 0 : 1, errno: ffmpeg ? undefined : 'ENOENT', stdout: '', stderr: '' }
    if (cmd === 'ffprobe') return { code: ffprobe ? 0 : 1, errno: ffprobe ? undefined : 'ENOENT', stdout: '', stderr: '' }
    if (cmd === 'aws') return { code: aws ? 0 : 1, errno: aws ? undefined : 'ENOENT', stdout: '', stderr: '' }
    if (cmd === 'docker') {
      if (docker === 'ok') return { code: 0, stdout: 'sha256:abc', stderr: '' }
      if (docker === 'none') return { code: 1, errno: 'ENOENT', stdout: '', stderr: '' }
      if (docker === 'noimage') return { code: 1, stdout: '', stderr: 'Error: No such image: mediacdn-pipeline:dev' }
      return { code: 1, stdout: '', stderr: 'Cannot connect to the Docker daemon' }
    }
    throw new Error(`unexpected command ${cmd}`)
  }
  return { run, calls }
}
const caps = (m, over = {}) => createCapabilities({ run: m.run, bucket: 'my-bucket', hostEnv: {}, ...over })

test('a machine with everything: every option is available, with the bucket and profile named', async () => {
  const r = await caps(machine()).probe()
  assert.deepEqual(r.packagers, { ffmpeg: { available: true }, shaka: { available: true } })
  assert.deepEqual(r.s3, { available: true, bucket: 'my-bucket', profile: 'mediacdn-uploader' })
})

test('the profile is the host\'s when it names one', async () => {
  assert.equal((await caps(machine(), { hostEnv: { AWS_PROFILE: 'work' } }).probe()).s3.profile, 'work')
})

test('each reason says what is missing and what to do', async () => {
  assert.match((await caps(machine({ ffmpeg: false })).probe()).packagers.ffmpeg.reason, /brew install ffmpeg/)
  assert.match((await caps(machine({ ffprobe: false })).probe()).packagers.ffmpeg.reason, /ffmpeg or ffprobe/)
  assert.match((await caps(machine({ docker: 'none' })).probe()).packagers.shaka.reason, /Docker was not found/)
  assert.match((await caps(machine({ docker: 'noimage' })).probe()).packagers.shaka.reason, /docker build -t mediacdn-pipeline:dev pipeline\//)
  assert.match((await caps(machine({ docker: 'down' })).probe()).packagers.shaka.reason, /is it running/)
  assert.match((await caps(machine({ aws: false })).probe()).s3.reason, /aws CLI was not found/)
  assert.match((await caps(machine(), { bucket: undefined }).probe()).s3.reason, /S3_BUCKET/)
})

test('the image named in the settings is the one looked for', async () => {
  const m = machine({ docker: 'noimage' })
  const r = await caps(m, { getImage: async () => 'mine/packager:2' }).probe()
  assert.ok(m.calls.some((c) => c[0] === 'docker' && c.includes('mine/packager:2')))
  assert.match(r.packagers.shaka.reason, /docker build -t mine\/packager:2/)
})

test('Shaka is not offered without ffmpeg on the host, which normalise and the ladder measurement use', async () => {
  const r = await caps(machine({ ffmpeg: false })).probe()
  assert.equal(r.packagers.ffmpeg.available, false)
  assert.equal(r.packagers.shaka.available, false)
})

test('an answer is kept for the interval, then looked at again', async () => {
  const m = machine()
  let t = 0
  const c = caps(m, { now: () => t, ttlMs: 1000 })
  await c.probe()
  const first = m.calls.length
  t = 999
  await c.probe()
  assert.equal(m.calls.length, first, 'no new look inside the interval')
  t = 1000
  await c.probe()
  assert.ok(m.calls.length > first)
})

test('callers that overlap share one look', async () => {
  const m = machine()
  const c = caps(m)
  await Promise.all([c.probe(), c.probe(), c.probe()])
  assert.equal(m.calls.filter((x) => x[0] === 'docker').length, 1)
})

test('a look that fails is an unavailable machine, not an error', async () => {
  const c = createCapabilities({ run: async () => { throw new Error('boom') }, bucket: 'b', hostEnv: {} })
  const r = await c.probe()
  assert.equal(r.packagers.shaka.available, false)
  assert.equal(r.s3.available, false)
  assert.equal(r.s3.bucket, 'b')
})

test('runCommand reports a missing program, a failing one and a working one without throwing', async () => {
  assert.equal((await runCommand('definitely-not-a-command-xyz', [])).errno, 'ENOENT')
  assert.equal((await runCommand(process.execPath, ['-e', 'process.exit(3)'])).code, 3)
  const ok = await runCommand(process.execPath, ['-e', 'console.log("hi")'])
  assert.deepEqual([ok.code, ok.stdout.trim()], [0, 'hi'])
  assert.equal((await runCommand(process.execPath, ['-e', 'setTimeout(()=>{}, 5000)'], { timeoutMs: 100 })).timedOut, true)
})

test('the bucket can be a function, asked every time: a changed setting takes effect at once, without a new look at the machine', async () => {
  const m = machine()
  let bucket = 'first'
  const c = createCapabilities({ run: m.run, bucket: async () => bucket, hostEnv: {} })
  assert.equal((await c.probe()).s3.bucket, 'first')
  const looked = m.calls.length
  bucket = 'second'
  assert.equal((await c.probe()).s3.bucket, 'second')
  assert.equal(m.calls.length, looked, 'the machine was not looked at again')
  bucket = null
  const off = await c.probe()
  assert.equal(off.s3.available, false)
  assert.match(off.s3.reason, /Settings → Publishing, or S3_BUCKET/)
})

test('a bucket lookup that fails means no bucket, not a failed probe', async () => {
  const c = createCapabilities({ run: machine().run, bucket: async () => { throw new Error('settings down') }, hostEnv: {} })
  const r = await c.probe()
  assert.equal(r.s3.available, false)
  assert.equal(r.packagers.ffmpeg.available, true)
})
