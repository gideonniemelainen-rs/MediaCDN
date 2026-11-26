import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { connectionFile, createShaperd, sameToken } from './shaperd.mjs'
import { createShaper } from './shaper.mjs'

const TOKEN = 'a'.repeat(64)
const calls = []
const run = async (step) => {
  const l = [step.cmd, ...step.args].join(' ')
  calls.push(l)
  if (l === 'cat /etc/pf.conf') return { code: 0, stdout: 'x\n', stderr: '' }
  if (l === 'ifconfig lo0') return { code: 0, stdout: 'lo0: mtu 16384', stderr: '' }
  if (l === 'pfctl -E') return { code: 0, stdout: '', stderr: 'Token : 7' }
  if (l === 'dnctl list') return { code: 0, stdout: '00001: unlimited\n00002: unlimited\n', stderr: '' }
  return { code: 0, stdout: '', stderr: '' }
}
let server, base, shaper, port

before(async () => {
  shaper = createShaper({ run })
  // Port 0 would make the Host check unknowable, so pick a free one first.
  const probe = (await import('node:net')).createServer()
  await new Promise((r) => probe.listen(0, '127.0.0.1', r))
  port = probe.address().port
  await new Promise((r) => probe.close(r))
  server = createShaperd({ shaper, token: TOKEN, port })
  await new Promise((r) => server.listen(port, '127.0.0.1', r))
  base = `http://127.0.0.1:${port}`
})
after(async () => {
  await shaper.close()
  server.close()
  server.closeAllConnections()
})

const call = (path, { method = 'GET', body, headers = {} } = {}) =>
  fetch(base + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { Authorization: `Bearer ${TOKEN}`, ...headers } })

describe('who may call', () => {
  test('a call without the token, or with another, is refused and changes nothing', async () => {
    const before = calls.length
    for (const headers of [{}, { Authorization: 'Bearer nope' }, { Authorization: TOKEN }, { Authorization: `Bearer ${TOKEN}x` }]) {
      const res = await fetch(`${base}/conditions`, { method: 'PUT', headers, body: JSON.stringify({ profile: '3g' }) })
      assert.equal(res.status, 401)
    }
    assert.equal(calls.length, before)
  })
  test('a browser\'s request is refused even with the token: Origin and Sec-Fetch-Site', async () => {
    for (const headers of [{ Origin: 'http://localhost:5173' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-origin' }]) {
      const res = await call('/status', { headers })
      assert.equal(res.status, 403, JSON.stringify(headers))
    }
  })
  test('a program\'s fetch, which sends Sec-Fetch-Mode but no Origin, is let in', async () => {
    assert.equal((await call('/status')).status, 200)
  })
  test('a Host that is not loopback and this port is refused (DNS rebinding)', async () => {
    const res = await new Promise((resolve, reject) => {
      import('node:http').then(({ request }) => {
        const r = request({ host: '127.0.0.1', port, path: '/status', headers: { Host: 'evil.example', Authorization: `Bearer ${TOKEN}` } }, (x) => resolve(x.statusCode))
        r.on('error', reject)
        r.end()
      })
    })
    assert.equal(res, 403)
  })
  test('sameToken compares strings of every length without throwing', () => {
    assert.equal(sameToken('abc', 'abc'), true)
    assert.equal(sameToken('abc', 'abd'), false)
    assert.equal(sameToken('abc', 'abcd'), false)
    assert.equal(sameToken('', ''), true)
  })
})

describe('driving the shaper', () => {
  test('a profile or explicit conditions are applied and acknowledged; off turns shaping off', async () => {
    const res = await call('/conditions', { method: 'PUT', body: { profile: '3g' } })
    assert.equal(res.status, 200)
    const ack = await res.json()
    assert.equal(ack.profile, '3g')
    assert.equal(ack.conditions.rttMs, 150)
    assert.equal(typeof ack.appliedAt, 'number')
    assert.ok(calls.includes('dnctl pipe 2 config delay 75ms plr 0.0100 bw 1600Kbit/s'))
    const live = await call('/conditions', { method: 'PUT', body: { conditions: { rttMs: 10, lossPct: 0, downKbps: 5000, upKbps: null, mtu: 1500 } } })
    assert.equal(live.status, 200)
    const status = await (await call('/status')).json()
    assert.equal(status.active, true)
    assert.equal(status.conditions.downKbps, 5000)
    assert.equal(status.readback.pipes, 2)
    assert.equal((await call('/conditions', { method: 'DELETE' })).status, 200)
    assert.equal((await (await call('/status')).json()).active, false)
  })
  test('refuses invalid conditions with the reason per field, and runs nothing', async () => {
    const before = calls.length
    const res = await call('/conditions', { method: 'PUT', body: { conditions: { rttMs: 99999, lossPct: 0, downKbps: null, upKbps: null, mtu: null } } })
    assert.equal(res.status, 400)
    assert.match((await res.json()).errors['conditions.rttMs'], /from 0 to 2000/)
    assert.equal((await call('/conditions', { method: 'PUT', body: { profile: 'x; rm -rf /' } })).status, 400)
    assert.equal((await call('/conditions', { method: 'PUT', body: { shell: 'ls' } })).status, 400)
    assert.equal(calls.length, before)
  })
  test('a schedule is started, can be cancelled, and is refused when invalid', async () => {
    const started = await call('/schedule', { method: 'POST', body: { steps: [{ atSec: 0, profile: 'broadband' }, { atSec: 600, profile: '3g' }] } })
    assert.equal(started.status, 202)
    assert.deepEqual(await started.json(), { startedAt: (await (await call('/status')).json()).schedule.startedAt, changes: 2, lengthSec: 600 })
    assert.deepEqual(await (await call('/schedule', { method: 'DELETE' })).json(), { cancelled: true })
    assert.equal((await call('/schedule', { method: 'POST', body: { steps: [{ atSec: 5, profile: 'broadband' }] } })).status, 400)
    await call('/conditions', { method: 'DELETE' })
  })
  test('a failing system command is a 500 that says what failed', async () => {
    const bad = createShaper({ run: async (s) => (s.cmd === 'dnctl' ? { code: 1, stdout: '', stderr: 'permission denied' } : run(s)) })
    const p = (await import('node:net')).createServer()
    await new Promise((r) => p.listen(0, '127.0.0.1', r))
    const port2 = p.address().port
    await new Promise((r) => p.close(r))
    const s2 = createShaperd({ shaper: bad, token: TOKEN, port: port2 })
    await new Promise((r) => s2.listen(port2, '127.0.0.1', r))
    const res = await fetch(`http://127.0.0.1:${port2}/conditions`, { method: 'PUT', headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ profile: '3g' }) })
    s2.close()
    s2.closeAllConnections()
    assert.equal(res.status, 500)
    assert.match((await res.json()).error, /could not turn shaping on: configure the upload pipe failed \(permission denied\)/)
  })
  test('unknown paths and wrong methods', async () => {
    assert.equal((await call('/nope')).status, 404)
    assert.equal((await call('/conditions', { method: 'POST', body: {} })).status, 405)
    assert.equal((await call('/status', { method: 'PUT', body: {} })).status, 405)
  })
  test('a body that is not JSON, or too big, is a 4xx', async () => {
    const res = await fetch(`${base}/conditions`, { method: 'PUT', headers: { Authorization: `Bearer ${TOKEN}` }, body: '{nope' })
    assert.equal(res.status, 400)
    const big = await fetch(`${base}/conditions`, { method: 'PUT', headers: { Authorization: `Bearer ${TOKEN}` }, body: JSON.stringify({ profile: 'x'.repeat(20_000) }) })
    assert.equal(big.status, 413)
  })
})

describe('where the token goes', () => {
  test('to the invoking user\'s home, or wherever SHAPERD_FILE says; never for a name that is not a user name', () => {
    assert.equal(connectionFile({ SUDO_USER: 'gniemelainen' }), '/Users/gniemelainen/.mediacdn-shaperd.json')
    assert.equal(connectionFile({ SHAPERD_FILE: '/tmp/x.json', SUDO_USER: 'a' }), '/tmp/x.json')
    assert.equal(connectionFile({ SUDO_USER: '../../etc' }), null)
    assert.equal(connectionFile({}), null)
  })
})
