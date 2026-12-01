// Puts the network's changes into the telemetry, so a rebuffer or a quality switch can be lined up with the change that caused it.
// The helper says when it applied each change (`appliedAt`, epoch ms); that is converted onto the telemetry's own clock.
import { NETWORK_SLOT, type TelemetryEvent } from '../telemetry/types'
import type { HelperStatus } from './api'

/** What a change event carries, and what a saved run says was in force. */
export interface NetConditions {
  active: boolean
  profile: string | null
  rttMs: number
  lossPct: number
  downKbps: number | null
  upKbps: number | null
  mtu: number | null
}

export const netConditions = (s: HelperStatus): NetConditions => ({
  active: s.active,
  profile: s.profile,
  rttMs: s.conditions.rttMs,
  lossPct: s.conditions.lossPct,
  downKbps: s.conditions.downKbps,
  upKbps: s.conditions.upKbps,
  mtu: s.conditions.mtu,
})

interface Sink {
  record(e: Omit<TelemetryEvent, 't'> & { t?: number }): void
}

/**
 * Watches the helper's status and records a `net-change` for each change it has not seen. The first status seen is recorded at the
 * moment it is seen (it may be older than this page, so its own time is not on this clock); later ones at the helper's own time,
 * so a change is placed where it happened even if the page only noticed it a poll later.
 */
export function createNetworkRecorder(sink: Sink, clock: { now(): number; timeOrigin: number } = performance) {
  let seen: number | null | undefined
  let latest: NetConditions | null = null
  return {
    observe(status: HelperStatus) {
      latest = netConditions(status)
      if (seen !== undefined && status.appliedAt === seen) return
      const first = seen === undefined
      seen = status.appliedAt
      const t = first || status.appliedAt === null ? clock.now() : Math.min(Math.max(status.appliedAt - clock.timeOrigin, 0), clock.now())
      sink.record({ t, slot: NETWORK_SLOT, streamId: '', delivery: 'local', type: 'net-change', data: { ...latest } })
    },
    /** The conditions last reported, for the `env` of a saved run; null if the helper has not been seen. */
    latest: () => latest,
  }
}
