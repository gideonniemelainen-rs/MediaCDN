import { telemetry } from '../telemetry/store'
import { useTelemetryVersion } from '../telemetry/useTelemetry'
import { buildTimeline, type Timeline } from './timeline'
import './timeline.css'

const W = 720
const H_NET = 90
const H_Q = 130
const PAD = { l: 52, r: 10, t: 8, b: 18 }

const seconds = (s: number) => `${Math.round(s)} s`
const speed = (kbps: number | null) => (kbps === null ? 'no limit' : kbps >= 1000 ? `${+(kbps / 1000).toFixed(1)} Mbps` : `${kbps} kbps`)

/** Where the lines are drawn: x from seconds, y from a value on 0..max (the top of the plot being `max`). */
const scale = (span: number, max: number, h: number) => ({
  x: (t: number) => PAD.l + (t / Math.max(span, 1)) * (W - PAD.l - PAD.r),
  y: (v: number) => PAD.t + (1 - Math.min(v / max, 1)) * (h - PAD.t - PAD.b),
})

const stepPath = (points: { x: number; y: number }[], endX: number) =>
  points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${points[i - 1]?.y ?? p.y} L${p.x},${p.y}`).join(' ') + (points.length ? ` L${endX},${points.at(-1)!.y}` : '')

/** What the strip draws; split from the live reading so it can be rendered from a fixture. */
export function TimelineView({ timeline }: { timeline: Timeline }) {
  const { spanSec, net, players, maxHeight } = timeline
  // "No limit" is drawn above the fastest limit that was ever set, so a drop is a visible step down from it.
  const top = (timeline.maxKbps || 10_000) * 1.25
  const sn = scale(spanSec, top, H_NET)
  const sq = scale(spanSec, maxHeight * 1.1, H_Q)
  const netPts = net.map((n) => ({ x: sn.x(n.t), y: sn.y(n.kbps ?? top) }))
  const right = W - PAD.r
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * spanSec)
  return (
    <div className="timeline">
      <p className="timeline-title">Connection speed</p>
      <svg viewBox={`0 0 ${W} ${H_NET}`} role="img" aria-label={`Connection speed over the last ${seconds(spanSec)}: ${net.map((n) => speed(n.kbps)).join(', then ')}`}>
        <line className="axis" x1={PAD.l} x2={right} y1={H_NET - PAD.b} y2={H_NET - PAD.b} />
        <path className="net-line" d={stepPath(netPts, right)} fill="none" />
        {net.map((n, i) => (
          <text key={i} className="net-label" x={Math.min(sn.x(n.t) + 4, right - 70)} y={Math.max(sn.y(n.kbps ?? top) - 4, 12)}>
            {speed(n.kbps)}
          </text>
        ))}
      </svg>
      <p className="timeline-title">Picture quality</p>
      <svg viewBox={`0 0 ${W} ${H_Q}`} role="img" aria-label={`Picture quality of each player over the last ${seconds(spanSec)}`}>
        {[240, 480, 720, 1080].filter((h) => h <= maxHeight * 1.1).map((h) => (
          <g key={h}>
            <line className="grid" x1={PAD.l} x2={right} y1={sq.y(h)} y2={sq.y(h)} />
            <text className="tick" x={PAD.l - 6} y={sq.y(h) + 4} textAnchor="end">
              {h}p
            </text>
          </g>
        ))}
        {players.flatMap((p) => p.stalls.map((s, i) => <rect key={`${p.slot}-${i}`} className={`stall s${p.slot}`} x={sq.x(s.from)} y={PAD.t} width={Math.max(sq.x(s.to) - sq.x(s.from), 2)} height={H_Q - PAD.t - PAD.b} />))}
        {players.map((p) => (
          <path key={p.slot} className={`quality s${p.slot}`} fill="none" d={stepPath(p.quality.map((q) => ({ x: sq.x(q.t), y: sq.y(q.height) })), right)} />
        ))}
        {ticks.map((t) => (
          <text key={t} className="tick" x={sq.x(t)} y={H_Q - 4} textAnchor="middle">
            {seconds(t - spanSec)}
          </text>
        ))}
      </svg>
      <ul className="timeline-legend">
        {players.map((p) => (
          <li key={p.slot} className={`s${p.slot}`}>
            <span className="swatch" aria-hidden="true" /> Quadrant {p.slot + 1}: {p.label}
          </li>
        ))}
        <li className="stall-key">
          <span className="swatch" aria-hidden="true" /> frozen
        </li>
      </ul>
    </div>
  )
}

export function ThrottleTimeline() {
  useTelemetryVersion()
  const timeline = buildTimeline(telemetry.getEvents(), performance.now())
  if (!timeline) return null
  return (
    <div className="panel">
      <strong>Connection speed and picture quality</strong>
      <TimelineView timeline={timeline} />
    </div>
  )
}
