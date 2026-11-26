import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { createRuns } from './db/runs.mjs'
import { SKIP, openTestDb } from './db/testing.mjs'
import { createUsers } from './db/users.mjs'
import { createRunReports } from './run-reports.mjs'
import { finishStage, newJob, startStage } from './stages.mjs'

const db = await openTestDb()

describe('kept benchmark reports', { skip: !db && SKIP }, () => {
  let work
  after(async () => {
    if (work) await rm(work, { recursive: true, force: true })
    await db?.close()
  })
  const report = { generatedAt: 'x', config: { slug: 'bbb' }, results: { local: { requests: 3 } } }
  const writeReport = async (id, r = report) => {
    await mkdir(join(work, 'runs', id), { recursive: true })
    await writeFile(join(work, 'runs', id, 'report.json'), JSON.stringify(r))
  }
  const benchJob = async (id, { status = 'success', workflow = 'bench', dryRun = false } = {}) => {
    let j = newJob({ id, meta: { workflow, name: workflow, params: { slug: 'bbb' }, dryRun, userId: owner.id }, now: 1_000_000, stages: [{ id: 'run', label: 'Run', needs: [] }] })
    j = startStage(j, 'run', 1_000_010)
    return status === 'success' ? finishStage(j, 'run', { summary: 'ok' }, 1_000_100) : finishStage(j, 'run', { status: 'failed', summary: 'x', result: { code: 'E_X' } }, 1_000_100)
  }
  let owner, repo, reports

  test('setup', async () => {
    work = await mkdtemp(join(tmpdir(), 'run-reports-'))
    owner = await createUsers(db.pool).create({ username: 'rep-admin', password: 'a-long-enough-password', role: 'admin' })
    repo = createRuns(db.pool)
    reports = createRunReports({ work, repo })
  })

  test('a report survives the removal of its run directory', async () => {
    await writeReport('aaaa0001')
    const job = await benchJob('aaaa0001')
    await reports.recording(repo).upsert(job)
    await rm(join(work, 'runs', 'aaaa0001'), { recursive: true })
    assert.deepEqual(await reports.get('aaaa0001'), { schemaVersion: 1, report })
  })

  test('only a successful, real benchmark run keeps a report', async () => {
    for (const [id, over] of [['aaaa0002', { status: 'failed' }], ['aaaa0003', { workflow: 'package-title' }], ['aaaa0004', { dryRun: true }]]) {
      await writeReport(id)
      await reports.recording(repo).upsert(await benchJob(id, over))
      assert.equal(await repo.getReport(id), undefined, id)
    }
  })

  test('a run from before reports were kept is found in its file and kept from then on', async () => {
    await writeReport('aaaa0005')
    await repo.upsert(await benchJob('aaaa0005'))
    assert.equal(await repo.getReport('aaaa0005'), undefined)
    assert.deepEqual((await reports.get('aaaa0005')).report, report)
    await rm(join(work, 'runs', 'aaaa0005'), { recursive: true })
    assert.deepEqual((await reports.get('aaaa0005')).report, report, 'kept by the first read')
  })

  test('a run with no report anywhere has none, and a bad id is not read from disk', async () => {
    assert.equal(await reports.get('aaaa0099'), null)
    assert.equal(await reports.get('../../etc'), null)
  })

  test('a report that cannot be stored is logged and does not fail the run record', async () => {
    const failing = createRunReports({ work, repo: { ...repo, saveReport: async () => { throw new Error('disk full') } } })
    await writeReport('aaaa0006')
    const errors = []
    const orig = console.error
    console.error = (m) => errors.push(m)
    try {
      assert.equal(await failing.recording(repo).upsert(await benchJob('aaaa0006')), true)
    } finally {
      console.error = orig
    }
    assert.match(errors[0], /could not keep the report of run aaaa0006: disk full/)
  })

  test('saving again replaces the earlier copy', async () => {
    await repo.saveReport('aaaa0007', { n: 1 })
    await repo.saveReport('aaaa0007', { n: 2 })
    assert.deepEqual((await repo.getReport('aaaa0007')).report, { n: 2 })
    assert.equal((await db.pool.query(`SELECT count(*) AS n FROM artifacts WHERE owner_id = 'aaaa0007'`)).rows[0].n, '1')
  })
})
