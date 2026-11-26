// What the analysis tabs draw, worked out from GET /titles/:id/analysis. Pure.
import { RUNGS } from '@shared/ladder.ts'
import { isReport, type BenchReport } from '../benchReport'
import type { ChartSeries } from '../history/LineChart'
import type { BenchmarkAnalysis, StageTiming, UploadAnalysis } from './types'

export interface StageShare {
  id: string
  label: string
  ms: number
  /** Of the time the stages took together, 0..1. */
  share: number
}

/** The stages that took time, in pipeline order, each with its share of the total. A stage that never ran has none. */
export function stageShares(stages: readonly StageTiming[]): { shares: StageShare[]; totalMs: number; slowest: StageShare | null } {
  const timed = stages.filter((s): s is StageTiming & { durationMs: number } => s.durationMs !== null && s.durationMs > 0)
  const totalMs = timed.reduce((sum, s) => sum + s.durationMs, 0)
  const shares = timed.map((s) => ({ id: s.id, label: s.label, ms: s.durationMs, share: s.durationMs / totalMs }))
  const slowest = shares.reduce<StageShare | null>((best, s) => (!best || s.ms > best.ms ? s : best), null)
  return { shares, totalMs, slowest }
}

const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** How an upload's total time compares with this Title's other finished uploads: their median, and this one as a ratio of it. */
export function againstOthers(upload: Pick<UploadAnalysis, 'id' | 'durationMs'>, all: readonly Pick<UploadAnalysis, 'id' | 'durationMs' | 'status'>[]): { medianMs: number; ratio: number } | null {
  if (upload.durationMs === null) return null
  const others = all.filter((u) => u.id !== upload.id && u.status === 'success' && u.durationMs !== null).map((u) => u.durationMs as number)
  if (others.length === 0) return null
  const medianMs = median(others)
  return medianMs > 0 ? { medianMs, ratio: upload.durationMs / medianMs } : null
}

export interface LadderRow {
  height: number
  kbps: number
  /** The fixed table's rate for this height, when it has the rung. */
  fixedKbps: number | null
  /** Percent above (+) or below (-) the fixed table. */
  deltaPct: number | null
}

/** The ladder an upload used against the fixed table, rung by rung. */
export function ladderRows(rungs: readonly { height: number; kbps: number }[]): LadderRow[] {
  return rungs.map((r) => {
    const fixed = RUNGS.find((f) => f.height === r.height)?.kbps ?? null
    return { height: r.height, kbps: r.kbps, fixedKbps: fixed, deltaPct: fixed === null ? null : Math.round(((r.kbps - fixed) / fixed) * 100) }
  })
}

/** A report as a typed one, or null when it is not of a shape this page knows (a newer or older version, or damaged). */
export const readReport = (b: Pick<BenchmarkAnalysis, 'schemaVersion' | 'report'>): BenchReport | null => (b.schemaVersion === 1 && isReport(b.report) ? b.report : null)

interface PerRound { round: number; firstSegmentMs: number | null; ttfbMs: number | null }
const perRoundOf = (report: BenchReport): Record<string, PerRound[]> => ((report as unknown as { perRound?: Record<string, PerRound[]> }).perRound ?? {})

/** One line per target, by round, for a measure of one run's report: x is the round number. */
export function roundSeries(report: BenchReport, measure: 'firstSegmentMs' | 'ttfbMs'): ChartSeries[] {
  return Object.entries(perRoundOf(report)).map(([name, rounds], slot) => ({
    slot,
    label: name,
    mode: 'nearest' as const,
    points: rounds.filter((r) => typeof r[measure] === 'number').map((r) => ({ t: r.round, v: r[measure] as number })),
  }))
}

/**
 * The same Title's benchmark runs over time: one line per target, the median segment time of each run, oldest run first, x being
 * the run's position. `runs` names each position for the axis. Runs that did not measure a target leave a gap there.
 */
export function trendSeries(benchmarks: readonly BenchmarkAnalysis[]): { series: ChartSeries[]; runs: { runId: string; at: number }[] } {
  const reports = benchmarks
    .map((b) => ({ b, report: readReport(b) }))
    .filter((x): x is { b: BenchmarkAnalysis; report: BenchReport } => x.report !== null)
    .sort((a, c) => a.b.at - c.b.at)
  const names = [...new Set(reports.flatMap((x) => Object.keys(x.report.results)))]
  const series = names.map((name, slot) => ({
    slot,
    label: name,
    mode: 'nearest' as const,
    points: reports.flatMap((x, i) => {
      const v = x.report.results[name]?.segmentMs.p50
      return typeof v === 'number' && Number.isFinite(v) ? [{ t: i, v }] : []
    }),
  }))
  return { series, runs: reports.map((x) => ({ runId: x.b.runId, at: x.b.at })) }
}
