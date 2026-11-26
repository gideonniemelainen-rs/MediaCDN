import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, test } from 'node:test'
import { encodeUploadOptions } from '../../shared/src/upload-options.ts'
import { createRateLimiter } from './auth.mjs'
import { createSessions } from './db/sessions.mjs'
import { SKIP, openTestDb } from './db/testing.mjs'
import { createUsers, seedAdmin } from './db/users.mjs'
import { createPipelineServer } from './server.mjs'
import { uploadHandoff } from './steps.mjs'

const cleanup = []
after(() => Promise.all(cleanup.map((f) => f())))

const quick = (summary) => async () => ({ summary })
const steps = (log = []) => ({
  probe: async () => ({ out: { info: {} } }), validate: async () => ({ out: { verdict: {} } }),
  normalise: async () => ({ out: { mezzanine: '/m', fps: 30 } }), ladder: async () => ({ out: { ladder: {} } }),
  package: quick('packaged'), verify: quick('verified'), publish: quick('published'),
  's3-review': async () => (log.push('review'), { status: 'awaiting', summary: 'would upload 5 files (12M)', result: { files: 5, size: '12M' } }),
  's3-upload': async () => (log.push('upload'), { summary: 'uploaded' }), 's3-index': async () => (log.push('index'), { summary: 'indexed' }),
})

async function start({ auth } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'pipeline-gate-'))
  const log = []
  const { server, manager } = await createPipelineServer({
    work: join(root, 'work'), origin: join(root, 'origin'), profile: { limits: { maxFileBytes: 1000 } },
    steps: steps(log), handoffFor: uploadHandoff, ...(auth && { auth }),
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  cleanup.push(async () => { server.close(); server.closeAllConnections(); await rm(root, { recursive: true, force: true }) })
  const base = `http://127.0.0.1:${server.address().port}/api/pipeline`
  const upload = (headers = {}) =>
    fetch(`${base}/uploads`, { method: 'POST', headers: { 'X-Filename': 'clip.mov', 'X-Upload-Options': encodeUploadOptions({ packager: 'default', publishToS3: true }), ...headers }, body: 'x'.repeat(100) })
  const answer = (id, what, headers = {}, method = 'POST') => fetch(`${base}/jobs/${id}/${what}`, { method, headers })
  const job = async (id, headers = {}) => (await manager.idle(), (await fetch(`${base}/jobs/${id}`, { headers })).json())
  return { base, upload, answer, job, log, manager }
}

test('a job waiting at the gate can be confirmed over HTTP, once, and then finishes', async () => {
  const t = await start()
  const { id } = await (await t.upload()).json()
  const waiting = await t.job(id)
  assert.equal(waiting.status, 'awaiting')
  assert.equal(waiting.stages.find((s) => s.id === 's3-review').status, 'awaiting')

  const res = await t.answer(id, 'confirm')
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.equal(body.stages.find((s) => s.id === 's3-review').status, 'success')
  assert.ok(!('userId' in body.meta) && !('source' in body.meta), 'the snapshot is the public one')
  const done = await t.job(id)
  assert.equal(done.status, 'success')
  assert.deepEqual(t.log, ['review', 'upload', 'index'])

  const again = await t.answer(id, 'confirm')
  assert.equal(again.status, 409)
  assert.match((await again.json()).error, /not waiting/)
})

test('declining over HTTP ends the job without uploading', async () => {
  const t = await start()
  const { id } = await (await t.upload()).json()
  await t.job(id)
  assert.equal((await t.answer(id, 'decline')).status, 200)
  const done = await t.job(id)
  assert.equal(done.status, 'success')
  assert.equal(done.stages.find((s) => s.id === 's3-review').status, 'declined')
  assert.equal(done.stages.find((s) => s.id === 's3-upload').status, 'skipped')
  assert.deepEqual(t.log, ['review'])
})

test('an unknown job is 404, a job that is not waiting is 409, and the routes only take POST', async () => {
  const t = await start()
  assert.equal((await t.answer('ffffffff', 'confirm')).status, 404)
  assert.equal((await t.answer('../x', 'confirm')).status, 405, 'not a route at all: the API\'s answer to any other POST')
  const { id } = await (await t.upload()).json()
  await t.job(id)
  assert.equal((await t.answer(id, 'confirm', {}, 'GET')).status, 405)
  assert.equal((await t.answer(id, 'approve')).status, 405, 'only confirm and decline are routes')
  const plain = await (await t.upload({ 'X-Upload-Options': encodeUploadOptions({ packager: 'default', publishToS3: false }) })).json()
  await t.job(plain.id)
  assert.equal((await t.answer(plain.id, 'confirm')).status, 409)
})

test('the event stream shows the wait and then the finish', async () => {
  const t = await start()
  const { id } = await (await t.upload()).json()
  await t.job(id)
  const res = await fetch(`${t.base}/jobs/${id}/events`)
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  const read = async (until) => {
    while (!until.test(text)) {
      const { value, done } = await reader.read()
      if (done) break
      text += decoder.decode(value)
    }
  }
  await read(/"status":"awaiting"/)
  assert.match(text, /"status":"awaiting"/)
  await t.answer(id, 'confirm')
  await read(/event: done/)
  assert.match(text, /"status":"success"/)
  assert.match(text, /event: done/)
})

const db = await openTestDb()
describe('who may answer', { skip: !db && SKIP }, () => {
  // Servers first, then the database they use: closing the schema under a running server leaves the process waiting.
  after(async () => {
    await Promise.all(cleanup.splice(0).map((f) => f()))
    await db?.close()
  })
  test('only the job\'s owner or an admin, and only signed in', async () => {
    const users = createUsers(db.pool)
    await db.pool.query('TRUNCATE users CASCADE')
    await seedAdmin(users)
    await users.create({ username: 'bob', password: 'a-long-enough-password', role: 'user' })
    const auth = { users, sessions: createSessions(db.pool), limiter: createRateLimiter({ limit: 50 }), dbStatus: async () => null }
    const t = await start({ auth })
    const login = async (username, password) => {
      const res = await fetch(`${t.base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })
      return { Cookie: `sid=${/sid=([^;]+)/.exec(res.headers.get('set-cookie'))[1]}` }
    }
    const admin = await login('admin', 'admin')
    const bob = await login('bob', 'a-long-enough-password')
    const { id } = await (await t.upload(admin)).json()
    await t.job(id, admin)
    assert.equal((await t.answer(id, 'confirm')).status, 401, 'signed out')
    assert.equal((await t.answer(id, 'confirm', bob)).status, 404, 'another user\'s job is reported as missing')
    assert.equal((await t.answer(id, 'decline', bob)).status, 404)
    assert.equal((await t.job(id, admin)).status, 'awaiting', 'nothing changed')
    assert.equal((await t.answer(id, 'confirm', admin)).status, 200)
    const done = await t.job(id, admin)
    assert.equal(done.status, 'success')
    assert.equal(done.stages.find((s) => s.id === 's3-review').result.by, 'admin', 'who confirmed is on the record')
  })
})
