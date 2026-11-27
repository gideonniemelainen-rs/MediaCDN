import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { START_COMMAND, createNetwork } from './network.mjs'

const fileWith = async (content) => {
  const f = join(await mkdtemp(join(tmpdir(), 'net-')), 'shaperd.json')
  if (content !== undefined) await writeFile(f, content)
  return f
}
const answer = (status, body) => ({ ok: status < 400, status, json: async () => body })

test('without the helper\'s file the answer says how to start it, and nothing is called', async () => {
  const n = createNetwork({ file: await fileWith(), fetchFn: async () => assert.fail('must not call') })
  const r = await n.status()
  assert.equal(r.status, 503)
  assert.deepEqual(r.body, { available: false, reason: 'the network helper has not been started', start: START_COMMAND })
})

test('a file that is not the helper\'s is treated as no helper', async () => {
  for (const bad of ['nope', '{}', '{"port":"x","token":"t"}', '{"port":8791,"token":""}']) {
    const r = await createNetwork({ file: await fileWith(bad), fetchFn: async () => assert.fail('must not call') }).status()
    assert.equal(r.body.available, false, bad)
  }
})

test('a helper that does not answer is unavailable, not an error', async () => {
  const r = await createNetwork({ file: await fileWith('{"port":8791,"token":"t"}'), fetchFn: async () => { throw new Error('ECONNREFUSED') } }).status()
  assert.equal(r.ok, false)
  assert.equal(r.body.available, false)
  assert.match(r.body.reason, /not answering/)
})

test('calls go to the helper\'s port with its token, and the body is forwarded as JSON', async () => {
  const seen = []
  const n = createNetwork({ file: await fileWith('{"port":9001,"token":"secret"}'), fetchFn: async (url, o) => (seen.push({ url, ...o }), answer(200, { active: true })) })
  const r = await n.apply({ profile: '3g' })
  assert.deepEqual(r, { ok: true, status: 200, body: { available: true, active: true } })
  assert.equal(seen[0].url, 'http://127.0.0.1:9001/conditions')
  assert.equal(seen[0].method, 'PUT')
  assert.equal(seen[0].headers.Authorization, 'Bearer secret')
  assert.equal(seen[0].body, '{"profile":"3g"}')
  await n.off()
  assert.equal(seen[1].method, 'DELETE')
  assert.equal(seen[1].body, undefined)
  await n.schedule({ steps: [] })
  await n.cancelSchedule()
  await n.status()
  assert.deepEqual(seen.slice(2).map((s) => `${s.method} ${s.url.slice(21)}`), ['POST /schedule', 'DELETE /schedule', 'GET /status'])
})

test('a refusal from the helper keeps its status and message', async () => {
  const n = createNetwork({ file: await fileWith('{"port":9001,"token":"t"}'), fetchFn: async () => answer(400, { error: 'rttMs must be 0–2000' }) })
  assert.deepEqual(await n.apply({ conditions: {} }), { ok: false, status: 400, body: { error: 'rttMs must be 0–2000' } })
})
