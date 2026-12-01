import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchPreflight, withTitles, type PreflightState, type Readiness, type Titles } from './readiness'
import './preflight.css'

const MARK = { ok: '✓', warn: '!', fail: '✗' } as const
const POLL_MS = 5000

/** What the card draws. */
export function PreflightView({ readiness, message, onRecheck }: { readiness: Readiness | null; message: string | null; onRecheck: () => void }) {
  return (
    <div className="panel preflight">
      <div className="preflight-head">
        <strong>Ready?</strong>
        {readiness && <span className={readiness.ready ? 'preflight-badge ready' : 'preflight-badge not-ready'}>{readiness.ready ? 'Ready' : 'Not ready'}</span>}
        <button type="button" onClick={onRecheck}>
          Check again
        </button>
      </div>
      {message && <p className="muted">{message}</p>}
      {readiness && (
        <ul className="preflight-list">
          {readiness.checks.map((c) => (
            <li key={c.id} className={`check ${c.state}`}>
              <span className="mark" aria-label={c.state}>
                {MARK[c.state]}
              </span>
              <span className="what">
                <strong>{c.label}</strong>: {c.detail}
                {c.state === 'fail' && c.fix && (
                  <>
                    {' '}
                    <code>{c.fix}</code>
                  </>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="muted">HTTP/3 also needs this browser started with the lab flags (tools/chrome-lab.sh); that cannot be checked from here.</p>
    </div>
  )
}

/** Checks the lab now and every few seconds while it is not ready, so starting Caddy turns the card green by itself. */
export function Preflight({ titles }: { titles: Titles }) {
  const [state, setState] = useState<PreflightState | null>(null)
  const mounted = useRef(true)
  const check = useCallback(() => {
    void fetchPreflight().then((s) => mounted.current && setState(s))
  }, [])
  useEffect(() => {
    mounted.current = true
    check()
    return () => {
      mounted.current = false
    }
  }, [check])
  const ready = state?.kind === 'ready' ? withTitles(state.readiness, titles) : null
  useEffect(() => {
    if (ready?.ready === true) return
    const id = setInterval(check, POLL_MS)
    return () => clearInterval(id)
  }, [ready?.ready, check])
  const message = state === null ? 'Checking…' : state.kind === 'unreachable' ? 'Could not reach the pipeline server.' : state.kind === 'forbidden' ? 'Only an admin can run the checks.' : null
  return <PreflightView readiness={ready} message={message} onRecheck={check} />
}
