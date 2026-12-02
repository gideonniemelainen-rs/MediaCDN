// The data of the live strip: how fast the connection is allowed to be, and what each player's picture quality did, on one time axis,
// with the moments each froze. Pure, from the telemetry (live or saved). Times are seconds from the start of the window.
import { capacity, conditionsOf } from '../history/reaction'
import { sessionEvents } from '../telemetry/metrics'
import { NETWORK_SLOT, type TelemetryEvent } from '../telemetry/types'
import { describeConditions } from '@shared/net-profiles.ts'

export interface Timeline {
  /** Seconds the window spans (at most `windowSec`). */
  spanSec: number
  /** Connection speed over time, a step line: `kbps` null when nothing limits it. */
  net: { t: number; kbps: number | null; label: string }[]
  /** The largest finite speed shown, so the axis can leave "no limit" room above it. */
  maxKbps: number
  players: { slot: number; label: string; quality: { t: number; height: number }[]; stalls: { from: number; to: number }[] }[]
  maxHeight: number
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export function buildTimeline(events: readonly TelemetryEvent[], now: number, { windowSec = 90, slots = 4 } = {}): Timeline | null {
  const mine = events.filter((e) => e.slot >= 0 || e.type === 'net-change')
  if (mine.length === 0) return null
  const first = Math.min(...mine.map((e) => e.t))
  const t0 = Math.max(first, now - windowSec * 1000)
  const at = (t: number) => Math.min(Math.max((t - t0) / 1000, 0), (now - t0) / 1000)
  const spanSec = (now - t0) / 1000
  if (spanSec <= 0) return null

  // The network: the change in force when the window opens (drawn from its left edge), then every change inside it, and the
  // last value carried to now.
  const changes = events.filter((e) => e.slot === NETWORK_SLOT && e.type === 'net-change' && e.t <= now)
  const inForce = changes.findLast((e) => e.t <= t0)
  const shown = [...(inForce ? [inForce] : []), ...changes.filter((e) => e.t > t0)]
  const net = shown.map((e) => {
    const c = conditionsOf(e)
    const cap = capacity(c)
    return { t: e === inForce ? 0 : at(e.t), kbps: Number.isFinite(cap) ? cap : null, label: describeConditions(c) }
  })
  const finite = net.flatMap((n) => (n.kbps === null ? [] : [n.kbps]))

  const players: Timeline['players'] = []
  for (let slot = 0; slot < slots; slot++) {
    const session = sessionEvents(events, slot)
    const firstFrame = session.find((e) => e.type === 'first-frame')
    if (!firstFrame) continue
    const heights = session.flatMap((e) => (e.type === 'variant-change' && num(e.data.height) !== null && e.t <= now ? [{ t: e.t, height: num(e.data.height)! }] : []))
    const before = heights.findLast((h) => h.t <= t0)
    const quality = [...(before ? [{ t: 0, height: before.height }] : []), ...heights.filter((h) => h.t > t0).map((h) => ({ t: at(h.t), height: h.height }))]
    const stalls: { from: number; to: number }[] = []
    let open: number | null = null
    for (const e of session) {
      if (e.t < firstFrame.t || e.t > now) continue
      if (e.type === 'buffering-start' && open === null) open = e.t
      else if (e.type === 'buffering-end' && open !== null) {
        if (e.t > t0) stalls.push({ from: at(Math.max(open, t0)), to: at(e.t) })
        open = null
      }
    }
    if (open !== null) stalls.push({ from: at(Math.max(open, t0)), to: at(now) })
    const pinned = events.findLast((e) => e.slot === slot && e.type === 'abr-cap')?.data.pinned === true
    const fixed = session.some((e) => e.type === 'variant-change' && e.data.fixed === true)
    players.push({ slot, label: `${session[0].streamId}${fixed ? ' (fixed quality)' : pinned ? ' (pinned)' : ''}`, quality, stalls })
  }
  const maxHeight = Math.max(360, ...players.flatMap((p) => p.quality.map((q) => q.height)))
  return { spanSec, net, maxKbps: finite.length ? Math.max(...finite) : 0, players, maxHeight }
}
