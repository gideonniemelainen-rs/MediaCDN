import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { test } from 'node:test'
import { CADDY_COMMAND, ORIGIN_COMMAND, createPreflight, tcpProbe } from './preflight.mjs'

const helper = (body) => ({ status: async () => ({ ok: body.available !== false, status: 200, body }) })
const probeOf = (up) => async (port) => up.includes(port)
const ALL = [8788, 8441, 8442, 8443]
const byId = (r) => Object.fromEntries(r.checks.map((c) => [c.id, c]))

test('everything up and shaping off is ready', async () => {
  const r = await createPreflight({ network: helper({ available: true, active: false }), probe: probeOf(ALL) }).check()
  assert.equal(r.ready, true)
  assert.deepEqual(r.checks.map((c) => [c.id, c.state]), [['helper', 'ok'], ['shaping', 'ok'], ['lab', 'ok'], ['origin', 'ok']])
})

test('Caddy not listening is a failure that names the ports, the symptom and the command', async () => {
  const r = await createPreflight({ network: helper({ available: true, active: false }), probe: probeOf([8788]) }).check()
  assert.equal(r.ready, false)
  const lab = byId(r).lab
  assert.equal(lab.state, 'fail')
  assert.match(lab.detail, /8441, 8442, 8443/)
  assert.match(lab.detail, /Shaka error 1002/)
  assert.equal(lab.fix, CADDY_COMMAND)
})

test('one lab port down names only that one', async () => {
  const r = await createPreflight({ network: helper({ available: true, active: false }), probe: probeOf([8788, 8441, 8443]) }).check()
  assert.match(byId(r).lab.detail, /nothing listening on 8442:/)
})

test('a helper that is not running fails with how to start it, and has no shaping check', async () => {
  const r = await createPreflight({ network: helper({ available: false, reason: 'the network helper has not been started', start: 'sudo node tools/shaperd.mjs' }), probe: probeOf(ALL) }).check()
  assert.equal(r.ready, false)
  assert.deepEqual(byId(r).helper, { id: 'helper', label: 'Network helper', state: 'fail', detail: 'the network helper has not been started', fix: 'sudo node tools/shaperd.mjs' })
  assert.equal(byId(r).shaping, undefined)
})

test('shaping already on is a warning, not a failure', async () => {
  const r = await createPreflight({ network: helper({ available: true, active: true }), probe: probeOf(ALL) }).check()
  assert.equal(r.ready, true)
  assert.equal(byId(r).shaping.state, 'warn')
})

test('the origin down fails with the command that starts the app', async () => {
  const r = await createPreflight({ network: helper({ available: true, active: false }), probe: probeOf([8441, 8442, 8443]) }).check()
  assert.deepEqual([byId(r).origin.state, byId(r).origin.fix], ['fail', ORIGIN_COMMAND])
})

test('the real probe tells a listening port from a closed one', async () => {
  const server = createServer().listen(0, '127.0.0.1')
  await new Promise((r) => server.once('listening', r))
  const { port } = server.address()
  assert.equal(await tcpProbe(port), true)
  await new Promise((r) => server.close(r))
  assert.equal(await tcpProbe(port), false)
})
