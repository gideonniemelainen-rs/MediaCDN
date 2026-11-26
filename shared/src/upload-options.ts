// What a person chooses when they upload a video, before the pipeline runs: how it is packaged and whether the result goes to
// S3. The options are validated here, by the server before it accepts the file and by the page for inline messages, and they
// decide the job's stage graph, which the page draws from the same function before a job exists. Pure. The packager default
// comes from the `packaging` setting; an option overrides it for this upload only, and the job records what it used.
import { PACKAGERS } from './settings.ts'

/** `default` means "whatever the Packaging setting says". */
export type PackagerChoice = 'default' | (typeof PACKAGERS)[number]

export interface UploadOptions {
  packager: PackagerChoice
  /** Publish the packaged Title to S3 once it has been published locally, after a Confirm. The bucket is the server's. */
  publishToS3: boolean
}

export const DEFAULT_UPLOAD_OPTIONS: Readonly<UploadOptions> = { packager: 'default', publishToS3: false }

export interface StageDef {
  id: string
  label: string
  needs: string[]
  /** A stage that stops the job until a person decides (see the job manager's confirm and decline). */
  gate?: boolean
}

/** The stages every upload goes through. */
export const BASE_UPLOAD_STAGES: readonly StageDef[] = [
  { id: 'upload', label: 'Upload', needs: [] },
  { id: 'probe', label: 'Probe', needs: ['upload'] },
  { id: 'validate', label: 'Validate', needs: ['probe'] },
  { id: 'normalise', label: 'Normalise', needs: ['validate'] },
  { id: 'ladder', label: 'Ladder', needs: ['normalise'] },
  { id: 'package', label: 'Package', needs: ['ladder'] },
  { id: 'verify', label: 'Verify', needs: ['package'] },
  { id: 'publish', label: 'Publish', needs: ['verify'] },
]

/** Added after `publish` when the upload is to go to S3: look, wait for a Confirm, upload, update the index. */
export const S3_UPLOAD_STAGES: readonly StageDef[] = [
  { id: 's3-review', label: 'Review S3 upload', needs: ['publish'], gate: true },
  { id: 's3-upload', label: 'Upload to S3', needs: ['s3-review'] },
  { id: 's3-index', label: 'Update S3 index', needs: ['s3-upload'] },
]

/** The stage graph of an upload with these options. */
export function uploadStages(options: Pick<UploadOptions, 'publishToS3'> = DEFAULT_UPLOAD_OPTIONS): StageDef[] {
  return [...BASE_UPLOAD_STAGES, ...(options.publishToS3 ? S3_UPLOAD_STAGES : [])].map((s) => ({ ...s, needs: [...s.needs] }))
}

/** The packager an upload will use: its own choice, else the Packaging setting's. */
export const effectivePackager = (options: Pick<UploadOptions, 'packager'>, settingsPackager: (typeof PACKAGERS)[number]): (typeof PACKAGERS)[number] =>
  options.packager === 'default' ? settingsPackager : options.packager

export type OptionsResult = { ok: true; options: UploadOptions } | { ok: false; errors: Record<string, string> }

const KEYS = ['packager', 'publishToS3'] as const

/**
 * Checks options as sent: absent is the defaults; each given key must be valid; unknown keys are errors. `canPublishToS3` is
 * whether the person asking may publish to S3 (admins), so asking for it without that is refused, not ignored.
 */
export function validateUploadOptions(input: unknown, { canPublishToS3 }: { canPublishToS3: boolean }): OptionsResult {
  if (input === undefined || input === null) return { ok: true, options: { ...DEFAULT_UPLOAD_OPTIONS } }
  if (typeof input !== 'object' || Array.isArray(input)) return { ok: false, errors: { '': 'must be an object of options' } }
  const given = new Map(Object.entries(input))
  // Entries, not assignment into an object: a key of `__proto__` would hit the prototype setter and vanish.
  const errors: [string, string][] = []
  for (const key of given.keys()) if (!(KEYS as readonly string[]).includes(key)) errors.push([key, 'unknown option'])
  const options: UploadOptions = { ...DEFAULT_UPLOAD_OPTIONS }
  if (given.has('packager')) {
    const v = given.get('packager')
    if (v === 'default' || (typeof v === 'string' && (PACKAGERS as readonly string[]).includes(v))) options.packager = v as PackagerChoice
    else errors.push(['packager', `must be one of default, ${PACKAGERS.join(', ')}`])
  }
  if (given.has('publishToS3')) {
    const v = given.get('publishToS3')
    if (typeof v !== 'boolean') errors.push(['publishToS3', 'must be true or false'])
    else if (v && !canPublishToS3) errors.push(['publishToS3', 'only an admin can publish to S3'])
    else options.publishToS3 = v
  }
  return errors.length ? { ok: false, errors: Object.fromEntries(errors) } : { ok: true, options }
}

/** The header the page sends the options in (the body is the raw file): compact JSON, plain ASCII. */
export const encodeUploadOptions = (options: UploadOptions): string => JSON.stringify({ packager: options.packager, publishToS3: options.publishToS3 })

const HEADER_MAX = 256

/** The options in a request header: no header is the defaults; one that is not JSON, or is too long, is refused. */
export function parseUploadOptions(header: string | undefined, access: { canPublishToS3: boolean }): OptionsResult {
  if (header === undefined || header === '') return validateUploadOptions(undefined, access)
  if (header.length > HEADER_MAX) return { ok: false, errors: { '': 'options header is too long' } }
  let parsed: unknown
  try {
    parsed = JSON.parse(header)
  } catch {
    return { ok: false, errors: { '': 'options header is not JSON' } }
  }
  return validateUploadOptions(parsed, access)
}
