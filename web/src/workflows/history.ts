// What a row of the run history says, and how pages of it are joined. Pure, with the clock passed in.
import { WORKFLOWS, isWorkflowId, type WorkflowId } from '@shared/workflows.ts'
import { formatDuration } from '../upload/format'
import type { RunPage, RunRow } from './api'

export const workflowLabel = (id: string): string => (isWorkflowId(id) ? WORKFLOWS[id].label : id)

/** The workflow of a row if this page can open it (it is still in the registry and is a run, not a guide). */
export const openableWorkflow = (id: string): WorkflowId | null => (isWorkflowId(id) && WORKFLOWS[id].kind === 'run' ? id : null)

/** The few parameters worth a glance, in the registry's order: `slug=bbb bucket=my-bucket`. Long values are cut. */
export function paramsSummary(row: Pick<RunRow, 'workflow' | 'params'>, max = 48): string {
  const keys = isWorkflowId(row.workflow) ? WORKFLOWS[row.workflow].params.map((p) => p.key) : Object.keys(row.params)
  const parts: string[] = []
  for (const k of keys) {
    if (k === 'confirm') continue
    const v = row.params[k]
    if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) continue
    const text = Array.isArray(v) ? v.join(', ') : String(v)
    parts.push(`${k}=${text}`)
  }
  const line = parts.join(' ')
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

/** "just now", "5 min ago", "3 h ago", "2 d ago", then the date. */
export function formatWhen(at: number, now: number): string {
  const s = Math.max(0, Math.round((now - at) / 1000))
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`
  if (s < 86_400) return `${Math.round(s / 3600)} h ago`
  if (s < 7 * 86_400) return `${Math.round(s / 86_400)} d ago`
  return new Date(at).toISOString().slice(0, 10)
}

export const durationLabel = (row: Pick<RunRow, 'durationMs'>): string => (row.durationMs === null ? '–' : formatDuration(row.durationMs))

/** Adds a page of older rows after the ones already shown, without repeating a row that is in both (a refresh can overlap). */
export function appendPage(shown: readonly RunRow[], page: readonly RunRow[]): RunRow[] {
  const have = new Set(shown.map((r) => r.id))
  return [...shown, ...page.filter((r) => !have.has(r.id))]
}

/** The newest page replaces what is shown, but keeps older rows that were already loaded below it. */
export function refreshPage(shown: readonly RunRow[], newest: readonly RunRow[]): RunRow[] {
  const fresh = new Set(newest.map((r) => r.id))
  const oldest = newest.length ? newest[newest.length - 1].createdAt : Infinity
  return [...newest, ...shown.filter((r) => !fresh.has(r.id) && r.createdAt <= oldest)]
}

export interface HistoryState {
  /** The workflow the rows are filtered to ('' for all). */
  filter: string
  rows: RunRow[]
  /** The cursor for the rows older than the last one loaded. */
  next: string | null
}

/** Takes a fresh newest page: a different filter starts over, the same filter refreshes the top and keeps the older rows loaded. */
export function applyNewest(prev: HistoryState, page: RunPage, filter: string): HistoryState {
  if (prev.filter !== filter) return { filter, rows: page.runs, next: page.next }
  return { filter, rows: refreshPage(prev.rows, page.runs), next: prev.rows.length > page.runs.length ? prev.next : page.next }
}
