import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { describeConditions, expandSchedule, isUnshaped, LIMITS, PROFILES, profileById, resolveConditions, scheduleLengthSec, UNSHAPED, validateConditions, validateSchedule } from './net-profiles.ts'

const c = (over = {}) => ({ rttMs: 60, lossPct: 0.5, downKbps: 20_000, upKbps: 20_000, mtu: 1500, ...over })
const errorsOf = (r: { ok: boolean; errors?: Record<string, string> }) => (r.ok ? null : r.errors)

describe('profiles', () => {
  test('there is a "none" that is no shaping, and every other profile is valid and shaped', () => {
    assert.equal(isUnshaped(profileById('none')!), true)
    for (const p of PROFILES) {
      const { id: _i, label: _l, ...conditions } = p
      assert.equal(validateConditions(conditions).ok, true, p.id)
      assert.equal(isUnshaped(p), p.id === 'none', p.id)
    }
  })
  test('ids are unique, and packet-layer profiles use a real link\'s MTU', () => {
    assert.equal(new Set(PROFILES.map((p) => p.id)).size, PROFILES.length)
    for (const p of PROFILES.filter((x) => x.id !== 'none')) assert.equal(p.mtu, 1500, p.id)
  })
})

describe('validateConditions', () => {
  test('accepts conditions and rounds to what dummynet takes', () => {
    const r = validateConditions(c({ rttMs: 60.4, lossPct: 0.504, downKbps: 1500.6 }))
    assert.deepEqual(r.ok && r.value, c({ rttMs: 60, lossPct: 0.5, downKbps: 1501 }))
    assert.equal(validateConditions({ ...UNSHAPED }).ok, true)
  })
  test('refuses what is out of range, not a number, missing or unknown', () => {
    for (const bad of [{ rttMs: -1 }, { rttMs: 2001 }, { lossPct: 51 }, { downKbps: 1 }, { upKbps: 0 }, { mtu: 100 }, { rttMs: '60' }, { rttMs: NaN }, { rttMs: Infinity }, { lossPct: null }]) {
      assert.ok(errorsOf(validateConditions(c(bad))), JSON.stringify(bad))
    }
    assert.ok(errorsOf(validateConditions({ rttMs: 1 }))?.lossPct)
    assert.deepEqual(errorsOf(validateConditions(c({ extra: 1 }))), { extra: 'unknown field' })
    for (const bad of [null, 3, 'x', []]) assert.ok(errorsOf(validateConditions(bad))?.[''])
  })
  test('a __proto__ key is an unknown field, not a way in', () => {
    const r = validateConditions(JSON.parse('{"__proto__":{"rttMs":1},"rttMs":1,"lossPct":0,"downKbps":null,"upKbps":null,"mtu":null}'))
    assert.deepEqual(Object.entries(errorsOf(r)!), [['__proto__', 'unknown field']])
  })
})

describe('resolveConditions', () => {
  test('a profile by id, or explicit conditions, and exactly one', () => {
    const p = resolveConditions({ profile: '3g' })
    assert.deepEqual(p.ok && p.value.profile, '3g')
    assert.equal(p.ok && p.value.conditions.rttMs, 150)
    const e = resolveConditions({ conditions: c() })
    assert.deepEqual(e.ok && e.value, { conditions: c(), profile: null, link: null })
    assert.ok(errorsOf(resolveConditions({}))?.[''])
    assert.ok(errorsOf(resolveConditions({ profile: '3g', conditions: c() }))?.[''])
  })
  test('says which profile ids exist, and prefixes the explicit conditions\' errors', () => {
    assert.match(errorsOf(resolveConditions({ profile: 'dialup' }))!.profile, /one of none, broadband/)
    assert.deepEqual(errorsOf(resolveConditions({ conditions: c({ mtu: 1 }) })), { 'conditions.mtu': 'must be null or bytes from 576 to 16384' })
    assert.deepEqual(errorsOf(resolveConditions({ profile: 'none', extra: 1 })), { extra: 'unknown field' })
  })
})

describe('resolveConditions link mode', () => {
  test('the link mode is optional, shared or own, and never another word', () => {
    assert.equal((resolveConditions({ profile: '3g', link: 'own' }) as { value: { link: string } }).value.link, 'own')
    assert.equal((resolveConditions({ profile: '3g', link: 'shared' }) as { value: { link: string } }).value.link, 'shared')
    assert.equal((resolveConditions({ profile: '3g' }) as { value: { link: string | null } }).value.link, null)
    assert.deepEqual(errorsOf(resolveConditions({ profile: '3g', link: 'private' })), { link: 'must be one of shared, own' })
  })
})

describe('validateSchedule', () => {
  const step = (atSec: number, over = {}) => ({ atSec, profile: 'broadband', ...over })
  test('accepts steps naming profiles or conditions, in time order from 0', () => {
    const r = validateSchedule({ steps: [step(0), step(20, { profile: undefined, conditions: c() }), step(40, { rampSec: 10 })] })
    assert.equal(r.ok, true)
  })
  test('the first step is at 0 and times strictly increase', () => {
    assert.deepEqual(errorsOf(validateSchedule({ steps: [step(5)] })), { 'steps[0].atSec': 'the first step must be at 0' })
    assert.deepEqual(errorsOf(validateSchedule({ steps: [step(0), step(10), step(10)] })), { 'steps[2].atSec': 'must be later than the step before' })
    assert.ok(errorsOf(validateSchedule({ steps: [step(0), step(10), step(5)] }))?.['steps[2].atSec'])
  })
  test('refuses an empty or too long list, bad steps and unknown fields, naming where', () => {
    assert.ok(errorsOf(validateSchedule({ steps: [] }))?.steps)
    assert.ok(errorsOf(validateSchedule({ steps: Array.from({ length: LIMITS.steps + 1 }, (_, i) => step(i)) }))?.steps)
    assert.ok(errorsOf(validateSchedule({}))?.steps)
    assert.deepEqual(errorsOf(validateSchedule({ steps: [step(0, { rampSec: 301 })] })), { 'steps[0].rampSec': 'must be seconds from 0 to 300' })
    assert.deepEqual(errorsOf(validateSchedule({ steps: [step(0, { shell: 'rm' })] })), { 'steps[0].shell': 'unknown field' })
    assert.ok(errorsOf(validateSchedule({ steps: [{ atSec: 0 }] }))?.['steps[0]'])
    assert.ok(errorsOf(validateSchedule({ steps: [step(0, { profile: 'dialup' })] }))?.['steps[0].profile'])
    assert.ok(errorsOf(validateSchedule({ steps: ['x'] }))?.['steps[0]'])
  })
})

describe('expandSchedule', () => {
  const sched = (steps: unknown[]) => {
    const v = validateSchedule({ steps })
    assert.ok(v.ok, JSON.stringify(v))
    return expandSchedule(v.value)
  }
  test('a step without a ramp is one change at its time', () => {
    const r = sched([{ atSec: 0, profile: 'broadband' }, { atSec: 20, profile: '3g' }])
    assert.ok(r.ok)
    assert.deepEqual(r.value.map((p) => [p.atSec, p.conditions.rttMs]), [[0, 20], [20, 150]])
  })
  test('a ramp is one change a second, linear, ending exactly on the target', () => {
    const r = sched([{ atSec: 0, conditions: c({ downKbps: 10_000 }) }, { atSec: 10, conditions: c({ downKbps: 2_000 }), rampSec: 4 }])
    assert.ok(r.ok)
    assert.deepEqual(r.value.map((p) => [p.atSec, p.conditions.downKbps]), [[0, 10_000], [11, 8_000], [12, 6_000], [13, 4_000], [14, 2_000]])
  })
  test('a field that has no number on one side holds until the end of the ramp', () => {
    const r = sched([{ atSec: 0, conditions: c({ downKbps: null }) }, { atSec: 10, conditions: c({ downKbps: 1_000 }), rampSec: 2 }])
    assert.ok(r.ok)
    assert.deepEqual(r.value.map((p) => [p.atSec, p.conditions.downKbps]), [[0, null], [12, 1_000]], 'nothing changes half way, so nothing is sent half way')
  })
  test('changes that change nothing are left out', () => {
    const r = sched([{ atSec: 0, profile: '3g' }, { atSec: 10, profile: '3g' }, { atSec: 20, profile: 'none' }])
    assert.ok(r.ok)
    assert.deepEqual(r.value.map((p) => p.atSec), [0, 20])
  })
  test('a ramp that runs into the next step gives way to it', () => {
    const r = sched([{ atSec: 0, profile: 'none' }, { atSec: 10, profile: '3g', rampSec: 20 }, { atSec: 15, profile: 'broadband' }])
    assert.ok(r.ok)
    assert.equal(r.value.find((p) => p.atSec === 15)?.conditions.rttMs, 20, 'the later step wins the tie')
  })
  test('too many changes is refused', () => {
    const r = sched(Array.from({ length: 100 }, (_, i) => ({ atSec: i * 300, profile: i % 2 ? '3g' : 'none', rampSec: 300 })))
    assert.equal(r.ok, false)
  })
  test('the length is when the last change happens', () => {
    const r = sched([{ atSec: 0, profile: 'none' }, { atSec: 30, profile: '3g', rampSec: 5 }])
    assert.ok(r.ok)
    assert.equal(scheduleLengthSec(r.value), 35)
    assert.equal(scheduleLengthSec([]), 0)
  })
})

describe('describeConditions', () => {
  test('says what is applied in a line', () => {
    assert.equal(describeConditions(UNSHAPED), 'not shaped')
    assert.equal(describeConditions(c()), 'rtt 60 ms, loss 0.5 %, down 20 Mbps, up 20 Mbps, mtu 1500')
    assert.equal(describeConditions(c({ downKbps: 900, upKbps: null, mtu: null })), 'rtt 60 ms, loss 0.5 %, down 900 kbps, up unlimited')
  })
})
