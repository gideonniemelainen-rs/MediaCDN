// Where a finished benchmark run's report can be looked at: the Delivery analysis on its Title's page.
import { isSafeId } from '@shared/title-layout.ts'
import { titleHref } from '../titles/format'
import type { Run } from '../upload/types'

/** The Title page that shows this run's report, or null when there is none (another workflow, a dry or unfinished run, no Title named). */
export function titleUrlForRun(run: Pick<Run, 'status' | 'meta'>): string | null {
  if (run.meta.workflow !== 'bench' || run.meta.dryRun || run.status !== 'success') return null
  const slug = run.meta.params.slug
  return typeof slug === 'string' && isSafeId(slug) ? titleHref(slug) : null
}
