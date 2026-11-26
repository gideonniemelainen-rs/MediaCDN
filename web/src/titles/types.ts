// What GET /titles and /titles/:id answer. See pipeline/src/titles.mjs.
export interface TitleSummary {
  id: string
  /** 'upload' when someone uploaded it, 'sample' when it came with the repo's sources. */
  source: 'upload' | 'sample'
  local: { present: false } | { present: true; files: number; bytes: number }
  /** Only what a successful upload to S3 recorded; `known: false` means nothing says either way. */
  s3: { known: false; present: false } | { known: true; present: true; at: number }
  createdAt: number | null
  uploads: number
  runs: number
  benchmarks: number
  lastBenchmark: number | null
  /** Bytes the caller could free by letting go of the uploaded files and intermediates kept for this Title (list only). */
  keptBytes?: number
  activeAt?: number | null
}

export interface UploadEvent {
  type: 'upload'
  id: string
  at: number
  status: string
  owner: string
  name: string
  durationMs: number | null
  options: { packager?: string; publishToS3?: boolean } | null
  s3: boolean
}
export interface RunEvent {
  type: 'run'
  id: string
  at: number
  status: string
  owner: string
  workflow: string
  dryRun: boolean
  durationMs: number | null
}
export interface BenchmarkEvent {
  type: 'benchmark'
  id: string
  at: number
  owner: string
  deliveries: string[]
}
export type TitleEvent = UploadEvent | RunEvent | BenchmarkEvent

export interface TitleDetail extends TitleSummary {
  events: TitleEvent[]
  /** The uploaded file this Title can be packaged again from, when one is kept. */
  kept: { present: false } | { present: true; name: string; bytes: number | null }
  /** What the Title keeps on disk, in bytes: the packaged files, the uploaded files, the normalised intermediates. */
  retention: { local: number; source: number; mezzanine: number; total: number }
}

// GET /titles/:id/analysis
export interface StageTiming {
  id: string
  label: string
  status: string
  summary: string | null
  durationMs: number | null
}
export interface UploadAnalysis {
  id: string
  at: number
  status: string
  durationMs: number | null
  owner: string
  name: string
  options: { packager?: string; publishToS3?: boolean } | null
  bytes: number | null
  stages: StageTiming[]
  ladder: { fixed: boolean | null; reason: string | null; class: string | null; rungs: { height: number; kbps: number }[] } | null
  warnings: string[]
  packager: string | null
  packagedBytes: number | null
}
export interface BenchmarkAnalysis {
  runId: string
  at: number
  owner: string
  schemaVersion: number
  /** Checked with `isReport` before use: a stored report may be from a shape this page does not know. */
  report: unknown
}
export interface SessionFigures {
  runId: string
  at: number
  owner: string
  slot: number
  streamId: string
  delivery: string
  startupMs: number | null
  rebufferCount: number | null
  rebufferRatio: number | null
  avgBitrateKbps: number | null
  meanSegmentLatencyMs: number | null
  throughputKbps: number | null
  errors: number | null
}
export interface TitleAnalysis {
  id: string
  uploads: UploadAnalysis[]
  benchmarks: BenchmarkAnalysis[]
  sessions: SessionFigures[]
}
