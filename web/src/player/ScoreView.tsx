import type { ScoreRow } from './scorecard'
import './scenario.css'

/** What each player did, in sentences: shown at the end of a scenario and again when a saved run is replayed. */
export function Scorecard({ rows }: { rows: ScoreRow[] }) {
  return (
    <div className="scorecard">
      <h3>What each player did</h3>
      {rows.length === 0 ? <p className="muted">Nothing was playing.</p> : rows.map((r) => (
        <div key={r.slot} className="score-row">
          <strong>
            Quadrant {r.slot + 1}: {r.label}
          </strong>
          {r.sentences.map((s) => (
            <p key={s}>{s}</p>
          ))}
        </div>
      ))}
    </div>
  )
}
