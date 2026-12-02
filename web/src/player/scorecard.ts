// The end of a scenario, per quadrant, in sentences: what it did when the network got worse and when it recovered. Built from the
// reactions (history/reaction.ts), so it says only what the events show.
import { reactions, type Reaction } from '../history/reaction'
import { sessionEvents, summarize } from '../telemetry/metrics'
import type { TelemetryEvent } from '../telemetry/types'

export interface ScoreRow {
  slot: number
  /** "bbb-hls · HTTP/2 · pinned". */
  label: string
  sentences: string[]
}

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`
const times = (n: number) => (n === 1 ? '1 time' : `${n} times`)

const PROTOCOL: Record<string, string> = { h1: 'HTTP/1.1', h2: 'HTTP/2', h3: 'HTTP/3' }

/** What one reaction says. A change that is only the start of the run says nothing; one that mixed better and worse is skipped. */
export function sentencesFor(r: Reaction): string[] {
  const froze = r.stalls > 0 ? `Froze ${times(r.stalls)}, ${secs(r.stalledMs)} in all` : 'Never froze'
  if (r.step.kind === 'worse') {
    const quality =
      r.reactionMs !== null && r.lowestHeight !== null
        ? `Stepped down to ${r.lowestHeight}p after ${secs(r.reactionMs)}`
        : `Kept the same quality${r.heightBefore !== null ? ` (${r.heightBefore}p)` : ''}`
    return [`When the network got worse (${r.step.summary}): ${quality}. ${froze}.`]
  }
  if (r.step.kind === 'better') {
    const back =
      r.recoveredMs === null ? 'Did not get back to its best quality'
      : r.recoveredMs === 0 ? 'Was already at its best quality'
      : `Back to its best quality after ${secs(r.recoveredMs)}`
    return [`When it recovered: ${back}. ${froze}.`]
  }
  return []
}

export function scorecard(events: readonly TelemetryEvent[], now: number, slots = 4): ScoreRow[] {
  const rows: ScoreRow[] = []
  for (let slot = 0; slot < slots; slot++) {
    const own = sessionEvents(events, slot)
    if (!own.length) continue
    const summary = summarize(events, slot, now)
    const pinned = events.findLast((e) => e.slot === slot && e.type === 'abr-cap')?.data.pinned === true
    // A single-file MP4 has one quality whatever the settings say; its player reports that (media-element.ts).
    const fixed = own.some((e) => e.type === 'variant-change' && e.data.fixed === true)
    const label = [own[0].streamId, summary?.transport ? PROTOCOL[summary.transport] : null, fixed ? 'fixed quality (one file)' : pinned ? 'pinned' : 'adaptive'].filter(Boolean).join(' · ')
    rows.push({ slot, label, sentences: reactions(events, slot, now).flatMap(sentencesFor) })
  }
  return rows
}
