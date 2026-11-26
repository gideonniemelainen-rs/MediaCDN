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
}
