// Display helpers for the Titles pages. Pure.
import { isSafeId } from '@shared/title-layout.ts'
import { isWorkflowId, WORKFLOWS } from '@shared/workflows.ts'
import { DELIVERY_LABEL, type Delivery } from '../deliveries'
import { formatAge } from '../history/format'
import { formatBytes, formatDuration } from '../upload/format'
import type { TitleEvent, TitleSummary } from './types'

/** The page of one Title. No router: the id is in the query. */
export const titleHref = (id: string): string => `/titles/?id=${encodeURIComponent(id)}`

/** The Title a page URL asks for (`?id=`), or null for the list; an id that cannot be one is the list too. */
export function titleIdFrom(search: string): string | null {
  const id = new URLSearchParams(search).get('id')
  return id && isSafeId(id) ? id : null
}

/** Where to watch a Title that has local files: the Player, on the local origin. */
export const playerHref = (t: Pick<TitleSummary, 'id' | 'local'>): string | null =>
  t.local.present ? `/?delivery=local&stream=${encodeURIComponent(`${t.id}-hls`)}` : null

export const localLabel = (t: Pick<TitleSummary, 'local'>): string =>
  t.local.present ? `${formatBytes(t.local.bytes)} · ${t.local.files} files` : 'not on the local origin'

/** S3 is only what an upload to it recorded, so absence says "not recorded", not "not there". */
export const s3Label = (t: Pick<TitleSummary, 's3'>, now: number): string =>
  t.s3.present ? `published ${formatAge(t.s3.at, now)}` : 'not recorded'

const deliveryName = (d: string): string => DELIVERY_LABEL[d as Delivery] ?? d
const PACKAGER: Record<string, string> = { ffmpeg: 'ffmpeg', shaka: 'Shaka Packager' }

/** What an upload chose, in a few words; null when it chose nothing (the Settings default, no S3). */
export function optionsLabel(o: { packager?: string; publishToS3?: boolean } | null): string | null {
  if (!o) return null
  const parts = [o.packager && PACKAGER[o.packager] ? PACKAGER[o.packager] : null, o.publishToS3 ? 'to S3' : null].filter((p): p is string => p !== null)
  return parts.length ? parts.join(', ') : null
}

/** One line for an event of a Title. */
export function describeEvent(e: TitleEvent): string {
  if (e.type === 'upload') {
    const options = optionsLabel(e.options)
    const took = e.durationMs === null ? '' : ` in ${formatDuration(e.durationMs)}`
    return `Upload of ${e.name}${options ? ` (${options})` : ''}: ${e.status}${took}`
  }
  if (e.type === 'run') {
    const label = isWorkflowId(e.workflow) ? WORKFLOWS[e.workflow].label : e.workflow
    return `${label}${e.dryRun ? ' (dry run)' : ''}: ${e.status}`
  }
  return `Browser benchmark across ${e.deliveries.map(deliveryName).join(', ')}`
}

/** "mine 4.2 MB, in S3": the list's one-line summary of where a Title lives. */
export const livesLabel = (t: TitleSummary, now: number): string =>
  [t.local.present ? 'local' : null, t.s3.present ? `S3 ${formatAge(t.s3.at, now)}` : null].filter(Boolean).join(' · ') || 'nowhere recorded'

/** What removing the kept files or the local files would do, said before it is done. */
export const removalWarning = (kind: 'kept' | 'local', retention: { local: number; total: number }): string =>
  kind === 'kept'
    ? `This frees ${formatBytes(retention.total)}: the uploaded file and its normalised intermediate. The Title keeps playing, but it cannot be packaged again without uploading the file again.`
    : `This removes the Title's ${formatBytes(retention.local)} of packaged files from the local origin, so it stops playing there. Nothing in S3 changes: if it was published there it stays. Its history here remains.`
