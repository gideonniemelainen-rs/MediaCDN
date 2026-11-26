import { useState } from 'react'
import { formatBytes } from '../upload/format'
import { removeKept, removeLocal, TitleError } from './api'
import { removalWarning } from './format'
import type { TitleDetail } from './types'

type Kind = 'kept' | 'local'
type Message = { tone: 'ok' | 'bad'; text: string } | null

/** What the Title keeps on disk, and the two ways to let go of it, each behind a confirm that says what it costs. */
export function RetentionCard({ retention, confirming, busy, message, onAsk, onConfirm, onCancel }: {
  retention: TitleDetail['retention']
  confirming: Kind | null
  busy: boolean
  message: Message
  onAsk: (kind: Kind) => void
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <section className="card action" aria-label="What this Title keeps">
      <h3>Kept on disk</h3>
      <table className="history">
        <tbody>
          <tr>
            <td>Packaged files</td>
            <td className="num">{formatBytes(retention.local)}</td>
            <td className="muted">what plays from the local origin</td>
          </tr>
          <tr>
            <td>Uploaded file</td>
            <td className="num">{formatBytes(retention.source)}</td>
            <td className="muted">what packaging again starts from</td>
          </tr>
          <tr>
            <td>Normalised intermediate</td>
            <td className="num">{formatBytes(retention.mezzanine)}</td>
            <td className="muted">saves doing that work again</td>
          </tr>
        </tbody>
      </table>
      {confirming ? (
        <div role="alertdialog" aria-label="Confirm removal">
          <p className="notice">{removalWarning(confirming, retention)}</p>
          <div className="form-actions">
            <button type="button" className="danger" disabled={busy} onClick={onConfirm}>{confirming === 'kept' ? 'Free the space' : 'Remove the local files'}</button>
            <button type="button" disabled={busy} onClick={onCancel}>Keep them</button>
          </div>
        </div>
      ) : (
        <div className="form-actions">
          <button type="button" disabled={busy || retention.total === 0} onClick={() => onAsk('kept')}>Let go of the uploaded file…</button>
          <button type="button" disabled={busy || retention.local === 0} onClick={() => onAsk('local')}>Remove the local Title…</button>
        </div>
      )}
      {message && <p className={message.tone === 'bad' ? 'error' : 'muted'} role="status">{message.text}</p>}
    </section>
  )
}

/** The stateful card: asks, confirms, removes, and tells the page to reload what it shows. */
export function TitleRetention({ title, onChanged }: { title: TitleDetail; onChanged: () => void }) {
  const [confirming, setConfirming] = useState<Kind | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<Message>(null)

  async function confirm() {
    if (!confirming) return
    setBusy(true)
    setMessage(null)
    try {
      const { freed } = await (confirming === 'kept' ? removeKept(title.id) : removeLocal(title.id))
      setConfirming(null)
      setMessage({ tone: 'ok', text: `Freed ${formatBytes(freed)}.` })
      onChanged()
    } catch (e) {
      setMessage({ tone: 'bad', text: e instanceof TitleError || e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }

  return <RetentionCard retention={title.retention} confirming={confirming} busy={busy} message={message} onAsk={setConfirming} onConfirm={() => void confirm()} onCancel={() => setConfirming(null)} />
}
