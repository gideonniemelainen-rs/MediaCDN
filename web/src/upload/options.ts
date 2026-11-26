// The choices offered before an upload starts, and what is true about each on this machine. Pure: the page asks the server
// what it can do (GET /capabilities) and draws these.
import { DEFAULT_UPLOAD_OPTIONS, uploadStages, type PackagerChoice, type StageDef, type UploadOptions } from '@shared/upload-options.ts'

type Availability = { available: boolean; reason?: string }

/** The server's answer to GET /capabilities. */
export interface Capabilities {
  packagers: { ffmpeg: Availability; shaka: Availability }
  /** Whether this person may publish to S3 at all (admins). */
  canPublishToS3: boolean
  s3: Availability & { bucket?: string | null; profile?: string }
}

export interface PackagerChoiceView {
  value: PackagerChoice
  label: string
  hint: string
  disabled: boolean
  reason?: string
}

/**
 * The packager choices. `caps` is null when the server could not say (an older server): everything is then offered and the
 * server has the last word. The default is always offered: what it means is the Packaging setting's.
 */
export function packagerChoices(caps: Capabilities | null): PackagerChoiceView[] {
  const state = (p: 'ffmpeg' | 'shaka'): Pick<PackagerChoiceView, 'disabled' | 'reason'> => {
    const a = caps?.packagers[p]
    return a && !a.available ? { disabled: true, reason: a.reason ?? 'not available on this machine' } : { disabled: false }
  }
  return [
    { value: 'default', label: 'Use the Packaging setting', hint: 'Whatever Settings → Packaging says.', disabled: false },
    { value: 'ffmpeg', label: 'ffmpeg, fixed ladder', hint: 'Runs on this machine. The same bitrates for every title.', ...state('ffmpeg') },
    { value: 'shaka', label: 'Shaka Packager, content-aware encoding', hint: 'Measures the content and picks bitrates per title, so screen recordings cost a fraction of film. Runs in the worker image (needs Docker).', ...state('shaka') },
  ]
}

export interface S3ChoiceView {
  /** Not shown at all: this person may not publish, or the server did not say it could. */
  shown: boolean
  disabled: boolean
  reason?: string
  bucket?: string
}

export function s3Choice(caps: Capabilities | null): S3ChoiceView {
  if (!caps || !caps.canPublishToS3) return { shown: false, disabled: true }
  if (!caps.s3.available) return { shown: true, disabled: true, reason: caps.s3.reason ?? 'not set up on this server', ...(caps.s3.bucket && { bucket: caps.s3.bucket }) }
  return { shown: true, disabled: false, ...(caps.s3.bucket && { bucket: caps.s3.bucket }) }
}

/** What stops this choice from starting, in words; empty when nothing does. */
export function startProblems(options: UploadOptions, caps: Capabilities | null): string[] {
  const problems: string[] = []
  const view = packagerChoices(caps).find((c) => c.value === options.packager)
  if (view?.disabled) problems.push(`${view.label} is not available: ${view.reason}`)
  if (options.publishToS3) {
    const s3 = s3Choice(caps)
    if (!s3.shown) problems.push('Publishing to S3 is not available to you')
    else if (s3.disabled) problems.push(`Publishing to S3 is not available: ${s3.reason}`)
  }
  return problems
}

/** Options that cannot be started are put back to something that can: an unavailable choice is dropped to the default, S3 is switched off. */
export function repair(options: UploadOptions, caps: Capabilities | null): UploadOptions {
  const packager = packagerChoices(caps).find((c) => c.value === options.packager)?.disabled ? DEFAULT_UPLOAD_OPTIONS.packager : options.packager
  return { packager, publishToS3: options.publishToS3 && !s3Choice(caps).disabled }
}

/** One sentence of what will happen with these options, for the person to read before they start. */
export function describePlan(options: UploadOptions, caps: Capabilities | null): string {
  const how =
    options.packager === 'shaka' ? 'Packaged with Shaka Packager (content-aware ladder)'
      : options.packager === 'ffmpeg' ? 'Packaged with ffmpeg (fixed ladder)'
        : 'Packaged as the Packaging setting says'
  const s3 = s3Choice(caps)
  const where = options.publishToS3
    ? `, published to the local origin, then paused for your Confirm before it is uploaded to S3${s3.bucket ? ` (${s3.bucket})` : ''}`
    : ' and published to the local origin'
  return `${how}${where}.`
}

/** The graph the page draws for these options before the job exists: the same function the server builds the job's from. */
export const draftGraph = (options: UploadOptions): StageDef[] => uploadStages(options)
