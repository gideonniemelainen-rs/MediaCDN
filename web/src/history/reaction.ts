// How each quadrant reacted to each change of the network, from recorded events. Pure: the same code reads the live telemetry and a
// saved run, so the scorecard of a scenario and the Analysis page agree. A change that makes things worse is followed by a
// step down in quality (or none) and stalls; a change that makes them better, by recovery.
import { UNSHAPED, describeConditions, type Conditions } from '@shared/net-profiles.ts'
import { sessionEvents } from '../telemetry/metrics'
import { NETWORK_SLOT, type TelemetryEvent } from '../telemetry/types'

export type StepKind = 'start' | 'worse' | 'better' | 'mixed'

export interface NetStep {
  /** On the telemetry's clock, like every event. */
  t: number
  kind: StepKind
  conditions: Conditions
  /** `describeConditions` of it: "rtt 150 ms, loss 1 %, down 1.6 Mbps, ...", or "not shaped". */
  summary: string
}

export interface Reaction {
  step: NetStep
  /** When the window ends: the next change, or `now`. */
  endT: number
  /** The quality (height in pixels) the player was at when the change came; null before it had one. */
  heightBefore: number | null
  /** The lowest quality it was at in the window. */
  lowestHeight: number | null
  /** Time from the change to the first move in the direction the change pushes (down for worse, up for better); null if there was none. */
  reactionMs: number | null
  stalls: number
  stalledMs: number
  /** For an improvement: time until the quality was back at the best it had reached before; 0 if it already was; null if it never was. */
  recoveredMs: number | null
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function conditionsOf(e: TelemetryEvent): Conditions {
  if (e.data.active === false) return { ...UNSHAPED }
  return { rttMs: num(e.data.rttMs) ?? 0, lossPct: num(e.data.lossPct) ?? 0, downKbps: num(e.data.downKbps), upKbps: num(e.data.upKbps), mtu: num(e.data.mtu) }
}

/** What the connection can carry down, in kbps; Infinity when nothing limits it. */
export const capacity = (c: Conditions) => c.downKbps ?? Infinity

function kindOf(prev: Conditions, cur: Conditions): StepKind | null {
  const worse = capacity(cur) < capacity(prev) || cur.lossPct > prev.lossPct || cur.rttMs > prev.rttMs
  const better = capacity(cur) > capacity(prev) || cur.lossPct < prev.lossPct || cur.rttMs < prev.rttMs
  if (worse && better) return 'mixed'
  return worse ? 'worse' : better ? 'better' : null
}

/** The changes of the network in order, each said to make things worse, better, or both; a repeat of the same conditions is not a change. */
export function networkSteps(events: readonly TelemetryEvent[]): NetStep[] {
  const steps: NetStep[] = []
  for (const e of events) {
    if (e.slot !== NETWORK_SLOT || e.type !== 'net-change') continue
    const conditions = conditionsOf(e)
    const prev = steps.at(-1)
    const kind = prev ? kindOf(prev.conditions, conditions) : 'start'
    if (kind === null) continue
    steps.push({ t: e.t, kind, conditions, summary: describeConditions(conditions) })
  }
  return steps.sort((a, b) => a.t - b.t)
}

/** The reactions of one quadrant's latest session to every change after it started playing. */
export function reactions(events: readonly TelemetryEvent[], slot: number, now: number): Reaction[] {
  const session = sessionEvents(events, slot)
  const firstFrame = session.find((e) => e.type === 'first-frame')
  if (!firstFrame) return []
  const variants = session.filter((e) => e.type === 'variant-change').flatMap((e) => (num(e.data.height) === null ? [] : [{ t: e.t, height: num(e.data.height)! }]))

  // Stalls after the first frame; before it is startup. One still open runs to `now`.
  const stalls: { from: number; to: number }[] = []
  let open: number | null = null
  for (const e of session) {
    if (e.t < firstFrame.t) continue
    if (e.type === 'buffering-start' && open === null) open = e.t
    else if (e.type === 'buffering-end' && open !== null) {
      stalls.push({ from: open, to: e.t })
      open = null
    }
  }
  if (open !== null) stalls.push({ from: open, to: now })

  const steps = networkSteps(events)
  const out: Reaction[] = []
  steps.forEach((step, i) => {
    if (step.kind === 'start' || step.t < firstFrame.t) return
    const endT = steps[i + 1]?.t ?? now
    const before = variants.findLast((v) => v.t <= step.t)?.height ?? null
    const inWindow = variants.filter((v) => v.t > step.t && v.t <= endT)
    const lowest = [...inWindow.map((v) => v.height), ...(before === null ? [] : [before])]
    const best = Math.max(0, ...variants.filter((v) => v.t <= step.t).map((v) => v.height))
    const move = step.kind === 'worse' ? inWindow.find((v) => before !== null && v.height < before) : step.kind === 'better' ? inWindow.find((v) => before !== null && v.height > before) : undefined
    const recovered = step.kind === 'better' ? (before !== null && before >= best ? { t: step.t } : inWindow.find((v) => v.height >= best)) : undefined
    out.push({
      step,
      endT,
      heightBefore: before,
      lowestHeight: lowest.length ? Math.min(...lowest) : null,
      reactionMs: move ? move.t - step.t : null,
      stalls: stalls.filter((s) => s.from > step.t && s.from <= endT).length,
      stalledMs: stalls.reduce((sum, s) => sum + Math.max(0, Math.min(s.to, endT) - Math.max(s.from, step.t)), 0),
      recoveredMs: recovered ? recovered.t - step.t : null,
    })
  })
  return out
}
