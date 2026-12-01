import { useTelemetryVersion } from '../telemetry/useTelemetry'
import { telemetry } from '../telemetry/store'
import { termById } from './glossary'
import { plainStats, type PlainStats } from './plain'
import './plain.css'

const seconds = (s: number) => (s < 10 ? s.toFixed(1) : String(Math.round(s)))
const BUFFER_FULL_S = 30

/** What the overlay draws for one quadrant's stats; split from the live reading so it can be rendered from fixtures. */
export function PlainStatsView({ stats }: { stats: PlainStats }) {
  const softer = stats.height !== null && stats.bestHeight !== null && stats.height < stats.bestHeight
  return (
    <div className={stats.stalledNow ? 'plain frozen-now' : 'plain'} aria-live="polite">
      {stats.stalledNow && <div className="plain-alert">Frozen: waiting for video</div>}
      <div className="plain-row" title={termById('protocol').meaning}>
        <span className="plain-label">Connection</span>
        <span className="plain-badge">{stats.protocol ?? '…'}</span>
      </div>
      <div className="plain-row" title={termById('quality').meaning}>
        <span className="plain-label">Quality</span>
        <span className={softer ? 'plain-value lowered' : 'plain-value'}>
          {stats.height === null ? '…' : `${stats.height}p`}
          {softer && <span className="plain-was"> was {stats.bestHeight}p</span>}
        </span>
      </div>
      <div className="plain-row" title={termById('buffer').meaning}>
        <span className="plain-label">Stored ahead</span>
        <span className="plain-value">
          {stats.bufferS === null ? '…' : `${seconds(stats.bufferS)} s`}
          <span className={`plain-meter ${stats.buffer ?? ''}`} aria-hidden="true">
            <span style={{ width: `${Math.min(1, (stats.bufferS ?? 0) / BUFFER_FULL_S) * 100}%` }} />
          </span>
        </span>
      </div>
      <div className="plain-row" title={termById('frozen').meaning}>
        <span className="plain-label">Frozen</span>
        <span className={stats.stalls > 0 ? 'plain-value lowered' : 'plain-value'}>{stats.stalls === 0 ? 'never' : `${stats.stalls} time${stats.stalls === 1 ? '' : 's'}, ${seconds(stats.stalledS)} s`}</span>
      </div>
    </div>
  )
}

export function PlainStatsOverlay({ slot }: { slot: number }) {
  useTelemetryVersion()
  const stats = plainStats(telemetry.getEvents(), slot, performance.now())
  return stats ? <PlainStatsView stats={stats} /> : null
}
