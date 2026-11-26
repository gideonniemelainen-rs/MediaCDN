import type { ReactNode } from 'react'
import { Rows, Verify } from '../upload/StageDetails'
import type { Stage } from '../upload/types'

/** What kind of thing a workflow stage's `result` is, read from its shape (stage ids mean different things in different workflows). */
export type RunResultView =
  | { kind: 'lines'; lines: string[] }
  | { kind: 'checks'; checks: { name: string; ok: boolean; detail?: string }[] }
  | { kind: 'probe'; height: number; rungs: { height: number; kbps: number }[] }
  | { kind: 'dry-run'; files: number; size: string | null }
  | { kind: 'titles'; titles: number }
  | { kind: 'file'; file: string; bytes: number }
  | { kind: 'json'; value: Record<string, unknown> }

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Null when there is nothing worth showing: no result, or only a failure code (the summary above already says it). */
export function classify(result: Record<string, unknown> | null): RunResultView | null {
  if (!result) return null
  const keys = Object.keys(result).filter((k) => k !== 'code')
  if (!keys.length) return null
  const r = result
  if (Array.isArray(r.lines) && r.lines.every((l) => typeof l === 'string')) return { kind: 'lines', lines: r.lines as string[] }
  if (Array.isArray(r.checks)) return { kind: 'checks', checks: r.checks as { name: string; ok: boolean; detail?: string }[] }
  if (isNum(r.height) && Array.isArray(r.rungs)) return { kind: 'probe', height: r.height, rungs: r.rungs as { height: number; kbps: number }[] }
  if (isNum(r.files)) return { kind: 'dry-run', files: r.files, size: typeof r.size === 'string' ? r.size : null }
  if (isNum(r.titles)) return { kind: 'titles', titles: r.titles }
  if (typeof r.file === 'string' && isNum(r.bytes)) return { kind: 'file', file: r.file, bytes: r.bytes }
  return { kind: 'json', value: Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'code')) }
}

/** A file a run wrote, served by the pipeline server; only plain `name.json` names are ever linked. */
export const runFileUrl = (runId: string, file: string): string | null =>
  /^[a-z0-9-]{1,40}\.json$/.test(file) && /^[0-9a-f]{8}$/.test(runId) ? `/api/pipeline/runs/${runId}/files/${file}` : null

/** The result panel of a workflow run's stage. */
export function RunResult({ stage, runId }: { stage: Stage; runId: string }): ReactNode {
  const view = classify(stage.result)
  if (!view) return null
  switch (view.kind) {
    case 'lines':
      return <pre className="log" aria-label="Comparison">{view.lines.join('\n')}</pre>
    case 'checks':
      return <Verify r={{ ok: view.checks.every((c) => c.ok), checks: view.checks, renditions: [] }} />
    case 'probe':
      return (
        <>
          <Rows rows={[['Source height', `${view.height}p`]]} />
          <table className="rungs">
            <thead>
              <tr><th>Rung</th><th>Video bitrate</th></tr>
            </thead>
            <tbody>
              {view.rungs.map((g) => (
                <tr key={g.height}><td>{g.height}p</td><td>{g.kbps} kbps</td></tr>
              ))}
            </tbody>
          </table>
        </>
      )
    case 'dry-run':
      return <Rows rows={[['Files', String(view.files)], ...(view.size ? ([['Size', view.size]] as [string, ReactNode][]) : [])]} />
    case 'titles':
      return <Rows rows={[['Titles', String(view.titles)]]} />
    case 'file': {
      const url = runFileUrl(runId, view.file)
      return <Rows rows={[['File', url ? <a key="f" href={url} download>{view.file}</a> : view.file], ['Size', `${view.bytes} bytes`]]} />
    }
    case 'json':
      return <pre className="log">{JSON.stringify(view.value, null, 2)}</pre>
  }
}
