import { useMemo } from 'react'
import { networkSteps } from './reaction'
import { Scorecard } from '../player/ScoreView'
import { scorecard } from '../player/scorecard'
import { buildTimeline } from '../player/timeline'
import { TimelineView } from '../player/ThrottleTimeline'
import type { EventsBlob } from './types'

const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`

/**
 * The network half of a saved run: the connection speed against each player's quality over the whole run, what each change did
 * to each player, and the changes themselves. Nothing when the run was made without shaping. Rebuilt from the stored events with
 * the code the live scenario uses, so a replay says what the live run said.
 */
export function RunReplay({ blob }: { blob: Pick<EventsBlob, 'events' | 'nowMs'> }) {
  const view = useMemo(() => {
    const steps = networkSteps(blob.events)
    if (steps.length === 0) return null
    const first = Math.min(...blob.events.filter((e) => e.slot >= 0).map((e) => e.t))
    // The window is the whole run, not the live strip's last 90 seconds.
    const timeline = buildTimeline(blob.events, blob.nowMs, { windowSec: (blob.nowMs - Math.min(...blob.events.map((e) => e.t))) / 1000 + 1 })
    return { steps, first, timeline, rows: scorecard(blob.events, blob.nowMs) }
  }, [blob])
  if (!view) return null
  return (
    <div className="panel run-replay">
      <strong>The network during this run</strong>
      {view.timeline && <TimelineView timeline={view.timeline} />}
      <Scorecard rows={view.rows} />
      <ol className="replay-steps">
        {view.steps.map((s) => (
          <li key={s.t}>
            {s.kind === 'start' || s.t <= view.first ? 'At the start' : secs(s.t - view.first)}: {s.summary}
          </li>
        ))}
      </ol>
    </div>
  )
}
