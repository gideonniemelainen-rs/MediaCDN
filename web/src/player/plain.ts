// What a quadrant is doing, in words a person who does not know streaming can follow: which connection type, how sharp the picture
// is, how much video is stored ahead, whether it froze. Pure, from the same events as the technical overlay.
import { sessionEvents, summarize } from '../telemetry/metrics'
import type { TelemetryEvent } from '../telemetry/types'

export type BufferLevel = 'healthy' | 'low' | 'empty'

export interface PlainStats {
  /** "HTTP/3", or null before a request has said; "One file" for a single-file MP4, which makes no segment requests to say. */
  protocol: string | null
  /** The picture's height now, in pixels. */
  height: number | null
  /** The sharpest it has been in this session; shown when it is sharper than now. */
  bestHeight: number | null
  /** Seconds of video stored ahead of what is on screen. */
  bufferS: number | null
  buffer: BufferLevel | null
  /** Times it froze to wait for more video, and for how long in all. */
  stalls: number
  stalledS: number
  /** Frozen at this moment. */
  stalledNow: boolean
  /** The first picture has been shown. */
  started: boolean
}

const PROTOCOL: Record<string, string> = { h1: 'HTTP/1.1', h2: 'HTTP/2', h3: 'HTTP/3' }
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** Under a second stored it is about to freeze; under five it is at risk. */
export const bufferLevel = (s: number): BufferLevel => (s < 1 ? 'empty' : s < 5 ? 'low' : 'healthy')

export function plainStats(events: readonly TelemetryEvent[], slot: number, now: number): PlainStats | null {
  const summary = summarize(events, slot, now)
  if (!summary) return null
  const session = sessionEvents(events, slot)
  const firstFrame = session.find((e) => e.type === 'first-frame')
  const heights = session.flatMap((e) => (e.type === 'variant-change' ? (num(e.data.height) ?? []) : []))
  const lastSample = session.findLast((e) => e.type === 'sample')
  const height = num(lastSample?.data.height) ?? heights.at(-1) ?? null
  const bufferS = num(lastSample?.data.bufferedAhead)
  const lastBuffering = session.findLast((e) => e.type === 'buffering-start' || e.type === 'buffering-end')
  return {
    protocol: session.some((e) => e.type === 'variant-change' && e.data.fixed === true) ? 'One file' : summary.transport ? (PROTOCOL[summary.transport] ?? null) : null,
    height,
    bestHeight: heights.length ? Math.max(...heights) : null,
    bufferS,
    buffer: bufferS === null ? null : bufferLevel(bufferS),
    stalls: summary.rebufferCount,
    stalledS: summary.rebufferMs / 1000,
    stalledNow: Boolean(firstFrame && lastBuffering?.type === 'buffering-start' && lastBuffering.t >= firstFrame.t),
    started: Boolean(firstFrame),
  }
}
