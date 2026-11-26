import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { createRateLimiter } from './auth.mjs'
import { createSessions } from './db/sessions.mjs'
import { createTitleRecords } from './db/title-records.mjs'
import { SKIP, openTestDb } from './db/testing.mjs'
import { createUploads } from './db/uploads.mjs'
import { createUsers } from './db/users.mjs'
import { createPipelineServer } from './server.mjs'
import { newJob } from './stages.mjs'
import { createTitles } from './titles.mjs'

const db = await openTestDb()

describe('GET /titles', { skip: !db && SKIP }, () => {
  let root
  const servers = []
  after(async () => {
    for (const s of servers) {
      s.close()
      s.closeAllConnections()
    }
    if (root) await rm(root, { recursive: true, force: true })
    await db?.close()
  })
  const listen = async (opts) => {
    const made = await createPipelineServer({ profile: { limits: { maxFileBytes: 1000 } }, steps: {}, ...opts })
    servers.push(made.server)
    await new Promise((r) => made.server.listen(0, '127.0.0.1', r))
    return `http://127.0.0.1:${made.server.address().port}/api/pipeline`
  }

  test('lists and opens Titles for the signed-in user, scoped as the module decides', async () => {
    root = await mkdtemp(join(tmpdir(), 'pipeline-titles-'))
    const origin = join(root, 'origin')
    for (const id of ['bbb', 'mine', 'theirs']) {
      await mkdir(join(origin, id), { recursive: true })
      await writeFile(join(origin, id, 'master.m3u8'), '#EXTM3U')
    }
    const users = createUsers(db.pool)
    await users.create({ username: 'admin', password: 'adminpass1', role: 'admin' })
    const pat = await users.create({ username: 'pat', password: 'patpass12' })
    const sam = await users.create({ username: 'sam', password: 'sampass12' })
    const uploads = createUploads(db.pool)
    const stages = [{ id: 'publish', label: 'Publish', needs: [] }]
    await uploads.upsert(newJob({ id: 'aaaa0001', meta: { name: 'mine.mov', userId: pat.id, outputId: 'mine' }, now: 1_000_000, stages }))
    await uploads.upsert(newJob({ id: 'aaaa0002', meta: { name: 'theirs.mov', userId: sam.id, outputId: 'theirs' }, now: 1_000_000, stages }))

    const auth = { users, sessions: createSessions(db.pool), limiter: createRateLimiter({ limit: 50 }), dbStatus: async () => null }
    const base = await listen({ work: join(root, 'work'), origin, auth, titles: createTitles({ origin, records: createTitleRecords(db.pool), reports: { get: async () => null } }) })
    const login = async (username, password) => {
      const res = await fetch(`${base}/auth/login`, { method: 'POST', body: JSON.stringify({ username, password }) })
      return { Cookie: `sid=${/sid=([^;]+)/.exec(res.headers.get('set-cookie'))[1]}` }
    }
    const asAdmin = await login('admin', 'adminpass1')
    const asPat = await login('pat', 'patpass12')
    const ids = async (who) => (await (await fetch(`${base}/titles`, { headers: who })).json()).titles.map((t) => t.id).sort()

    assert.equal((await fetch(`${base}/titles`)).status, 401, 'signed out')
    assert.deepEqual(await ids(asPat), ['bbb', 'mine'])
    assert.deepEqual(await ids(asAdmin), ['bbb', 'mine', 'theirs'])

    const one = await fetch(`${base}/titles/mine`, { headers: asPat })
    assert.equal(one.status, 200)
    assert.equal((await one.json()).events[0].id, 'aaaa0001')
    const analysis = await fetch(`${base}/titles/mine/analysis`, { headers: asPat })
    assert.equal(analysis.status, 200)
    const body = await analysis.json()
    assert.deepEqual([body.id, body.uploads.map((u) => u.id), body.benchmarks, body.sessions], ['mine', ['aaaa0001'], [], []])
    assert.equal((await fetch(`${base}/titles/theirs/analysis`, { headers: asPat })).status, 404)
    assert.equal((await fetch(`${base}/titles/theirs`, { headers: asPat })).status, 404, "another user's Title is missing, not forbidden")
    assert.equal((await fetch(`${base}/titles/Not_An_Id`, { headers: asPat })).status, 404)
    assert.equal((await fetch(`${base}/titles/mine`, { method: 'PUT', headers: asPat })).status, 405)
  })

  test('a server with no Titles module answers 404', async () => {
    const base = await listen({ work: join(root, 'work2'), origin: join(root, 'origin') })
    assert.equal((await fetch(`${base}/titles`)).status, 404)
  })

  test('re-packaging starts an upload job on the kept file, and only for someone who may', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-repackage-'))
    const work = join(dir, 'work')
    const origin = join(dir, 'origin')
    await mkdir(join(origin, 'mine'), { recursive: true })
    await writeFile(join(origin, 'mine', 'master.m3u8'), '#EXTM3U')
    await mkdir(join(origin, 'bbb'), { recursive: true })
    await writeFile(join(origin, 'bbb', 'master.m3u8'), '#EXTM3U')
    await mkdir(join(work, 'uploads', 'aaaa0001'), { recursive: true })
    await writeFile(join(work, 'uploads', 'aaaa0001', 'source.mov'), 'the video')

    await db.pool.query('TRUNCATE users CASCADE')
    const users = createUsers(db.pool)
    await users.create({ username: 'admin', password: 'adminpass1', role: 'admin' })
    const pat = await users.create({ username: 'pat', password: 'patpass12' })
    await users.create({ username: 'sam', password: 'sampass12' })
    const stages = [{ id: 'publish', label: 'Publish', needs: [] }]
    let finished = newJob({ id: 'aaaa0001', meta: { name: 'mine.mov', userId: pat.id, outputId: 'mine', bytes: 9, sha256: 'ab'.repeat(32) }, now: 1_000_000, stages })
    finished = { ...finished, status: 'success' }
    await createUploads(db.pool).upsert(finished)

    let release
    const held = new Promise((r) => (release = r))
    const quick = async () => ({ summary: 'ok' })
    const steps = { probe: async () => (await held, { summary: 'ok', out: { info: {} } }), validate: quick, normalise: quick, ladder: quick, package: quick, verify: quick, publish: quick }
    const auth = { users, sessions: createSessions(db.pool), limiter: createRateLimiter({ limit: 50 }), dbStatus: async () => null }
    const base = await listen({ work, origin, auth, steps, titles: createTitles({ origin, work, records: createTitleRecords(db.pool), reports: { get: async () => null } }) })
    const login = async (username, password) => {
      const res = await fetch(`${base}/auth/login`, { method: 'POST', body: JSON.stringify({ username, password }) })
      return { Cookie: `sid=${/sid=([^;]+)/.exec(res.headers.get('set-cookie'))[1]}` }
    }
    const [asPat, asSam] = [await login('pat', 'patpass12'), await login('sam', 'sampass12')]
    const post = (who, id, body) => fetch(`${base}/titles/${id}/repackage`, { method: 'POST', headers: who, body: JSON.stringify(body) })

    const detail = await (await fetch(`${base}/titles/mine`, { headers: asPat })).json()
    assert.deepEqual(detail.kept, { present: true, name: 'mine.mov', bytes: 9 })
    assert.deepEqual((await (await fetch(`${base}/titles/bbb`, { headers: asPat })).json()).kept, { present: false }, 'a sample has no upload to package again')

    assert.equal((await post(asSam, 'mine', { options: {} })).status, 404, "not sam's Title")
    assert.equal((await post(asPat, 'bbb', { options: {} })).status, 404, 'nothing kept for a sample')
    assert.equal((await post(asPat, 'mine', { options: { packager: 'bogus' } })).status, 400)
    const s3 = await post(asPat, 'mine', { options: { publishToS3: true } })
    assert.equal(s3.status, 400)
    assert.match(JSON.stringify(await s3.json()), /only an admin can publish to S3/)
    assert.equal((await fetch(`${base}/titles/mine/repackage`, { headers: asPat })).status, 405)

    const started = await post(asPat, 'mine', { options: { packager: 'ffmpeg' } })
    assert.equal(started.status, 202)
    const { id } = await started.json()
    const job = await (await fetch(`${base}/jobs/${id}`, { headers: asPat })).json()
    assert.equal(job.meta.outputId, 'mine', 'the same Title, so it is replaced')
    assert.deepEqual(job.meta.options, { packager: 'ffmpeg', publishToS3: false })
    assert.equal(job.meta.repackagedFrom, 'aaaa0001')
    assert.equal(job.meta.sha256, 'ab'.repeat(32))
    assert.equal(await readFile(join(work, 'uploads', id, 'source.mov'), 'utf8'), 'the video', 'the kept file is linked into the new job')
    assert.equal((await fetch(`${base}/jobs/${id}`, { headers: asSam })).status, 404)

    assert.equal((await post(asPat, 'mine', { options: {} })).status, 409, 'not while a job for the Title is running')
    release()
    await rm(dir, { recursive: true, force: true })
  })

  test('letting go of kept files and removing a Title, with who may and what must not race', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pipeline-retention-'))
    const work = join(dir, 'work')
    const origin = join(dir, 'origin')
    for (const id of ['mine', 'bbb']) {
      await mkdir(join(origin, id), { recursive: true })
      await writeFile(join(origin, id, 'master.m3u8'), '#EXTM3U')
    }
    await mkdir(join(work, 'uploads', 'aaaa0001'), { recursive: true })
    await writeFile(join(work, 'uploads', 'aaaa0001', 'source.mov'), 'the video')

    await db.pool.query('TRUNCATE users CASCADE')
    const users = createUsers(db.pool)
    await users.create({ username: 'admin', password: 'adminpass1', role: 'admin' })
    const pat = await users.create({ username: 'pat', password: 'patpass12' })
    await users.create({ username: 'sam', password: 'sampass12' })
    const stages = [{ id: 'publish', label: 'Publish', needs: [] }]
    await createUploads(db.pool).upsert({ ...newJob({ id: 'aaaa0001', meta: { name: 'mine.mov', userId: pat.id, outputId: 'mine', bytes: 9, sha256: 'ab'.repeat(32) }, now: 1_000_000, stages }), status: 'success' })

    let release
    const held = new Promise((r) => (release = r))
    const quick = async () => ({ summary: 'ok' })
    const steps = { probe: async () => (await held, { summary: 'ok', out: { info: {} } }), validate: quick, normalise: quick, ladder: quick, package: quick, verify: quick, publish: quick }
    const auth = { users, sessions: createSessions(db.pool), limiter: createRateLimiter({ limit: 50 }), dbStatus: async () => null }
    const base = await listen({ work, origin, auth, steps, titles: createTitles({ origin, work, records: createTitleRecords(db.pool), reports: { get: async () => null } }) })
    const login = async (username, password) => {
      const res = await fetch(`${base}/auth/login`, { method: 'POST', body: JSON.stringify({ username, password }) })
      return { Cookie: `sid=${/sid=([^;]+)/.exec(res.headers.get('set-cookie'))[1]}` }
    }
    const [asPat, asSam] = [await login('pat', 'patpass12'), await login('sam', 'sampass12')]
    const del = (who, path) => fetch(`${base}/titles/${path}`, { method: 'DELETE', headers: who })

    assert.equal((await fetch(`${base}/titles/mine`, { method: 'DELETE' })).status, 401, 'signed out')
    assert.equal((await del(asSam, 'mine/kept')).status, 404, "not sam's Title")
    assert.equal((await del(asSam, 'mine')).status, 404)
    assert.equal((await del(asPat, 'bbb')).status, 403, 'a sample is the admin\'s')
    assert.equal((await del(asPat, 'nope')).status, 404)
    assert.equal((await fetch(`${base}/titles/mine/kept`, { headers: asPat })).status, 405, 'kept files are only removed, never read, here')

    // While a job for the Title runs, nothing is removed.
    const started = await fetch(`${base}/titles/mine/repackage`, { method: 'POST', headers: asPat, body: JSON.stringify({ options: {} }) })
    assert.equal(started.status, 202)
    assert.equal((await del(asPat, 'mine/kept')).status, 409)
    assert.equal((await del(asPat, 'mine')).status, 409)
    release()
    await (async () => { for (let i = 0; i < 100 && (await (await fetch(`${base}/jobs`, { headers: asPat })).json()).jobs.some((j) => j.status !== 'success' && j.status !== 'failed'); i++) await new Promise((r) => setTimeout(r, 20)) })()

    const kept = await del(asPat, 'mine/kept')
    assert.equal(kept.status, 200)
    assert.ok((await kept.json()).freed >= 9)
    assert.equal((await post(asPat, 'mine')).status, 404, 'nothing left to package again from')
    const gone = await del(asPat, 'mine')
    assert.equal(gone.status, 200)
    assert.equal(existsSync(join(origin, 'mine')), false)
    assert.ok(existsSync(join(origin, 'bbb', 'master.m3u8')))
    assert.equal((await del(asPat, 'mine')).status, 404, 'nothing local is left to remove')
    await rm(dir, { recursive: true, force: true })

    function post(who, id) {
      return fetch(`${base}/titles/${id}/repackage`, { method: 'POST', headers: who, body: JSON.stringify({ options: {} }) })
    }
  })
})
