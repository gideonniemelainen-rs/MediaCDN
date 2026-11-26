import type { UploadOptions } from '@shared/upload-options.ts'
import { formatBytes } from './format'
import { describePlan, packagerChoices, s3Choice, startProblems, type Capabilities } from './options'

interface Props {
  file: { name: string; size: number }
  options: UploadOptions
  onChange: (options: UploadOptions) => void
  /** What the server said this machine can do; null when it could not say. */
  caps: Capabilities | null
  onStart: () => void
  onCancel: () => void
}

/** What to do with the video, shown before anything is uploaded: how to package it, and whether to publish it to S3. */
export function OptionsPanel({ file, options, onChange, caps, onStart, onCancel }: Props) {
  const packagers = packagerChoices(caps)
  const s3 = s3Choice(caps)
  const problems = startProblems(options, caps)
  return (
    <section className="detail options" aria-label="Upload options">
      <header className="detail-head">
        <h2>{file.name}</h2>
        <span className="muted">{formatBytes(file.size)}</span>
      </header>

      <fieldset className="opt-group">
        <legend>Packaging</legend>
        {packagers.map((p) => (
          <label key={p.value} className={`opt${p.disabled ? ' off' : ''}`}>
            <input
              type="radio"
              name="packager"
              value={p.value}
              checked={options.packager === p.value}
              disabled={p.disabled}
              onChange={() => onChange({ ...options, packager: p.value })}
            />
            <span>
              <strong>{p.label}</strong>
              <small className="muted"> {p.disabled ? p.reason : p.hint}</small>
            </span>
          </label>
        ))}
      </fieldset>

      {s3.shown && (
        <fieldset className="opt-group">
          <legend>After publishing</legend>
          <label className={`opt${s3.disabled ? ' off' : ''}`}>
            <input type="checkbox" checked={options.publishToS3} disabled={s3.disabled} onChange={(e) => onChange({ ...options, publishToS3: e.target.checked })} />
            <span>
              <strong>Upload to S3</strong>
              <small className="muted">
                {' '}
                {s3.disabled ? s3.reason : `${s3.bucket ? `Bucket ${s3.bucket}. ` : ''}You will be asked to confirm what is uploaded before anything is written.`}
              </small>
            </span>
          </label>
        </fieldset>
      )}

      <p className="summary">{describePlan(options, caps)}</p>
      {problems.map((p) => <p key={p} className="note bad" role="alert">{p}</p>)}

      <div className="opt-actions">
        <button type="button" onClick={onStart} disabled={problems.length > 0}>Start</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </section>
  )
}
