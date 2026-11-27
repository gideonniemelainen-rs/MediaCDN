// What the sliders of the network panel mean: positions on a scale, and the conditions they make. Pure, so the mapping is tested
// and the panel only draws. The scales are stepped on purpose: bandwidth matters in ratios (1.6 vs 3 Mbps), not in kbps.
import { LIMITS, type Conditions } from '@shared/net-profiles.ts'

/** Bandwidth positions, in kbps, slowest first; the last is no limit (null). */
export const BANDWIDTH_STEPS: readonly (number | null)[] = [64, 128, 256, 512, 768, 1_000, 1_600, 2_500, 5_000, 10_000, 20_000, 50_000, 100_000, null]
export const RTT_MAX = 500
export const LOSS_MAX = 10
/** What the sliders use for MTU: a real link's, because loopback's 16 kB packets would make a per-packet loss rate unfair to QUIC. */
export const SHAPED_MTU = 1500

/** The position whose bandwidth is the nearest to `kbps` (on a ratio scale); null is the last position. */
export function bandwidthPos(kbps: number | null): number {
  if (kbps === null) return BANDWIDTH_STEPS.length - 1
  let best = 0
  let bestGap = Infinity
  BANDWIDTH_STEPS.forEach((s, i) => {
    if (s === null) return
    const gap = Math.abs(Math.log(s / kbps))
    if (gap < bestGap) [best, bestGap] = [i, gap]
  })
  return best
}

export const bandwidthAt = (pos: number): number | null => BANDWIDTH_STEPS[Math.min(Math.max(Math.round(pos), 0), BANDWIDTH_STEPS.length - 1)] ?? null

export function bandwidthLabel(kbps: number | null): string {
  if (kbps === null) return 'no limit'
  return kbps >= 1_000 ? `${+(kbps / 1_000).toFixed(1)} Mbps` : `${kbps} kbps`
}

/** The conditions a set of slider values means. Everything is clamped into what the helper accepts, so a drag can never be refused. */
export function conditionsFromSliders(v: { rttMs: number; lossPct: number; downPos: number; upPos: number }): Conditions {
  const clamp = (n: number, [lo, hi]: readonly number[]) => Math.min(Math.max(n, lo), hi)
  return {
    rttMs: Math.round(clamp(v.rttMs, LIMITS.rttMs)),
    lossPct: Math.round(clamp(v.lossPct, LIMITS.lossPct) * 10) / 10,
    downKbps: bandwidthAt(v.downPos),
    upKbps: bandwidthAt(v.upPos),
    mtu: SHAPED_MTU,
  }
}

/** The slider values that show some conditions (those of a profile, or what the helper reports as applied). */
export function slidersFromConditions(c: Conditions) {
  return { rttMs: Math.min(c.rttMs, RTT_MAX), lossPct: Math.min(c.lossPct, LOSS_MAX), downPos: bandwidthPos(c.downKbps), upPos: bandwidthPos(c.upKbps) }
}
