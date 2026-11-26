import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, describe, test } from 'node:test'
import { createRetention } from './retention.mjs'

describe('retention', () => {
  let root, origin, work, retention
  const put = async (path, bytes) => {
    await mkdir(join(path, '..'), { recursive: true })
    await writeFile(path, 'x'.repeat(bytes))
  }
  const mezz = (sha) => join(work, `key-${sha}`, 'mezzanine.mkv')
  beforeEach(async () => {
    if (root) await rm(root, { recursive: true, force: true })
    root = await mkdtemp(join(tmpdir(), 'retention-'))
    origin = join(root, 'origin')
    work = join(root, 'work')
    retention = createRetention({ origin, work, mezzaninePath: mezz })
    await put(join(origin, 'clip', 'master.m3u8'), 10)
    await put(join(origin, 'clip', 'chunk-0-00001.m4s'), 90)
    await put(join(origin, 'other', 'master.m3u8'), 5)
    await put(join(work, 'uploads', 'aaaa0001', 'source.mov'), 1000)
    await put(join(work, 'uploads', 'aaaa0002', 'source.mov'), 1000)
    await put(mezz('sha1'), 4000)
    await put(join(work, 'key-sha1', 'job.json'), 7)
  })
  after(() => rm(root, { recursive: true, force: true }))

  test('measures the uploaded files and the intermediate separately', async () => {
    assert.deepEqual(await retention.measure([{ uploadId: 'aaaa0001', sha256: 'sha1' }]), { source: 1000, mezzanine: 4000, total: 5000 })
  })
  test('uploads of one file share one intermediate, counted once', async () => {
    const m = await retention.measure([{ uploadId: 'aaaa0001', sha256: 'sha1' }, { uploadId: 'aaaa0002', sha256: 'sha1' }])
    assert.deepEqual(m, { source: 2000, mezzanine: 4000, total: 6000 })
  })
  test('what is not there weighs nothing', async () => {
    assert.deepEqual(await retention.measure([{ uploadId: 'bbbb0001', sha256: 'nope' }, { uploadId: 'not-an-id', sha256: null }]), { source: 0, mezzanine: 0, total: 0 })
    assert.deepEqual(await createRetention({ origin }).measure([{ uploadId: 'aaaa0001', sha256: 'sha1' }]), { source: 0, mezzanine: 0, total: 0 }, 'no work directory')
  })

  test('letting go of what is kept frees the files and leaves the Title playing', async () => {
    const r = await retention.removeKept([{ uploadId: 'aaaa0001', sha256: 'sha1' }])
    assert.deepEqual(r, { freed: 5000 })
    assert.equal(existsSync(join(work, 'uploads', 'aaaa0001')), false)
    assert.equal(existsSync(mezz('sha1')), false)
    assert.ok(existsSync(join(work, 'key-sha1', 'job.json')), 'the job record stays; a missing intermediate is simply made again')
    assert.ok(existsSync(join(work, 'uploads', 'aaaa0002', 'source.mov')), 'another upload is not touched')
    assert.ok(existsSync(join(origin, 'clip', 'master.m3u8')), 'the packaged Title is not touched')
  })
  test('removing it twice is harmless', async () => {
    await retention.removeKept([{ uploadId: 'aaaa0001', sha256: 'sha1' }])
    assert.deepEqual(await retention.removeKept([{ uploadId: 'aaaa0001', sha256: 'sha1' }]), { freed: 0 })
  })
  test('an id that is not an upload id never reaches the disk', async () => {
    assert.deepEqual(await retention.removeKept([{ uploadId: '../origin', sha256: null }]), { freed: 0 })
    assert.ok(existsSync(join(origin, 'clip', 'master.m3u8')))
  })

  test('removing a Title takes its folder and only its folder', async () => {
    assert.deepEqual(await retention.removeLocal('clip'), { freed: 100 })
    assert.equal(existsSync(join(origin, 'clip')), false)
    assert.ok(existsSync(join(origin, 'other', 'master.m3u8')))
    assert.ok(existsSync(join(work, 'uploads', 'aaaa0001', 'source.mov')), 'the kept upload stays')
  })
  test('an id that is not a Title id is refused before anything is removed', async () => {
    for (const bad of ['..', '../origin', 'Clip', '', 'a/b', '.hidden']) await assert.rejects(retention.removeLocal(bad), { status: 400 }, bad)
    assert.ok(existsSync(join(origin, 'clip', 'master.m3u8')))
  })
})
