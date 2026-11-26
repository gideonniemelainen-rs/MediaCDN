import { useEffect, useState } from 'react'
import { isReport, loadRunReport, type BenchReport } from './benchReport'

export type { BenchReport }

const f = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '-' : v.toFixed(d))
const usd = (v: number) => `$${v < 1 ? v.toFixed(3) : v.toFixed(2)}`

/** `runId`: show the report that benchmark run saved (the page was opened with /?bench=<run id>), instead of waiting for a file. */
export function BenchPanel({ runId }: { runId?: string }) {
  const [report, setReport] = useState<BenchReport | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [source, setSource] = useState<string | null>(null)

  useEffect(() => {
    if (!runId) return
    let current = true
    loadRunReport(runId).then(
      (r) => { if (current) { setReport(r); setError(null); setSource(`run ${runId}`) } },
      (e) => { if (current) { setReport(null); setError(e instanceof Error ? e.message : String(e)) } },
    )
    return () => { current = false }
  }, [runId])

  async function onFile(file: File | undefined) {
    if (!file) return
    try {
      const json: unknown = JSON.parse(await file.text())
      if (!isReport(json)) throw new Error('not a bench report (expected results, config and cost)')
      setReport(json)
      setError(null)
      setSource(file.name)
    } catch (e) {
      setReport(null)
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const names = report ? Object.keys(report.results) : []
  return (
    <div className="panel">
      <div className="panel-bar">
        <strong>Delivery benchmark</strong>
        <label>
          load report <input type="file" accept="application/json,.json" onChange={(e) => void onFile(e.target.files?.[0])} />
        </label>
        {report && (
          <span>
            {source && <>{source}: </>}{report.config.slug} / {report.config.rung}, {report.config.rounds} rounds x {report.config.segments} segments,{' '}
            {new Date(report.generatedAt).toLocaleString()}
          </span>
        )}
        {error && <span className="error">{error}</span>}
      </div>
      {!report && !error && <p>Run <code>node tools/bench.mjs --target name=baseUrl ...</code>, then load <code>bench/report.json</code>.</p>}
      {report && (
        <>
          <table>
            <thead>
              <tr>
                <th>target</th><th>reqs</th><th>err</th><th>ttfb p50</th><th>p95</th><th>p99</th>
                <th>segment p50 ms</th><th>p95</th><th>Mbps</th><th>hit %</th>
              </tr>
            </thead>
            <tbody>
              {names.map((n) => {
                const r = report.results[n]
                return (
                  <tr key={n}>
                    <td>{n}</td><td>{r.requests}</td><td>{r.errors}</td>
                    <td>{f(r.ttfbMs.p50)}</td><td>{f(r.ttfbMs.p95)}</td><td>{f(r.ttfbMs.p99)}</td>
                    <td>{f(r.segmentMs.p50)}</td><td>{f(r.segmentMs.p95)}</td>
                    <td>{f(r.segmentMbps, 0)}</td><td>{r.hitRatio === null ? '-' : f(r.hitRatio * 100, 0)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          <table>
            <thead>
              <tr><th>scenario</th><th>views/month</th><th>GB/month</th><th>S3 direct</th><th>via CDN</th><th>CDN minus direct</th></tr>
            </thead>
            <tbody>
              {report.cost.scenarios.map((s) => (
                <tr key={s.label}>
                  <td>{s.label}</td><td>{s.viewsPerMonth.toLocaleString()}</td><td>{f(s.gbPerMonth, 2)}</td>
                  <td>{usd(s.direct)}</td><td>{usd(s.cdn)}</td><td>{s.delta > 0 ? '+' : '-'}{usd(Math.abs(s.delta))}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p>
            Cache hit ratio {f(report.cost.assumptions.hitRatio * 100, 0)}% ({report.cost.assumptions.hitRatioSource}).{' '}
            {report.cost.breakEvenGbPerMonth === null
              ? 'The CDN does not become cheaper at any volume with these rates.'
              : `The CDN becomes cheaper at about ${f(report.cost.breakEvenGbPerMonth, 0)} GB/month.`}{' '}
            {report.cost.assumptions.note}. {report.cost.ratesNote}
          </p>
        </>
      )}
    </div>
  )
}
