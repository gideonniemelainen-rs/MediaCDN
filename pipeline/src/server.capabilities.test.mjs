import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { createRateLimiter } from './auth.mjs'
import { createSessions } from './db/sessions.mjs'
import { SKIP, openTestDb } from './db/testing.mjs'
import { createUsers, seedAdmin } from './db/users.mjs'
import { createPipelineServer } from './server.mjs'

const db = await openTestDb()
const quick = async () => ({ summary: 'ok' })
const steps = { probe: quick, validate: quick, normalise: quick, ladder: quick, package: quick, verify: quick, publish: quick }
const FOUND = {
  packagers: { ffmpeg: { available: true }, shaka: { available: false, reason: 'Docker was not found: the Shaka packager runs in a container, so Docker must be installed' } },
  s3: { available: true, bucket: 'secret-ish-bucket', profile: 'mediacdn-uploader' },
}

describe('GET /capabilities', { skip: !db && SKIP }, () => {
  const cleanup = []
  after(async () => {
    for (const f of cleanup) await f()
    await db?.close()
  })

  async function start({ withCapabilities = true } = {}) {
    const root = await mkdtemp(join(tmpdir(), 'pipeline-caps-'))
    const users = createUsers(db.pool)
    await db.pool.query('TRUNCATE users CASCADE')
    await seedAdmin(users)
    await users.create({ username: 'bob', password: 'a-long-enough-password', role: 'user' })
    const auth = { users, sessions: createSessions(db.pool), limiter: createRateLimiter({ limit: 50 }), dbStatus: async () => null }
    const { server } = await createPipelineServer({
      work: join(root, 'work'), origin: join(root, 'origin'), profile: { limits: { maxFileBytes: 1000 } }, steps, auth,
      ...(withCapabilities && { capabilities: { probe: async () => FOUND } }),
    })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    cleanup.push(async () => { server.close(); server.closeAllConnections(); await rm(root, { recursive: true, force: true }) })
    const base = `http://127.0.0.1:${server.address().port}/api/pipeline`
    const login = async (username, password) => {
      const res = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })
      return { Cookie: `sid=${/sid=([^;]+)/.exec(res.headers.get('set-cookie'))[1]}` }
    }
    return { get: (headers) => fetch(`${base}/capabilities`, { headers }), admin: await login('admin', 'admin'), bob: await login('bob', 'a-long-enough-password') }
  }

  test('an admin sees every packager and the S3 setup, bucket included', async () => {
    const t = await start()
    const body = await (await t.get(t.admin)).json()
    assert.equal(body.canPublishToS3, true)
    assert.deepEqual(body.packagers, FOUND.packagers)
    assert.deepEqual(body.s3, FOUND.s3)
  })

  test('anyone else sees the packagers, and is told S3 is not for them without learning the bucket', async () => {
    const t = await start()
    const body = await (await t.get(t.bob)).json()
    assert.equal(body.canPublishToS3, false)
    assert.deepEqual(body.packagers, FOUND.packagers)
    assert.deepEqual(body.s3, { available: false, reason: 'only an admin can publish to S3' })
    assert.ok(!JSON.stringify(body).includes('secret-ish-bucket'))
  })

  test('it needs a session, and a server with no capabilities has no such route', async () => {
    const t = await start()
    assert.equal((await t.get({})).status, 401)
    const none = await start({ withCapabilities: false })
    assert.equal((await none.get(none.admin)).status, 404)
  })
})
