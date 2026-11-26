// The benchmark report (what tools/bench-run.mjs returns, and tools/bench.mjs writes to bench/report.json): its shape and a check
// for it. Pure. A Title's saved reports come from GET /titles/:id/analysis (titles/api.ts).

interface Stat { n: number; p50: number; p95: number; p99: number; mean: number }
interface TargetResult {
  requests: number
  errors: number
  bytes: number
  ttfbMs: Stat
  segmentMs: Stat
  segmentMbps: number
  hitRatio: number | null
}
interface Scenario {
  label: string
  viewsPerMonth: number
  gbPerMonth: number
  direct: number
  cdn: number
  delta: number
}
export interface BenchReport {
  generatedAt: string
  config: { slug: string; rung: string; segments: number; rounds: number; targets: { name: string; base: string }[] }
  results: Record<string, TargetResult>
  cost: {
    assumptions: { hitRatio: number; hitRatioSource: string; note: string }
    scenarios: Scenario[]
    breakEvenGbPerMonth: number | null
    ratesNote: string
  }
}

export function isReport(x: unknown): x is BenchReport {
  const r = x as BenchReport | null
  return !!r && typeof r === 'object' && !!r.results && !!r.config && !!r.cost
}
