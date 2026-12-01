// Network conditions for the transport lab: what a profile is, how a schedule of them runs, and the checks every caller shares
// (the root helper, the pipeline server, the page and the benchmark runner), so none of them accepts what another would refuse.
// Pure and free of Node imports. Packet shaping only reaches the lab's ports on loopback (see tools/shaperd.mjs).
//
// A `Conditions` is what is applied to both directions of a connection: the round trip is `rttMs` (half each way), loss is per
// packet each way, bandwidth is per direction (null = unlimited), `mtu` sets lo0's MTU (null = leave it).

export interface Conditions {
  rttMs: number
  lossPct: number
  downKbps: number | null
  upKbps: number | null
  mtu: number | null
}

export interface NetProfile extends Conditions {
  id: string
  label: string
}

/** No shaping at all. A profile equal to this is "off" to the helper. */
export const UNSHAPED: Conditions = { rttMs: 0, lossPct: 0, downKbps: null, upKbps: null, mtu: null }

// Packet-layer profiles use an MTU of 1500, what a real link has: on loopback packets are far larger, and a per-packet loss rate
// would punish QUIC (about 1.2 kB packets) much harder than TCP (up to 16 kB). See the header of tools/shape.sh.
export const PROFILES: readonly NetProfile[] = [
  { id: 'none', label: 'None (loopback as it is)', ...UNSHAPED },
  { id: 'broadband', label: 'Broadband (20 ms)', rttMs: 20, lossPct: 0, downKbps: null, upKbps: null, mtu: 1500 },
  { id: '4g', label: '4G (60 ms, 0.5 % loss, 20 Mbps)', rttMs: 60, lossPct: 0.5, downKbps: 20_000, upKbps: 20_000, mtu: 1500 },
  { id: 'lossy-wifi', label: 'Lossy Wi-Fi (30 ms, 2 % loss)', rttMs: 30, lossPct: 2, downKbps: null, upKbps: null, mtu: 1500 },
  { id: '3g', label: '3G (150 ms, 1 % loss, 1.6 Mbps)', rttMs: 150, lossPct: 1, downKbps: 1_600, upKbps: 768, mtu: 1500 },
]

/** The transport lab's listeners (Caddy): 8441 h1 only, 8442 h1+h2, 8443 h1+h2+h3. The only ports the network is shaped on. */
export const LAB_PORTS = [8441, 8442, 8443] as const

/** `shared`: the lab ports share one link, so players on them compete. `own`: each port has a link of its own with the same conditions. */
export const LINKS = ['shared', 'own'] as const
export type LinkMode = (typeof LINKS)[number]

export const profileById = (id: string): NetProfile | undefined => PROFILES.find((p) => p.id === id)

export const LIMITS = {
  rttMs: [0, 2000],
  lossPct: [0, 50],
  kbps: [8, 10_000_000],
  mtu: [576, 16_384],
  atSec: [0, 86_400],
  rampSec: [0, 300],
  steps: 100,
  /** What a schedule may expand to once its ramps are cut into one-second changes. */
  points: 2000,
} as const

const KEYS = ['rttMs', 'lossPct', 'downKbps', 'upKbps', 'mtu'] as const

export const isUnshaped = (c: Conditions): boolean => KEYS.every((k) => c[k] === UNSHAPED[k])

export type Checked<T> = { ok: true; value: T } | { ok: false; errors: Record<string, string> }

const num = (v: unknown, [lo, hi]: readonly [number, number] | readonly number[]): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null)

/** Checks explicit conditions. Every field is required (null for "unlimited" or "leave alone"); unknown fields are errors. */
export function validateConditions(input: unknown): Checked<Conditions> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { ok: false, errors: { '': 'must be an object of conditions' } }
  const given = new Map(Object.entries(input))
  const errors: [string, string][] = []
  for (const k of given.keys()) if (!(KEYS as readonly string[]).includes(k)) errors.push([k, 'unknown field'])
  const out: Record<string, number | null> = {}
  const need = (key: (typeof KEYS)[number], range: readonly number[], nullable: boolean, what: string) => {
    const v = given.get(key)
    if (v === null && nullable) return void (out[key] = null)
    const n = num(v, range)
    if (n === null) errors.push([key, `must be ${nullable ? 'null or ' : ''}${what} from ${range[0]} to ${range[1]}`])
    else out[key] = key === 'lossPct' ? Math.round(n * 100) / 100 : Math.round(n)
  }
  need('rttMs', LIMITS.rttMs, false, 'milliseconds')
  need('lossPct', LIMITS.lossPct, false, 'a percentage')
  need('downKbps', LIMITS.kbps, true, 'kbps')
  need('upKbps', LIMITS.kbps, true, 'kbps')
  need('mtu', LIMITS.mtu, true, 'bytes')
  return errors.length ? { ok: false, errors: Object.fromEntries(errors) } : { ok: true, value: out as unknown as Conditions }
}

/** What a request to change the network names: a stored profile by id, or explicit conditions (exactly one), and optionally the link mode (null: leave as it is). */
export function resolveConditions(input: unknown): Checked<{ conditions: Conditions; profile: string | null; link: LinkMode | null }> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return { ok: false, errors: { '': 'must be an object' } }
  const o = input as Record<string, unknown>
  const extra = Object.keys(o).filter((k) => k !== 'profile' && k !== 'conditions' && k !== 'link')
  if (extra.length) return { ok: false, errors: Object.fromEntries(extra.map((k) => [k, 'unknown field'])) }
  if ((o.profile === undefined) === (o.conditions === undefined)) return { ok: false, errors: { '': 'give either a profile or conditions' } }
  if (o.link !== undefined && !(LINKS as readonly unknown[]).includes(o.link)) return { ok: false, errors: { link: `must be one of ${LINKS.join(', ')}` } }
  const link = (o.link as LinkMode | undefined) ?? null
  if (o.profile !== undefined) {
    const p = typeof o.profile === 'string' ? profileById(o.profile) : undefined
    if (!p) return { ok: false, errors: { profile: `must be one of ${PROFILES.map((x) => x.id).join(', ')}` } }
    return { ok: true, value: { conditions: toConditions(p), profile: p.id, link } }
  }
  const c = validateConditions(o.conditions)
  return c.ok ? { ok: true, value: { conditions: c.value, profile: null, link } } : { ok: false, errors: Object.fromEntries(Object.entries(c.errors).map(([k, v]) => [k ? `conditions.${k}` : 'conditions', v])) }
}

const toConditions = (p: Conditions): Conditions => ({ rttMs: p.rttMs, lossPct: p.lossPct, downKbps: p.downKbps, upKbps: p.upKbps, mtu: p.mtu })

// --- schedules ---------------------------------------------------------------------------------------------------------------

/** From `atSec` on, these conditions; with `rampSec`, reached by a linear change over that long instead of at once. */
export interface ScheduleStep {
  atSec: number
  profile?: string
  conditions?: Conditions
  rampSec?: number
}
export interface Schedule {
  steps: ScheduleStep[]
}
export interface Point {
  atSec: number
  conditions: Conditions
}

/** Checks a schedule: the first step is at 0, steps are in strictly increasing time, each names a profile or conditions. */
export function validateSchedule(input: unknown): Checked<{ steps: { atSec: number; conditions: Conditions; rampSec: number }[] }> {
  const o = input as { steps?: unknown } | null
  if (typeof o !== 'object' || o === null || !Array.isArray(o.steps)) return { ok: false, errors: { steps: 'must be a list of steps' } }
  if (o.steps.length < 1 || o.steps.length > LIMITS.steps) return { ok: false, errors: { steps: `must have 1 to ${LIMITS.steps} steps` } }
  const errors: [string, string][] = []
  const steps: { atSec: number; conditions: Conditions; rampSec: number }[] = []
  o.steps.forEach((raw: unknown, i: number) => {
    const at = `steps[${i}]`
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return void errors.push([at, 'must be an object'])
    const s = raw as Record<string, unknown>
    for (const k of Object.keys(s)) if (!['atSec', 'profile', 'conditions', 'rampSec'].includes(k)) errors.push([`${at}.${k}`, 'unknown field'])
    const atSec = num(s.atSec, LIMITS.atSec)
    if (atSec === null) errors.push([`${at}.atSec`, `must be seconds from ${LIMITS.atSec[0]} to ${LIMITS.atSec[1]}`])
    const rampSec = s.rampSec === undefined ? 0 : num(s.rampSec, LIMITS.rampSec)
    if (rampSec === null) errors.push([`${at}.rampSec`, `must be seconds from ${LIMITS.rampSec[0]} to ${LIMITS.rampSec[1]}`])
    const named = resolveConditions({ ...(s.profile !== undefined && { profile: s.profile }), ...(s.conditions !== undefined && { conditions: s.conditions }) })
    if (!named.ok) for (const [k, v] of Object.entries(named.errors)) errors.push([k ? `${at}.${k}` : at, v])
    if (atSec !== null && rampSec !== null && named.ok) steps.push({ atSec, conditions: named.value.conditions, rampSec })
  })
  if (errors.length) return { ok: false, errors: Object.fromEntries(errors) }
  if (steps[0].atSec !== 0) return { ok: false, errors: { 'steps[0].atSec': 'the first step must be at 0' } }
  for (let i = 1; i < steps.length; i++) if (steps[i].atSec <= steps[i - 1].atSec) return { ok: false, errors: { [`steps[${i}].atSec`]: 'must be later than the step before' } }
  return { ok: true, value: { steps } }
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/** One field's value part-way through a ramp. A side with no number (unlimited, leave alone) cannot be interpolated: it holds the old value until the end. */
function between(from: number | null, to: number | null, t: number, digits: number): number | null {
  if (from === null || to === null) return t >= 1 ? to : from
  const f = 10 ** digits
  return Math.round(lerp(from, to, t) * f) / f
}

const mix = (a: Conditions, b: Conditions, t: number): Conditions => ({
  rttMs: between(a.rttMs, b.rttMs, t, 0) as number,
  lossPct: between(a.lossPct, b.lossPct, t, 2) as number,
  downKbps: between(a.downKbps, b.downKbps, t, 0),
  upKbps: between(a.upKbps, b.upKbps, t, 0),
  mtu: t >= 1 ? b.mtu : a.mtu,
})

const same = (a: Conditions, b: Conditions) => KEYS.every((k) => a[k] === b[k])

/**
 * The changes a schedule makes, in time order: each step at its time, and a step with a ramp as one change a second until the
 * target is reached (the last equals the target). A change that would not alter anything is left out.
 */
export function expandSchedule(schedule: { steps: { atSec: number; conditions: Conditions; rampSec: number }[] }): Checked<Point[]> {
  const out: Point[] = []
  let prev: Conditions | null = null
  for (const s of schedule.steps) {
    const ramp = Math.round(s.rampSec)
    if (prev && ramp > 0) {
      for (let k = 1; k <= ramp; k++) out.push({ atSec: s.atSec + k, conditions: mix(prev, s.conditions, k / ramp) })
    } else out.push({ atSec: s.atSec, conditions: s.conditions })
    prev = s.conditions
  }
  // A ramp's points may run past the next step's start; the schedule's own order wins, so sort and keep the later one at a tie.
  out.sort((a, b) => a.atSec - b.atSec)
  const deduped = out.filter((p, i) => !(out[i + 1] && out[i + 1].atSec === p.atSec))
  const changes = deduped.filter((p, i) => i === 0 || !same(p.conditions, deduped[i - 1].conditions))
  if (changes.length > LIMITS.points) return { ok: false, errors: { steps: `a schedule may make at most ${LIMITS.points} changes` } }
  return { ok: true, value: changes }
}

/** When the last change happens. */
export const scheduleLengthSec = (points: readonly Point[]): number => points.reduce((m, p) => Math.max(m, p.atSec), 0)

/** A short description for logs and the page: "rtt 60 ms, loss 0.5 %, down 20 Mbps". */
export function describeConditions(c: Conditions): string {
  if (isUnshaped(c)) return 'not shaped'
  const rate = (k: number | null) => (k === null ? 'unlimited' : k >= 1000 ? `${k / 1000} Mbps` : `${k} kbps`)
  return [`rtt ${c.rttMs} ms`, `loss ${c.lossPct} %`, `down ${rate(c.downKbps)}`, `up ${rate(c.upKbps)}`, ...(c.mtu ? [`mtu ${c.mtu}`] : [])].join(', ')
}
