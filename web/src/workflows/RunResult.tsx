import type { ReactNode } from 'react'
import { Rows, Verify } from '../upload/StageDetails'
import type { Stage } from '../upload/types'
import { classify, runFileUrl } from './result-shape'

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
