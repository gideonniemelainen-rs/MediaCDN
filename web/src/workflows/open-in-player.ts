// Where a finished benchmark run's report can be looked at: the Player's benchmark panel, which loads it from the run.
import type { Run } from '../upload/types'

/** The Player URL that shows this run's report, or null when the run has none to show (another workflow, or not finished OK). */
export function playerUrlForRun(run: Pick<Run, 'id' | 'status' | 'meta'>): string | null {
  if (run.meta.workflow !== 'bench' || run.status !== 'success' || !/^[0-9a-f]{8}$/.test(run.id)) return null
  return `/?bench=${run.id}`
}
