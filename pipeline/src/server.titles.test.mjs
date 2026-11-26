import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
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
    assert.equal((await fetch(`${base}/titles/mine`, { method: 'DELETE', headers: asPat })).status, 405)
  })

  test('a server with no Titles module answers 404', async () => {
    const base = await listen({ work: join(root, 'work2'), origin: join(root, 'origin') })
    assert.equal((await fetch(`${base}/titles`)).status, 404)
  })
})
