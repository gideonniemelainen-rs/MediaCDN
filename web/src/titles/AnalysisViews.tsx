import { useState } from 'react'
import { BenchReportView } from '../BenchPanel'
import { DELIVERY_LABEL, type Delivery } from '../deliveries'
import { LineChart } from '../history/LineChart'
import { formatAge } from '../history/format'
import { formatBytes, formatDuration } from '../upload/format'
import { againstOthers, ladderRows, readReport, roundSeries, stageShares, trendSeries } from './analysis'
import { optionsLabel } from './format'
import type { SessionFigures, TitleAnalysis, UploadAnalysis } from './types'

const f = (v: number | null, digits = 0) => (v === null || !Number.isFinite(v) ? '–' : v.toFixed(digits))
const round = (t: number) => (Number.isInteger(t) ? `Round ${t + 1}` : '')

/** Where an upload's time went, one block per stage in pipeline order, widths in proportion. */
export function StageBar({ upload }: { upload: UploadAnalysis }) {
  const { shares, totalMs } = stageShares(upload.stages)
  if (shares.length === 0) return <p className="muted">No stage timings were recorded.</p>
  return (
    <div className="charts stage-bar-wrap" role="img" aria-label={`Time by stage: ${shares.map((s) => `${s.label} ${formatDuration(s.ms)}`).join(', ')}; ${formatDuration(totalMs)} in all`}>
      <div className="stage-bar" aria-hidden="true">
        {shares.map((s, i) => (
          <span key={s.id} style={{ width: `${s.share * 100}%`, background: `var(--series-${(i % 4) + 1})` }} title={`${s.label}: ${formatDuration(s.ms)}`} />
        ))}
      </div>
    </div>
  )
}

/** One upload's performance: where the time went, what the ladder decided, what validation warned about. */
export function UploadAnalysisCard({ upload, all, now }: { upload: UploadAnalysis; all: UploadAnalysis[]; now: number }) {
  const { shares, totalMs, slowest } = stageShares(upload.stages)
  const share = (id: string) => shares.find((s) => s.id === id)
  const versus = againstOthers(upload, all)
  const options = optionsLabel(upload.options)
  const rows = upload.ladder ? ladderRows(upload.ladder.rungs) : []
  return (
    <article className="card" aria-label={`Upload ${upload.name}`}>
      <h3>
        {upload.name} <span className={`pill ${upload.status}`}>{upload.status}</span>
      </h3>
      <p className="muted">
        {formatAge(upload.at, now)} by {upload.owner}
        {upload.durationMs !== null && <> · took {formatDuration(upload.durationMs)}</>}
        {upload.bytes !== null && <> · source {formatBytes(upload.bytes)}</>}
        {upload.packagedBytes !== null && <> · packaged {formatBytes(upload.packagedBytes)}</>}
        {(upload.packager || options) && <> · {[upload.packager, options].filter(Boolean).join(', ')}</>}
      </p>
      {versus && (
        <p>
          {versus.ratio >= 1 ? `${f(versus.ratio, 1)}× as long as` : `${f(1 / versus.ratio, 1)}× faster than`} the median of this Title's other uploads ({formatDuration(versus.medianMs)}).
        </p>
      )}
      <StageBar upload={upload} />
      <table className="history">
        <thead>
          <tr>
            <th>Stage</th>
            <th>Status</th>
            <th className="num">Time</th>
            <th className="num">Share</th>
            <th>What it did</th>
          </tr>
        </thead>
        <tbody>
          {upload.stages.map((s) => (
            <tr key={s.id} className={slowest?.id === s.id ? 'slowest' : undefined}>
              <td>{s.label}</td>
              <td>{s.status}</td>
              <td className="num">{s.durationMs === null ? '–' : formatDuration(s.durationMs)}</td>
              <td className="num">{share(s.id) ? `${f(share(s.id)!.share * 100)}%` : '–'}</td>
              <td className="name">{s.summary ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {totalMs > 0 && slowest && <p className="muted">{slowest.label} took the longest: {f(slowest.share * 100)}% of the {formatDuration(totalMs)} the stages ran.</p>}
      {upload.ladder && (
        <>
          <h4>Ladder</h4>
          <p className="muted">
            {upload.ladder.fixed ? `The fixed table${upload.ladder.reason ? `: ${upload.ladder.reason}` : ''}.` : `Measured for this content${upload.ladder.class ? ` (${upload.ladder.class})` : ''}.`}
          </p>
          <table className="history">
            <thead>
              <tr>
                <th>Rung</th>
                <th className="num">kbps</th>
                <th className="num">Fixed table</th>
                <th className="num">Difference</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.height}>
                  <td>{r.height}p</td>
                  <td className="num">{r.kbps}</td>
                  <td className="num">{r.fixedKbps ?? '–'}</td>
                  <td className="num">{r.deltaPct === null ? '–' : `${r.deltaPct > 0 ? '+' : ''}${r.deltaPct}%`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      {upload.warnings.length > 0 && (
        <>
          <h4>Validation warnings</h4>
          <ul>
            {upload.warnings.map((w, i) => (
              <li key={i}>{typeof w === 'string' ? w : JSON.stringify(w)}</li>
            ))}
          </ul>
        </>
      )}
    </article>
  )
}

export function UploadAnalysisView({ analysis, now }: { analysis: TitleAnalysis; now: number }) {
  if (analysis.uploads.length === 0) return <p className="muted">No upload of this Title is on record, so there is no upload performance to show. A sample Title was packaged from its source, not uploaded.</p>
  return (
    <>
      {analysis.uploads.map((u) => (
        <UploadAnalysisCard key={u.id} upload={u} all={analysis.uploads} now={now} />
      ))}
    </>
  )
}

const deliveryName = (d: string) => DELIVERY_LABEL[d as Delivery] ?? d

/** What the Player's quadrants measured, per run: one row per quadrant. */
export function SessionTable({ sessions, now }: { sessions: SessionFigures[]; now: number }) {
  return (
    <table className="history">
      <thead>
        <tr>
          <th>When</th>
          <th>Delivery</th>
          <th className="num">Startup ms</th>
          <th className="num">Rebuffers</th>
          <th className="num">Rebuffer ratio</th>
          <th className="num">Avg kbps</th>
          <th className="num">Segment ms</th>
          <th className="num">Throughput kbps</th>
          <th className="num">Errors</th>
        </tr>
      </thead>
      <tbody>
        {sessions.map((s) => (
          <tr key={`${s.runId}-${s.slot}`}>
            <td title={new Date(s.at).toLocaleString()}>{formatAge(s.at, now)}</td>
            <td>{deliveryName(s.delivery)}</td>
            <td className="num">{f(s.startupMs)}</td>
            <td className="num">{f(s.rebufferCount)}</td>
            <td className="num">{s.rebufferRatio === null ? '–' : `${f(s.rebufferRatio * 100, 1)}%`}</td>
            <td className="num">{f(s.avgBitrateKbps)}</td>
            <td className="num">{f(s.meanSegmentLatencyMs, 1)}</td>
            <td className="num">{f(s.throughputKbps)}</td>
            <td className="num">{f(s.errors)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** The benchmark runs of a Title: per-round lines and the tables for the run you pick, and the runs over time. */
export function DeliveryAnalysisView({ analysis, now }: { analysis: TitleAnalysis; now: number }) {
  const [picked, setPicked] = useState<string | null>(null)
  const runs = analysis.benchmarks
  const run = runs.find((b) => b.runId === picked) ?? runs[0]
  const report = run ? readReport(run) : null
  const trend = trendSeries(runs)
  const first = report ? roundSeries(report, 'firstSegmentMs') : []
  const ttfb = report ? roundSeries(report, 'ttfbMs') : []
  const maxRound = Math.max(1, ...first.flatMap((s) => s.points.map((p) => p.t)))
  const empty = runs.length === 0 && analysis.sessions.length === 0
  return (
    <>
      {empty && <p className="muted">No benchmark of this Title is on record. Run the delivery benchmark, or play it in the Player and save a run.</p>}
      {runs.length > 0 && (
        <section aria-labelledby="bench-h">
          <h2 id="bench-h">Delivery benchmark</h2>
          {runs.length > 1 && (
            <label>
              Run{' '}
              <select value={run.runId} onChange={(e) => setPicked(e.target.value)}>
                {runs.map((b) => (
                  <option key={b.runId} value={b.runId}>
                    {new Date(b.at).toLocaleString()} ({b.runId})
                  </option>
                ))}
              </select>
            </label>
          )}
          {!report && <p className="auth-error">This run's report is in a format this page does not know (version {run.schemaVersion}), so it cannot be drawn.</p>}
          {report && (
            <>
              <p className="muted">
                {report.config.rung}, {report.config.rounds} rounds × {report.config.segments} segments · {formatAge(run.at, now)} by {run.owner}
              </p>
              <div className="charts">
                <LineChart title="First segment, by round" unit="ms" series={first} duration={maxRound} formatX={round} xLabel="Round" slotName={(slot) => first[slot]?.label ?? ''} />
                <LineChart title="Time to first byte, by round" unit="ms" series={ttfb} duration={maxRound} formatX={round} xLabel="Round" slotName={(slot) => ttfb[slot]?.label ?? ''} />
              </div>
              <div className="panel run-panel">
                <BenchReportView report={report} />
              </div>
            </>
          )}
          {trend.runs.length > 1 && (
            <div className="charts">
              <LineChart
                title="Median segment time, run by run"
                unit="ms"
                series={trend.series}
                duration={trend.runs.length - 1}
                formatX={(t) => (Number.isInteger(t) && trend.runs[t] ? new Date(trend.runs[t].at).toLocaleDateString() : '')}
                xLabel="Run"
                slotName={(slot) => trend.series[slot]?.label ?? ''}
              />
            </div>
          )}
        </section>
      )}
      {analysis.sessions.length > 0 && (
        <section aria-labelledby="sessions-h">
          <h2 id="sessions-h">Played in the Player</h2>
          <SessionTable sessions={analysis.sessions} now={now} />
        </section>
      )}
    </>
  )
}
