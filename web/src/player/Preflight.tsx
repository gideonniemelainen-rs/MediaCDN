import { useCallback, useEffect, useRef, useState } from 'react'
import { TRANSPORTS, transportBase } from '../deliveries'
import { fetchPreflight, probeBrowser, withBrowser, withTitles, type PreflightState, type Readiness, type Titles } from './readiness'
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
      <p className="muted">The lab's HTTP/3 also needs the browser's QUIC flag, which the Chrome from tools/chrome-lab.sh sets; that cannot be checked from here.</p>
    </div>
  )
}

/** Checks the lab now and every few seconds while it is not ready, so starting Caddy turns the card green by itself. */
export function Preflight({ titles }: { titles: Titles }) {
  const [state, setState] = useState<PreflightState | null>(null)
  const [browserFailed, setBrowserFailed] = useState<string[] | null>(null)
  const mounted = useRef(true)
  const bases = TRANSPORTS.flatMap((t) => transportBase(t) ?? [])
  const basesKey = bases.join(',')
  const check = useCallback(() => {
    void fetchPreflight().then((s) => mounted.current && setState(s))
    void probeBrowser(basesKey ? basesKey.split(',') : []).then((f) => mounted.current && setBrowserFailed(f))
  }, [basesKey])
  useEffect(() => {
    mounted.current = true
    check()
    return () => {
      mounted.current = false
    }
  }, [check])
  const ready = state?.kind === 'ready' ? withBrowser(withTitles(state.readiness, titles), browserFailed, bases.length > 0) : null
  useEffect(() => {
    if (ready?.ready === true) return
    const id = setInterval(check, POLL_MS)
    return () => clearInterval(id)
  }, [ready?.ready, check])
  const message = state === null ? 'Checking…' : state.kind === 'unreachable' ? 'Could not reach the pipeline server.' : state.kind === 'forbidden' ? 'Only an admin can run the checks.' : null
  return <PreflightView readiness={ready} message={message} onRecheck={check} />
}
