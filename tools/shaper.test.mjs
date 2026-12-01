import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { expandSchedule, validateSchedule } from '../shared/src/net-profiles.ts'
import { ShaperError, createShaper } from './shaper.mjs'

const c = (over = {}) => ({ rttMs: 80, lossPct: 1, downKbps: null, upKbps: null, mtu: null, ...over })
const line = (s) => [s.cmd, ...s.args].join(' ')

/** A runner that records every command and answers like the tools do; `fail(line)` makes a command fail. */
function fakeRun({ fail = () => false, mtu = 16384 } = {}) {
  const calls = []
  const run = async (step) => {
    const l = line(step)
    calls.push(l)
    if (fail(l)) return { code: 1, stdout: '', stderr: 'boom' }
    if (l === 'cat /etc/pf.conf') return { code: 0, stdout: 'scrub-anchor "com.apple/*"\n', stderr: '' }
    if (l === 'ifconfig lo0') return { code: 0, stdout: `lo0: flags=8049<UP> mtu ${mtu}\n`, stderr: '' }
    if (l === 'pfctl -E') return { code: 0, stdout: '', stderr: 'pf enabled\nToken : 4242\n' }
    if (l === 'dnctl list') return { code: 0, stdout: '00001: unlimited 0 ms burst 0\n00002: unlimited 0 ms burst 0\n', stderr: '' }
    if (l.startsWith('pfctl -a mediacdn-lab -s rules')) return { code: 0, stdout: 'dummynet in quick x pipe 1\ndummynet in quick y pipe 2\n', stderr: '' }
    return { code: 0, stdout: '', stderr: '' }
  }
  return { run, calls, took: (from = 0) => calls.slice(from) }
}

/** A clock that only moves when told to, running the timers that fall due, in order. */
function fakeClock() {
  let now = 1_000_000
  let seq = 0
  const timers = new Map()
  const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)) }
  return {
    now: () => now,
    setTimeout: (fn, ms) => (timers.set(++seq, { at: now + ms, fn }), seq),
    clearTimeout: (h) => void timers.delete(h),
    pending: () => timers.size,
    async advance(ms) {
      const target = now + ms
      for (;;) {
        const due = [...timers.entries()].filter(([, t]) => t.at <= target).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        now = due[1].at
        due[1].fn()
        await flush()
      }
      now = target
      await flush()
    },
  }
}

const make = (over = {}) => {
  const f = fakeRun(over.run)
  const clock = fakeClock()
  const logs = []
  const shaper = createShaper({ run: f.run, clock, log: (m) => logs.push(m), ...over.opts })
  return { shaper, f, clock, logs }
}

describe('turning on, changing and off', () => {
  test('the first conditions turn shaping on; later ones reconfigure the live pipes only', async () => {
    const { shaper, f } = make()
    const ack = await shaper.apply(c(), { profile: 'custom' })
    assert.deepEqual(ack.conditions, c())
    assert.equal(shaper.active, true)
    assert.ok(f.calls.includes('pfctl -E'))
    const before = f.calls.length
    await shaper.apply(c({ downKbps: 1000 }))
    assert.deepEqual(f.took(before), ['dnctl pipe 1 config delay 40ms plr 0.0100', 'dnctl pipe 2 config delay 40ms plr 0.0100 bw 1000Kbit/s'])
  })
  test('another link mode is a fresh turn-on, the same one is a change in place, and off goes back to shared', async () => {
    const { shaper, f } = make()
    assert.equal((await shaper.apply(c(), { link: 'own' })).link, 'own')
    assert.equal(f.calls.filter((l) => l.startsWith('dnctl pipe')).length, 6)
    let before = f.calls.length
    await shaper.apply(c({ rttMs: 20 }), { link: 'own' })
    assert.ok(!f.took(before).some((l) => l.startsWith('pfctl')), 'same link: pipes only')
    await shaper.apply(c({ rttMs: 30 }))
    assert.equal((await shaper.status()).link, 'own', 'no link given keeps the current one')
    before = f.calls.length
    assert.equal((await shaper.apply(c(), { link: 'shared' })).link, 'shared')
    const took = f.took(before)
    assert.ok(took.indexOf('dnctl -q flush') < took.indexOf('pfctl -E'), 'the own-link pipes are removed before the shared ones are made')
    assert.equal(took.filter((l) => l.startsWith('dnctl pipe')).length, 2)
    await shaper.off()
    assert.equal((await shaper.status()).link, 'shared')
  })
  test('the MTU is read before it is first changed, and put back when shaping ends', async () => {
    const { shaper, f } = make({ run: { mtu: 16384 } })
    await shaper.apply(c({ mtu: 1500 }))
    assert.ok(f.calls.indexOf('ifconfig lo0') < f.calls.indexOf('ifconfig lo0 mtu 1500'))
    await shaper.off()
    assert.equal(f.calls.at(-1), 'ifconfig lo0 mtu 16384')
    assert.ok(f.calls.includes('pfctl -q -X 4242'), 'pf is released with the token it gave')
  })
  test('unshaped conditions are "off", and off is acknowledged with the time', async () => {
    const { shaper, f } = make()
    await shaper.apply(c())
    const ack = await shaper.apply({ rttMs: 0, lossPct: 0, downKbps: null, upKbps: null, mtu: null })
    assert.equal(shaper.active, false)
    assert.equal(ack.profile, null)
    assert.ok(f.calls.includes('dnctl -q flush'))
  })
  test('every applied change is announced to listeners, with the conditions and when', async () => {
    const { shaper, clock } = make()
    const seen = []
    const stop = shaper.onApplied((a) => seen.push(a))
    await shaper.apply(c(), { profile: '3g' })
    await clock.advance(5000)
    await shaper.apply(c({ rttMs: 10 }))
    stop()
    await shaper.off()
    assert.deepEqual(seen.map((a) => [a.profile, a.conditions.rttMs]), [['3g', 80], [null, 10]])
    assert.equal(seen[1].appliedAt - seen[0].appliedAt, 5000)
  })
  test('operations never interleave their commands', async () => {
    const { shaper, f } = make()
    await Promise.all([shaper.apply(c()), shaper.apply(c({ rttMs: 20 })), shaper.apply(c({ rttMs: 30 }))])
    const pipes = f.calls.filter((l) => l.startsWith('dnctl pipe 1'))
    assert.deepEqual(pipes.map((l) => /delay (\d+)ms/.exec(l)[1]), ['40', '10', '15'])
  })
})

describe('failures leave nothing half-applied', () => {
  test('a failed turn-on is undone and reported with what failed', async () => {
    const { shaper, f } = make({ run: { fail: (l) => l.startsWith('pfctl -q -a mediacdn-lab') } })
    await assert.rejects(shaper.apply(c()), (e) => e instanceof ShaperError && /load the lab rules failed \(boom\)/.test(e.message))
    assert.equal(shaper.active, false)
    assert.ok(f.calls.includes('dnctl -q flush'), 'the pipes it made are removed')
  })
  test('if undoing also fails, it says to run shape.sh off', async () => {
    const { shaper } = make({ run: { fail: (l) => l.startsWith('pfctl -q -a mediacdn-lab') || l === 'dnctl -q flush' } })
    await assert.rejects(shaper.apply(c()), /run "sudo bash tools\/shape.sh off"/)
  })
  test('a failed turn-off is an error and keeps what the next try needs', async () => {
    let failing = true
    const { shaper, f } = make({ run: { fail: (l) => failing && l === 'dnctl -q flush' } })
    await shaper.apply(c({ mtu: 1500 }))
    await assert.rejects(shaper.off(), (e) => /could not turn shaping off: remove the pipes/.test(e.message) && e.failures.length === 1)
    assert.equal(shaper.active, true, 'it is still on as far as it knows')
    failing = false
    await shaper.off()
    assert.equal(shaper.active, false)
    assert.ok(f.calls.filter((l) => l === 'pfctl -q -X 4242').length === 2, 'the token was kept for the second try')
  })
  test('every off step is attempted even when an early one fails', async () => {
    const { shaper, f } = make({ run: { fail: (l) => l.startsWith('pfctl -a mediacdn-lab -F') } })
    await shaper.apply(c())
    const before = f.calls.length
    await assert.rejects(shaper.off())
    assert.ok(f.took(before).includes('dnctl -q flush') && f.took(before).includes('pfctl -q -f /etc/pf.conf'))
  })
  test('a failed change of conditions is an error and leaves the earlier conditions recorded', async () => {
    let failing = false
    const { shaper } = make({ run: { fail: (l) => failing && l.startsWith('dnctl pipe 2') } })
    await shaper.apply(c())
    failing = true
    await assert.rejects(shaper.apply(c({ rttMs: 10 })), /could not change the conditions/)
    assert.equal((await shaper.status()).conditions.rttMs, 80)
  })
  test('a runner that throws is a failure, not a crash', async () => {
    const shaper = createShaper({ run: async () => { throw new Error('spawn dnctl ENOENT') }, clock: fakeClock() })
    await assert.rejects(shaper.apply(c()), /could not read \/etc\/pf.conf|ENOENT/)
  })
})

describe('the dead-man timer', () => {
  test('shaping turns itself off when nothing has called for a while', async () => {
    const { shaper, f, clock, logs } = make({ opts: { deadManMs: 60_000 } })
    await shaper.apply(c())
    await clock.advance(59_000)
    assert.equal(shaper.active, true)
    await clock.advance(2_000)
    assert.equal(shaper.active, false)
    assert.ok(f.calls.includes('dnctl -q flush'))
    assert.match(logs.join('\n'), /dead-man timer ran out/)
    assert.ok((await shaper.status()).deadManFiredAt)
  })
  test('each call renews it', async () => {
    const { shaper, clock } = make({ opts: { deadManMs: 60_000 } })
    await shaper.apply(c())
    for (let i = 0; i < 5; i++) {
      await clock.advance(50_000)
      shaper.touch()
    }
    assert.equal(shaper.active, true)
    await clock.advance(61_000)
    assert.equal(shaper.active, false)
  })
  test('there is no timer while nothing is shaped, and status says when it would run out', async () => {
    const { shaper, clock } = make({ opts: { deadManMs: 60_000 } })
    shaper.touch()
    assert.equal(clock.pending(), 0)
    await shaper.apply(c())
    const s = await shaper.status()
    assert.equal(s.deadManExpiresAt, 1_000_000 + 60_000)
    await shaper.off()
    assert.equal(clock.pending(), 0)
  })
})

describe('schedules', () => {
  const points = (steps) => {
    const v = validateSchedule({ steps })
    assert.ok(v.ok, JSON.stringify(v))
    const e = expandSchedule(v.value)
    assert.ok(e.ok)
    return e.value
  }
  test('the first step is applied at once and the rest at their times, by the helper\'s own timers', async () => {
    const { shaper, clock } = make()
    const info = await shaper.startSchedule(points([{ atSec: 0, profile: 'broadband' }, { atSec: 20, profile: '3g' }, { atSec: 40, profile: 'none' }]))
    assert.deepEqual([info.changes, info.lengthSec], [3, 40])
    assert.equal((await shaper.status()).conditions.rttMs, 20)
    await clock.advance(19_000)
    assert.equal((await shaper.status()).conditions.rttMs, 20)
    await clock.advance(2_000)
    assert.equal((await shaper.status()).conditions.rttMs, 150)
    await clock.advance(20_000)
    const s = await shaper.status()
    assert.equal(s.active, false)
    assert.equal(s.schedule.state, 'done')
    assert.deepEqual(s.schedule.applied.map((a) => a.atSec), [0, 20, 40])
  })
  test('each change is acknowledged with the time it was applied', async () => {
    const { shaper, clock } = make()
    await shaper.startSchedule(points([{ atSec: 0, profile: 'broadband' }, { atSec: 10, profile: '3g' }]))
    await clock.advance(10_000)
    const a = (await shaper.status()).schedule.applied
    assert.equal(a[1].appliedAt - a[0].appliedAt, 10_000)
  })
  test('cancelling stops the remaining changes and leaves the conditions as they are', async () => {
    const { shaper, clock } = make()
    await shaper.startSchedule(points([{ atSec: 0, profile: 'broadband' }, { atSec: 10, profile: '3g' }]))
    assert.equal(shaper.cancelSchedule(), true)
    await clock.advance(30_000)
    const s = await shaper.status()
    assert.equal(s.conditions.rttMs, 20)
    assert.equal(s.schedule.state, 'cancelled')
  })
  test('a new schedule replaces the old one', async () => {
    const { shaper, clock } = make()
    await shaper.startSchedule(points([{ atSec: 0, profile: 'broadband' }, { atSec: 10, profile: '3g' }]))
    await shaper.startSchedule(points([{ atSec: 0, profile: '4g' }]))
    await clock.advance(30_000)
    assert.equal((await shaper.status()).conditions.rttMs, 60, 'the old 3g step never ran')
  })
  test('a change that fails stops the schedule and turns shaping off', async () => {
    let failing = false
    const { shaper, clock } = make({ run: { fail: (l) => failing && l.startsWith('dnctl pipe 2') } })
    await shaper.startSchedule(points([{ atSec: 0, profile: 'broadband' }, { atSec: 10, profile: '3g' }, { atSec: 20, profile: '4g' }]))
    failing = true
    await clock.advance(10_000)
    failing = false
    await clock.advance(15_000)
    const s = await shaper.status()
    assert.equal(s.schedule.state, 'failed')
    assert.match(s.schedule.error, /could not change the conditions/)
    assert.equal(s.active, false, 'a schedule that cannot be followed does not leave the lab shaped')
  })
  test('a schedule keeps the dead-man timer renewed by its own changes', async () => {
    const { shaper, clock } = make({ opts: { deadManMs: 30_000 } })
    await shaper.startSchedule(points([{ atSec: 0, profile: 'broadband' }, { atSec: 25, profile: '3g' }, { atSec: 50, profile: '4g' }]))
    await clock.advance(55_000)
    assert.equal(shaper.active, true)
  })
})

describe('status, cleanup and close', () => {
  test('status reads back what is applied: pipes, rules and the MTU', async () => {
    const { shaper } = make()
    await shaper.apply(c({ mtu: 1500 }))
    const s = await shaper.status()
    assert.deepEqual([s.readback.pipes, s.readback.rules], [2, 2])
    assert.equal(typeof s.readback.mtu, 'number')
    assert.deepEqual(s.readback.failures, [])
  })
  test('a read-back that fails is reported, not hidden', async () => {
    const { shaper } = make({ run: { fail: (l) => l === 'dnctl list' } })
    const s = await shaper.status()
    assert.equal(s.readback.pipes, null)
    assert.equal(s.readback.failures[0].what, 'list the pipes')
  })
  test('startup cleanup turns off whatever a crash left, without knowing a token', async () => {
    const { shaper, f } = make()
    const r = await shaper.cleanup()
    assert.deepEqual(r.failures, [])
    assert.deepEqual(f.calls, ['pfctl -a mediacdn-lab -F all', 'dnctl -q flush', 'pfctl -q -f /etc/pf.conf'])
  })
  test('closing turns shaping off and stops every timer', async () => {
    const { shaper, clock } = make()
    await shaper.startSchedule(points2())
    await shaper.close()
    assert.equal(shaper.active, false)
    assert.equal(clock.pending(), 0)
  })
})

function points2() {
  const v = validateSchedule({ steps: [{ atSec: 0, profile: 'broadband' }, { atSec: 10, profile: '3g' }] })
  return expandSchedule(v.value).value
}
