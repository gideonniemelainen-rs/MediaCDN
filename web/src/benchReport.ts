// The benchmark report (what tools/bench-run.mjs returns, and tools/bench.mjs writes to bench/report.json): its shape, a check
// for it, and loading the one a workflow run saved. Pure apart from the fetch it is given.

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

/** A run id as the pipeline server makes them. */
export const isRunId = (id: string): boolean => /^[0-9a-f]{8}$/.test(id)

/**
 * The report a benchmark run saved with itself. It needs an admin session (the run routes are admin only), so the message
 * for a refusal says so; anything that is not a report is refused with what was expected.
 */
export async function loadRunReport(runId: string, fetchFn: typeof fetch = fetch): Promise<BenchReport> {
  if (!isRunId(runId)) throw new Error('not a run id')
  let res: Response
  try {
    res = await fetchFn(`/api/pipeline/runs/${runId}/files/report.json`, { cache: 'no-store' })
  } catch {
    throw new Error('could not reach the pipeline server')
  }
  if (res.status === 401 || res.status === 403) throw new Error('sign in as an admin to open a run\'s report')
  if (res.status === 404) throw new Error(`run ${runId} has no report`)
  if (!res.ok) throw new Error(`could not load the report (HTTP ${res.status})`)
  const json: unknown = await res.json().catch(() => null)
  if (!isReport(json)) throw new Error('not a bench report (expected results, config and cost)')
  return json
}
