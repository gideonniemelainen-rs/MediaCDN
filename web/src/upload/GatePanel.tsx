import type { Stage } from './types'

/** A job waiting for a person: what it found, and the two ways to answer. Nothing has been written until Confirm. */
export function GatePanel({ stage, busy, error, onConfirm, onDecline }: { stage: Stage; busy: boolean; error: string | null; onConfirm: () => void; onDecline: () => void }) {
  return (
    <section className="gate" aria-label="Waiting for your confirmation">
      <h2>{stage.label}: waiting for you</h2>
      {stage.summary && <p>{stage.summary}</p>}
      <p className="muted">The Title is already published locally. Nothing has been written to the bucket yet.</p>
      {error && <p className="note bad" role="alert">{error}</p>}
      <div className="gate-actions">
        <button type="button" onClick={onConfirm} disabled={busy}>Confirm and upload to S3</button>
        <button type="button" onClick={onDecline} disabled={busy}>Don&rsquo;t upload (keep it local)</button>
      </div>
    </section>
  )
}
