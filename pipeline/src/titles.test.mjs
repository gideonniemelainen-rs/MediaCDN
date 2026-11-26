import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { createTitles, titleOfStream } from './titles.mjs'

const admin = { id: 'u-admin', role: 'admin' }
const alice = { id: 'u-alice', role: 'user' }
const bob = { id: 'u-bob', role: 'user' }

describe('titleOfStream', () => {
  const known = new Set(['bbb', 'ugc-x', 'odd-hls'])
  test('strips the decorations the catalog adds, when the result is a known Title', () => {
    assert.equal(titleOfStream('bbb-hls', known), 'bbb')
    assert.equal(titleOfStream('bbb-dash', known), 'bbb')
    assert.equal(titleOfStream('live-bbb', known), 'bbb')
    assert.equal(titleOfStream('live-ugc-x-hls', known), 'ugc-x')
  })
  test('a Title whose own id looks decorated resolves to itself first', () => {
    assert.equal(titleOfStream('odd-hls', known), 'odd-hls')
  })
  test('never guesses: an unknown stream belongs to no Title', () => {
    assert.equal(titleOfStream('akamai-bbb', known), null)
    assert.equal(titleOfStream('nope-hls', known), null)
  })
})

describe('Titles', () => {
  let origin
  before(async () => {
    origin = await mkdtemp(join(tmpdir(), 'titles-'))
    for (const [id, files] of Object.entries({ bbb: ['master.m3u8', 'chunk-0-00001.m4s'], mine: ['manifest.mpd', 'init-0.m4s'], theirs: ['master.m3u8'], ads: ['ads.json'] })) {
      await mkdir(join(origin, id))
      for (const f of files) await writeFile(join(origin, id, f), 'x'.repeat(10))
    }
  })
  after(() => rm(origin, { recursive: true, force: true }))

  const records = {
    uploads: async () => [
      { id: 'a0000001', userId: alice.id, owner: 'alice', name: 'mine.mp4', status: 'success', outputId: 'mine', at: 3000, durationMs: 900, options: { packager: 'shaka', publishToS3: true }, s3: true },
      { id: 'b0000001', userId: bob.id, owner: 'bob', name: 'theirs.mp4', status: 'success', outputId: 'theirs', at: 2000, durationMs: 800, options: null, s3: false },
    ],
    workflowRuns: async () => [
      { id: 'r0000001', userId: admin.id, owner: 'admin', workflow: 'bench', params: { slug: 'bbb' }, dryRun: false, status: 'success', at: 5000, durationMs: 100 },
      { id: 'r0000002', userId: admin.id, owner: 'admin', workflow: 'upload-s3', params: { slug: 's3only', bucket: 'b' }, dryRun: false, status: 'success', at: 4000, durationMs: 100 },
      { id: 'r0000003', userId: admin.id, owner: 'admin', workflow: 'probe-sources', params: {}, dryRun: false, status: 'success', at: 4500, durationMs: 1 },
    ],
    benchmarkSessions: async () => [
      { runId: 'run-1', userId: alice.id, owner: 'alice', at: 6000, slot: 0, streamId: 'mine-hls', delivery: 'local', startupMs: 10 },
      { runId: 'run-1', userId: alice.id, owner: 'alice', at: 6000, slot: 1, streamId: 'mine-hls', delivery: 's3', startupMs: 12 },
      { runId: 'run-1', userId: alice.id, owner: 'alice', at: 6000, slot: 2, streamId: 'akamai-bbb', delivery: 'local', startupMs: 1 },
    ],
  }
  const titles = () => createTitles({ origin, records })

  test('only folders that hold a packaged Title are Titles, with their sizes', async () => {
    const ids = (await titles().list(admin)).map((t) => t.id)
    assert.ok(!ids.includes('ads'), 'a folder with no manifest is not a Title')
    assert.deepEqual(ids.sort(), ['bbb', 'mine', 's3only', 'theirs'])
    const bbb = (await titles().list(admin)).find((t) => t.id === 'bbb')
    assert.deepEqual(bbb.local, { present: true, files: 2, bytes: 20 })
  })

  test('a Title is a sample unless an upload made it', async () => {
    const list = await titles().list(admin)
    assert.equal(list.find((t) => t.id === 'bbb').source, 'sample')
    assert.equal(list.find((t) => t.id === 'mine').source, 'upload')
  })

  test('where it lives in S3 is only what a successful upload recorded', async () => {
    const list = await titles().list(admin)
    assert.deepEqual(list.find((t) => t.id === 'mine').s3, { known: true, present: true, at: 3000 }, 'the upload\'s own S3 stages')
    assert.deepEqual(list.find((t) => t.id === 's3only').s3, { known: true, present: true, at: 4000 }, 'the workflow, with no local files')
    assert.equal(list.find((t) => t.id === 's3only').local.present, false)
    assert.deepEqual(list.find((t) => t.id === 'theirs').s3, { known: false, present: false })
  })

  test('events join uploads, runs and benchmarks, newest first', async () => {
    const mine = await titles().get(admin, 'mine')
    assert.deepEqual(mine.events.map((e) => e.type), ['benchmark', 'upload'])
    assert.deepEqual(mine.events[0].deliveries, ['local', 's3'], 'two quadrants of one run are one event')
    assert.equal(mine.benchmarks, 1)
    const bbb = await titles().get(admin, 'bbb')
    assert.deepEqual(bbb.events.map((e) => [e.type, e.workflow]), [['run', 'bench']])
  })

  test('a run with no Title parameter is not on any Title', async () => {
    const all = await titles().list(admin)
    assert.ok(all.every((t) => t.events === undefined))
    const events = (await Promise.all(all.map((t) => titles().get(admin, t.id)))).flatMap((t) => t.events)
    assert.ok(!events.some((e) => e.workflow === 'probe-sources'))
  })

  test('a user sees the samples and the Titles they uploaded, not another user\'s', async () => {
    assert.deepEqual((await titles().list(alice)).map((t) => t.id).sort(), ['bbb', 'mine'])
    assert.deepEqual((await titles().list(bob)).map((t) => t.id).sort(), ['bbb', 'theirs'])
    assert.equal(await titles().get(alice, 'theirs'), undefined)
    assert.equal(await titles().get(alice, 's3only'), undefined, 'a Title that is only in S3 is the admin\'s')
    assert.equal(await titles().get(alice, 'ads'), undefined)
  })

  test('a user sees only their own events on a Title', async () => {
    const bbbForBob = await titles().get(bob, 'bbb')
    assert.deepEqual(bbbForBob.events, [], 'the admin\'s benchmark run is not bob\'s to see')
    assert.equal(bbbForBob.runs, 0)
    assert.equal(bbbForBob.lastBenchmark, null)
  })

  test('events carry no user id', async () => {
    const mine = await titles().get(admin, 'mine')
    assert.ok(mine.events.every((e) => !('userId' in e)))
  })

  test('the list is most recently active first', async () => {
    assert.deepEqual((await titles().list(admin)).map((t) => t.id), ['mine', 'bbb', 's3only', 'theirs'])
  })

  test('an origin that is not there means no local Titles, not an error', async () => {
    const t = createTitles({ origin: join(origin, 'missing'), records })
    assert.deepEqual((await t.list(admin)).map((x) => x.id).sort(), ['mine', 's3only', 'theirs', 'bbb'].sort())
  })

  describe('analysis', () => {
    const snapshots = {
      a0000001: {
        meta: { bytes: 1000 },
        stages: [
          { id: 'validate', label: 'Validate', status: 'success', startedAt: 100, endedAt: 150, summary: 'ok', result: { warnings: ['vfr'] } },
          { id: 'ladder', label: 'Ladder', status: 'success', startedAt: 150, endedAt: 450, summary: '4 rungs', result: { fixed: false, class: 'film', rungs: [{ height: 360 }], reason: undefined } },
          { id: 'package', label: 'Package', status: 'success', startedAt: 400, endedAt: 440, summary: 'x', result: { packager: 'shaka', bytes: 5000 } },
          { id: 'publish', label: 'Publish', status: 'running', startedAt: 450, endedAt: null },
        ],
      },
    }
    const withReports = (got = {}) => createTitles({
      origin,
      records: { ...records, uploadSnapshot: async (id) => snapshots[id] },
      reports: { get: async (runId) => got[runId] ?? null },
    })

    test('an upload\'s time goes to its stages, with what the ladder and validation decided', async () => {
      const a = await withReports().analysis(alice, 'mine')
      assert.equal(a.uploads.length, 1)
      const u = a.uploads[0]
      assert.deepEqual(u.stages.map((s) => [s.id, s.durationMs]), [['validate', 50], ['ladder', 300], ['package', 40], ['publish', null]])
      assert.deepEqual(u.ladder, { fixed: false, reason: null, class: 'film', rungs: [{ height: 360 }] })
      assert.deepEqual(u.warnings, ['vfr'])
      assert.deepEqual(u.options, { packager: 'shaka', publishToS3: true })
      assert.equal(u.bytes, 1000)
      assert.deepEqual([u.packager, u.packagedBytes], ['shaka', 5000])
    })

    test('a stored benchmark report is attached to the run that made it, and a run without one is left out', async () => {
      const report = { results: { local: {} } }
      const a = await withReports({ r0000001: { schemaVersion: 1, report } }).analysis(admin, 'bbb')
      assert.deepEqual(a.benchmarks.map((b) => [b.runId, b.schemaVersion, b.report]), [['r0000001', 1, report]])
      assert.deepEqual((await withReports().analysis(admin, 'bbb')).benchmarks, [])
    })

    test('the browser benchmark\'s quadrants are the Title\'s, by stream, with the user\'s own only', async () => {
      const a = await withReports().analysis(alice, 'mine')
      assert.deepEqual(a.sessions.map((s) => [s.runId, s.delivery]), [['run-1', 'local'], ['run-1', 's3']])
      assert.ok(a.sessions.every((s) => !('userId' in s)))
      assert.deepEqual((await withReports().analysis(admin, 'bbb')).sessions, [], 'a stream of another title is not attributed')
    })

    test('a Title the user may not see has no analysis', async () => {
      assert.equal(await withReports().analysis(alice, 'theirs'), undefined)
      assert.equal(await withReports().analysis(alice, 'nope'), undefined)
    })

    test('an upload whose snapshot is gone is left out, not an error', async () => {
      const t = createTitles({ origin, records: { ...records, uploadSnapshot: async () => undefined } })
      assert.deepEqual((await t.analysis(alice, 'mine')).uploads, [])
    })
  })

  describe('kept sources', () => {
    let work
    before(async () => {
      work = await mkdtemp(join(tmpdir(), 'titles-work-'))
      await mkdir(join(work, 'uploads', 'a0000001'), { recursive: true })
      await writeFile(join(work, 'uploads', 'a0000001', 'source.mov'), 'v')
      await mkdir(join(work, 'uploads', 'b0000001'), { recursive: true })
      await writeFile(join(work, 'uploads', 'b0000001', 'source.mov.part'), 'v')
    })
    after(() => rm(work, { recursive: true, force: true }))
    const withWork = (over = {}) => createTitles({ origin, work, records: { ...records, ...over } })

    test('a Title can be packaged again from the uploaded file that is still on disk', async () => {
      const k = await withWork().keptSource(alice, 'mine')
      assert.equal(k.uploadId, 'a0000001')
      assert.equal(k.file, join(work, 'uploads', 'a0000001', 'source.mov'))
      assert.equal((await withWork().keptSource(admin, 'mine')).uploadId, 'a0000001')
    })
    test('the detail says whether one is kept', async () => {
      assert.equal((await withWork().get(alice, 'mine')).kept.present, true)
      assert.deepEqual((await withWork().get(alice, 'bbb')).kept, { present: false })
    })
    test('a half-written file, a removed file, a failed upload and another user\'s upload are not sources', async () => {
      assert.equal(await withWork().keptSource(bob, 'theirs'), undefined, 'only a .part file')
      assert.equal(await withWork().keptSource(alice, 'theirs'), undefined, 'not alice\'s Title')
      assert.equal(await withWork().keptSource(admin, 'bbb'), undefined, 'a sample has no upload')
      const failed = await withWork({ uploads: async () => (await records.uploads()).map((u) => ({ ...u, status: 'failed' })) }).keptSource(alice, 'mine')
      assert.equal(failed, undefined)
      const gone = await createTitles({ origin, work: join(work, 'elsewhere'), records }).keptSource(alice, 'mine')
      assert.equal(gone, undefined)
    })
    test('without a work directory nothing is kept', async () => {
      assert.equal(await createTitles({ origin, records }).keptSource(admin, 'mine'), undefined)
    })
  })

  describe('retention', () => {
    let work
    const origin2 = () => origin
    before(async () => {
      work = await mkdtemp(join(tmpdir(), 'titles-ret-'))
    })
    after(() => rm(work, { recursive: true, force: true }))
    const fresh = async () => {
      await rm(join(work, 'uploads'), { recursive: true, force: true })
      for (const id of ['a0000001', 'b0000001']) {
        await mkdir(join(work, 'uploads', id), { recursive: true })
        await writeFile(join(work, 'uploads', id, 'source.mov'), 'x'.repeat(100))
      }
      return createTitles({ origin: origin2(), work, records })
    }

    test('the list and the detail say what is kept, for what the user may let go of', async () => {
      const t = await fresh()
      assert.equal((await t.list(alice)).find((x) => x.id === 'mine').keptBytes, 100)
      assert.equal((await t.list(admin)).find((x) => x.id === 'bbb').keptBytes, 0, 'a sample keeps nothing')
      const d = await t.get(alice, 'mine')
      assert.deepEqual(d.retention, { local: 20, source: 100, mezzanine: 0, total: 100 })
    })
    test('a user lets go of their own Title\'s kept files, not anyone else\'s', async () => {
      const t = await fresh()
      assert.deepEqual(await t.removeKept(alice, 'mine'), { freed: 100 })
      assert.equal(await t.removeKept(alice, 'theirs'), undefined, 'not visible')
      assert.equal((await t.keptSource(admin, 'theirs')).uploadId, 'b0000001', 'bob\'s file is still there')
      assert.equal(await t.keptSource(alice, 'mine'), undefined, 'and a Title with none kept cannot be packaged again')
    })
    test('an admin may remove anyone\'s', async () => {
      const t = await fresh()
      assert.deepEqual(await t.removeKept(admin, 'theirs'), { freed: 100 })
    })
  })

  describe('removing local files', () => {
    let tmp
    const setup = async () => {
      tmp = await mkdtemp(join(tmpdir(), 'titles-rm-'))
      for (const id of ['bbb', 'mine', 'theirs']) {
        await mkdir(join(tmp, id), { recursive: true })
        await writeFile(join(tmp, id, 'master.m3u8'), 'x')
      }
      return createTitles({ origin: tmp, records })
    }
    after(() => tmp && rm(tmp, { recursive: true, force: true }))

    test('the uploader or an admin may remove a Title\'s local files', async () => {
      const t = await setup()
      assert.deepEqual(await t.removeLocal(alice, 'mine'), { freed: 1 })
      assert.equal((await t.get(admin, 'mine')).local.present, false, 'its events remain, its files do not')
      assert.deepEqual(await t.removeLocal(admin, 'theirs'), { freed: 1 })
    })
    test('a sample is the admin\'s to remove', async () => {
      const t = await setup()
      await assert.rejects(t.removeLocal(alice, 'bbb'), { status: 403, message: /only an admin can remove a sample/ })
      assert.deepEqual(await t.removeLocal(admin, 'bbb'), { freed: 1 })
    })
    test('another user\'s Title is missing, and so is one with no local files', async () => {
      const t = await setup()
      assert.equal(await t.removeLocal(alice, 'theirs'), undefined)
      assert.equal(await t.removeLocal(admin, 's3only'), undefined)
      assert.equal(await t.removeLocal(admin, 'nope'), undefined)
    })
  })
})
