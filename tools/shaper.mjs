// The shaper: the state behind the root helper (shaperd.mjs). It applies `Conditions` to the lab's ports, changes them while they
// are applied, runs a schedule on its own timers, and is built so that shaping cannot be left on:
//   - every call renews a dead-man timer; when it runs out, shaping is turned off;
//   - closing turns it off, and so does a failed turn-on (nothing half-applied is kept);
//   - a failed turn-off is reported, and its state is kept so the next attempt has what it needs (the pf token, the MTU to restore).
// All the work goes through `run(step)` and the clock is injected, so it is tested without root and without waiting.
//
// Interface: `createShaper({ run, clock?, deadManMs?, log? })` -> `apply`, `off`, `status`, `startSchedule`, `cancelSchedule`,
// `touch`, `cleanup`, `close`, `onApplied`. `run({cmd, args, input}) -> Promise<{ code, stdout, stderr }>`.
import { UNSHAPED, isUnshaped } from '../shared/src/net-profiles.ts'
import { countPipes, countRules, mtuStep, offSteps, onSteps, parseMtu, parseToken, pfConfStep, readbackSteps, updateSteps } from './shape-steps.mjs'

const REAL_CLOCK = { now: () => Date.now(), setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (h) => clearTimeout(h) }
export const DEAD_MAN_MS = 15 * 60_000

export class ShaperError extends Error {
  constructor(message, { failures = [], status = 500 } = {}) {
    super(message)
    this.failures = failures
    this.status = status
  }
}

const show = (s) => [s.cmd, ...s.args].join(' ')

export function createShaper({ run, clock = REAL_CLOCK, deadManMs = DEAD_MAN_MS, log = () => {} }) {
  const state = { active: false, conditions: { ...UNSHAPED }, profile: null, link: 'shared', appliedAt: null, token: null, originalMtu: null, deadManFiredAt: null, deadMan: null, deadManExpiresAt: null }
  let schedule = null
  const listeners = new Set()
  let queue = Promise.resolve()
  /** One operation at a time: a schedule's change and a request never interleave their commands. */
  const serial = (fn) => {
    const p = queue.then(fn, fn)
    queue = p.catch(() => {})
    return p
  }

  /** Runs steps in order. Stops at the first failure, or with `all` runs every step and returns the failures. */
  async function runSteps(steps, { all = false } = {}) {
    const failures = []
    for (const step of steps) {
      let r
      try {
        r = await run(step)
      } catch (e) {
        r = { code: -1, stdout: '', stderr: e.message }
      }
      if (step.captureToken) state.token = parseToken(`${r.stdout}\n${r.stderr}`) ?? state.token
      if (r.code !== 0) {
        failures.push({ what: step.what, command: show(step), message: (r.stderr || r.stdout || `exit ${r.code}`).trim() })
        if (!all) break
      }
    }
    return failures
  }

  const arm = () => {
    if (state.deadMan) clock.clearTimeout(state.deadMan)
    state.deadMan = null
    state.deadManExpiresAt = null
    if (!state.active) return
    state.deadManExpiresAt = clock.now() + deadManMs
    state.deadMan = clock.setTimeout(() => {
      log(`dead-man timer ran out after ${deadManMs} ms: turning shaping off`)
      state.deadManFiredAt = clock.now()
      void off().catch((e) => log(`turning off failed: ${e.message}`))
    }, deadManMs)
  }

  async function readMtu() {
    const r = await run(mtuStep()).catch(() => null)
    return r?.code === 0 ? parseMtu(r.stdout) : null
  }

  async function turnOn(c, link) {
    const pf = await run(pfConfStep()).catch((e) => ({ code: -1, stderr: e.message }))
    if (pf.code !== 0) throw new ShaperError(`could not read /etc/pf.conf: ${(pf.stderr || '').trim()}`)
    if (c.mtu !== null && state.originalMtu === null) state.originalMtu = await readMtu()
    state.token = null
    const failures = await runSteps(onSteps(c, { pfConf: pf.stdout, link }))
    if (failures.length) {
      // Nothing half-applied is kept.
      const undo = await runSteps(offSteps({ token: state.token, originalMtu: state.originalMtu }), { all: true })
      if (!undo.length) Object.assign(state, { token: null, originalMtu: null })
      throw new ShaperError(`could not turn shaping on: ${failures[0].what} failed (${failures[0].message})${undo.length ? '; and undoing it also failed, run "sudo bash tools/shape.sh off"' : ''}`, { failures: [...failures, ...undo] })
    }
    state.active = true
  }

  async function applyNow(c, profile, link = state.link) {
    if (isUnshaped(c)) return turnOffNow()
    // Another link mode needs other pipes and rules, so it is a fresh turn-on rather than a change in place.
    if (state.active && link !== state.link) await turnOffNow()
    if (!state.active) await turnOn(c, link)
    else {
      if (c.mtu !== null && c.mtu !== state.conditions.mtu && state.originalMtu === null) state.originalMtu = await readMtu()
      const failures = await runSteps(updateSteps(c, state.conditions, link))
      if (failures.length) throw new ShaperError(`could not change the conditions: ${failures[0].what} failed (${failures[0].message})`, { failures })
    }
    Object.assign(state, { conditions: { ...c }, profile, link, appliedAt: clock.now() })
    arm()
    const ack = { appliedAt: state.appliedAt, conditions: { ...c }, profile, link }
    for (const l of listeners) l(ack)
    return ack
  }

  async function turnOffNow() {
    const failures = await runSteps(offSteps({ token: state.token, originalMtu: state.originalMtu }), { all: true })
    if (failures.length) throw new ShaperError(`could not turn shaping off: ${failures.map((f) => `${f.what} (${f.message})`).join('; ')}. Run "sudo bash tools/shape.sh off" if the lab still looks shaped.`, { failures })
    Object.assign(state, { active: false, conditions: { ...UNSHAPED }, profile: null, link: 'shared', appliedAt: clock.now(), token: null, originalMtu: null })
    arm()
    const ack = { appliedAt: state.appliedAt, conditions: { ...UNSHAPED }, profile: null }
    for (const l of listeners) l(ack)
    return ack
  }

  const apply = (conditions, { profile = null, link } = {}) => serial(() => applyNow(conditions, profile, link))
  const off = () => serial(turnOffNow)

  function cancelSchedule() {
    if (!schedule) return false
    for (const t of schedule.timers) clock.clearTimeout(t)
    schedule.timers = []
    schedule.state = schedule.state === 'running' ? 'cancelled' : schedule.state
    return true
  }

  /** Starts a schedule (`points` from `expandSchedule`): the first change is applied now, the rest at their times, by timers here. */
  async function startSchedule(points) {
    cancelSchedule()
    const s = { state: 'running', startedAt: clock.now(), points, applied: [], timers: [], error: null }
    schedule = s
    const step = (p) =>
      serial(async () => {
        if (schedule !== s || s.state !== 'running') return
        try {
          const ack = await applyNow(p.conditions, null)
          s.applied.push({ atSec: p.atSec, ...ack })
          if (s.applied.length === points.length) s.state = 'done'
        } catch (e) {
          s.state = 'failed'
          s.error = e.message
          cancelSchedule()
          log(`schedule stopped: ${e.message}`)
          await turnOffNow().catch((err) => log(`turning off after a failed schedule also failed: ${err.message}`))
        }
      })
    await step(points[0])
    if (s.state === 'failed') throw new ShaperError(s.error)
    for (const p of points.slice(1)) s.timers.push(clock.setTimeout(() => void step(p), p.atSec * 1000))
    return { startedAt: s.startedAt, changes: points.length, lengthSec: points[points.length - 1].atSec }
  }

  const scheduleSummary = () =>
    schedule && { state: schedule.state, startedAt: schedule.startedAt, changes: schedule.points.length, applied: schedule.applied, error: schedule.error }

  /** What is really applied, read back from the system. */
  async function status() {
    const raw = {}
    const failures = []
    for (const step of readbackSteps()) {
      const r = await run(step).catch((e) => ({ code: -1, stdout: '', stderr: e.message }))
      if (r.code === 0) raw[step.key] = r.stdout
      else failures.push({ what: step.what, message: (r.stderr || `exit ${r.code}`).trim() })
    }
    return {
      active: state.active,
      conditions: { ...state.conditions },
      profile: state.profile,
      link: state.link,
      appliedAt: state.appliedAt,
      deadManMs,
      deadManExpiresAt: state.deadManExpiresAt,
      deadManFiredAt: state.deadManFiredAt,
      schedule: scheduleSummary(),
      readback: { pipes: raw.pipes === undefined ? null : countPipes(raw.pipes), rules: raw.rules === undefined ? null : countRules(raw.rules), mtu: raw.lo0 === undefined ? null : parseMtu(raw.lo0), raw, failures },
    }
  }

  return {
    apply,
    off,
    status: () => serial(status),
    startSchedule,
    cancelSchedule: () => cancelSchedule(),
    /** Renews the dead-man timer: every authenticated call does. */
    touch: () => arm(),
    /** At startup: turns off whatever a crashed run left, without knowing a token. */
    cleanup: () => serial(async () => {
      const failures = await runSteps(offSteps(), { all: true })
      return { failures }
    }),
    onApplied: (fn) => {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
    /** What a process that is exiting must still run, synchronously, if shaping is on: the off steps with what is known. */
    exitSteps: () => (state.active ? offSteps({ token: state.token, originalMtu: state.originalMtu }) : []),
    /** Turns shaping off and stops the timers. */
    close: async () => {
      cancelSchedule()
      if (state.deadMan) clock.clearTimeout(state.deadMan)
      state.deadMan = null
      if (state.active) await off()
    },
    get active() {
      return state.active
    },
  }
}
