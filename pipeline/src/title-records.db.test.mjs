import assert from 'node:assert/strict'
import { after, describe, test } from 'node:test'
import { parseRun } from './benchmarks.mjs'
import { createBenchmarks } from './db/benchmarks.mjs'
import { createRuns } from './db/runs.mjs'
import { createTitleRecords } from './db/title-records.mjs'
import { SKIP, openTestDb } from './db/testing.mjs'
import { createUploads } from './db/uploads.mjs'
import { createUsers } from './db/users.mjs'
import { finishStage, newJob, startStage } from './stages.mjs'
import { createTitles } from './titles.mjs'

const db = await openTestDb()

describe('title records from the database', { skip: !db && SKIP }, () => {
  after(() => db?.close())

  test('uploads, runs and benchmark sessions come back as rows the Titles module joins', async () => {
    const users = createUsers(db.pool)
    const alice = await users.create({ username: 'alice-titles', password: 'a-long-enough-password' })
    const admin = await users.create({ username: 'admin-titles', password: 'a-long-enough-password', role: 'admin' })

    const stages = [{ id: 'publish', label: 'Publish', needs: [] }, { id: 's3-upload', label: 'Upload', needs: ['publish'] }]
    let up = newJob({ id: 'aaaa0001', meta: { name: 'clip.mp4', userId: alice.id, outputId: 'clip', options: { packager: 'shaka', publishToS3: true } }, now: 1_000_000, stages })
    up = finishStage(startStage(up, 'publish', 1_000_010), 'publish', { summary: 'ok' }, 1_000_100)
    up = finishStage(startStage(up, 's3-upload', 1_000_100), 's3-upload', { summary: 'ok' }, 1_000_200)
    await createUploads(db.pool).upsert(up)
    // An upload that never reached an output id is not a Title's.
    await createUploads(db.pool).upsert(newJob({ id: 'aaaa0002', meta: { name: 'bad.mp4', userId: alice.id }, now: 1_001_000, stages }))

    const run = newJob({ id: 'bbbb0001', meta: { workflow: 'bench', name: 'bench', params: { slug: 'clip' }, dryRun: false, userId: admin.id }, now: 2_000_000, stages: [{ id: 'run', label: 'Run', needs: [] }] })
    await createRuns(db.pool).upsert(run)

    const body = { label: 'r', startedAt: 3_000_000, endedAt: 3_060_000, env: {}, timeOrigin: 3_000_000, nowMs: 60_000, events: [], sessions: [{ slot: 0, streamId: 'clip-hls', delivery: 'local', summary: { startupMs: 40, rebufferCount: 0, rebufferRatio: 0, avgBitrateKbps: 1, meanSegmentLatencyMs: 1, throughputKbps: 1, errors: 0 } }] }
    await createBenchmarks(db.pool).create(alice.id, parseRun(body))

    const records = createTitleRecords(db.pool)
    const uploads = await records.uploads()
    assert.deepEqual(uploads.map((u) => [u.id, u.outputId, u.owner, u.s3, u.options]), [['aaaa0001', 'clip', 'alice-titles', true, { packager: 'shaka', publishToS3: true }]])
    assert.deepEqual((await records.workflowRuns()).map((r) => [r.workflow, r.params, r.owner]), [['bench', { slug: 'clip' }, 'admin-titles']])
    assert.deepEqual((await records.benchmarkSessions()).map((s) => [s.streamId, s.delivery, s.owner]), [['clip-hls', 'local', 'alice-titles']])

    assert.equal((await records.uploadSnapshot('aaaa0001')).stages.find((s) => s.id === 's3-upload').status, 'success')
    assert.equal(await records.uploadSnapshot('ffffffff'), undefined)

    // And through the real module: the user sees their own events, the admin all of them.
    const titles = createTitles({ origin: '/nonexistent', records, reports: { get: async () => null } })
    const mine = await titles.get(alice, 'clip')
    assert.deepEqual(mine.events.map((e) => e.type), ['benchmark', 'upload'])
    assert.deepEqual((await titles.get(admin, 'clip')).events.map((e) => e.type), ['benchmark', 'run', 'upload'])
    assert.equal(mine.s3.present, true)
  })
})
