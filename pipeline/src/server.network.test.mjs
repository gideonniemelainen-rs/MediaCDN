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
const roots = []
after(async () => {
  for (const r of roots) await rm(r, { recursive: true, force: true })
  await db?.close()
})

const fakeNetwork = (calls) => {
  const reply = (name) => async (arg) => (calls.push([name, arg]), { ok: true, status: 200, body: { available: true, active: name === 'apply' } })
  return { status: reply('status'), apply: reply('apply'), off: reply('off'), schedule: reply('schedule'), cancelSchedule: reply('cancelSchedule') }
}

async function start(extra) {
  const root = await mkdtemp(join(tmpdir(), 'pipeline-net-'))
  roots.push(root)
  const { server } = await createPipelineServer({ work: join(root, 'work'), origin: join(root, 'origin'), profile: { limits: { maxFileBytes: 1000 } }, steps, ...extra })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  after(() => { server.close(); server.closeAllConnections() })
  return `http://127.0.0.1:${server.address().port}/api/pipeline`
}
const send = (base, method, path, body) => fetch(base + path, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })

test('each /network route reaches the helper with what the page sent, and answers with the helper\'s status and body', async () => {
  const calls = []
  const base = await start({ network: fakeNetwork(calls) })
  assert.deepEqual(await (await send(base, 'GET', '/network')).json(), { available: true, active: false })
  assert.equal((await send(base, 'PUT', '/network/conditions', { profile: '3g' })).status, 200)
  await send(base, 'DELETE', '/network/conditions')
  await send(base, 'POST', '/network/schedule', { steps: [] })
  await send(base, 'DELETE', '/network/schedule')
  assert.deepEqual(calls, [['status', undefined], ['apply', { profile: '3g' }], ['off', undefined], ['schedule', { steps: [] }], ['cancelSchedule', undefined]])
})

test('preflight is answered by the preflight module, admin only like the rest, and absent without one', async () => {
  const base = await start({ network: fakeNetwork([]), preflight: { check: async () => ({ ready: false, checks: [{ id: 'lab', state: 'fail' }] }) } })
  const r = await send(base, 'GET', '/network/preflight')
  assert.equal(r.status, 200)
  assert.deepEqual(await r.json(), { ready: false, checks: [{ id: 'lab', state: 'fail' }] })
  assert.equal((await send(await start({ network: fakeNetwork([]) }), 'GET', '/network/preflight')).status, 404)
})

test('wrong methods and unknown paths are refused, and without a helper module there is no /network', async () => {
  const base = await start({ network: fakeNetwork([]) })
  assert.equal((await send(base, 'POST', '/network')).status, 405)
  assert.equal((await send(base, 'GET', '/network/conditions')).status, 405)
  assert.equal((await send(base, 'GET', '/network/nope')).status, 404)
  assert.equal((await send(await start({}), 'GET', '/network')).status, 404)
})

test('a helper that is down is a 503 that says how to start it', async () => {
  const down = { status: async () => ({ ok: false, status: 503, body: { available: false, reason: 'not started', start: 'sudo node tools/shaperd.mjs' } }) }
  const r = await send(await start({ network: down }), 'GET', '/network')
  assert.equal(r.status, 503)
  assert.equal((await r.json()).start, 'sudo node tools/shaperd.mjs')
})

describe('who may shape the network', { skip: !db && SKIP }, () => {
  test('only an admin; anyone else is refused before the helper is touched', async () => {
    const users = createUsers(db.pool)
    await db.pool.query('TRUNCATE users CASCADE')
    await seedAdmin(users)
    await users.create({ username: 'bob', password: 'a-long-enough-password', role: 'user' })
    const auth = { users, sessions: createSessions(db.pool), limiter: createRateLimiter({ limit: 50 }), dbStatus: async () => null }
    const calls = []
    const base = await start({ auth, network: fakeNetwork(calls) })
    const login = async (username, password) => {
      const res = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })
      return { Cookie: `sid=${/sid=([^;]+)/.exec(res.headers.get('set-cookie'))[1]}`, 'Content-Type': 'application/json' }
    }
    assert.equal((await fetch(`${base}/network`)).status, 401)
    const bob = await login('bob', 'a-long-enough-password')
    assert.equal((await fetch(`${base}/network/conditions`, { method: 'PUT', headers: bob, body: '{"profile":"3g"}' })).status, 403)
    assert.deepEqual(calls, [])
    const admin = await login('admin', 'admin')
    assert.equal((await fetch(`${base}/network`, { headers: admin })).status, 200)
    assert.equal(calls.length, 1)
  })
})
