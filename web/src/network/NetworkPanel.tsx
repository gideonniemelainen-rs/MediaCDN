import { useCallback, useEffect, useRef, useState } from 'react'
import { PROFILES, describeConditions, type Conditions, type LinkMode } from '@shared/net-profiles.ts'
import { networkRecorder } from './live'
import { applyNetwork, cancelSchedule, fetchNetwork, turnNetworkOff, type NetworkState } from './api'
import { BANDWIDTH_STEPS, LOSS_MAX, RTT_MAX, bandwidthLabel, conditionsFromSliders, slidersFromConditions } from './sliders'
import './network.css'

type Sliders = ReturnType<typeof slidersFromConditions>
/** What the view can be given: a refusal is a message above the controls, not a state of its own. */
export type ViewState = Exclude<NetworkState, { kind: 'refused' }>
const IDLE: Sliders = slidersFromConditions({ rttMs: 50, lossPct: 0, downKbps: null, upKbps: null, mtu: null })
const POLL_MS = 1000
const DEBOUNCE_MS = 250

const minutes = (ms: number) => (ms >= 60_000 ? `${Math.round(ms / 60_000)} min` : `${Math.max(Math.round(ms / 1000), 0)} s`)

/** What the panel draws; the container below owns the timers. `now` is passed in so the countdown is testable. */
export function NetworkView({ state, message, sliders, link, busy, now, onSliders, onProfile, onLink, onOff }: {
  state: ViewState | null
  message?: string | null
  sliders: Sliders
  link: LinkMode
  busy: boolean
  now: number
  onSliders: (s: Sliders) => void
  onProfile: (id: string) => void
  onLink: (link: LinkMode) => void
  onOff: () => void
}) {
  if (state === null) return <p className="muted">Checking the network helper…</p>
  if (state.kind === 'forbidden') return <p className="muted">Only an admin can change the network.</p>
  if (state.kind === 'unreachable') return <p className="auth-error" role="alert">Could not reach the pipeline server.</p>
  if (state.kind === 'down') {
    return (
      <div className="net-down">
        <p>The network helper is not running ({state.reason}). Shaping needs root, so it is started once, by hand, in a terminal:</p>
        <pre>{state.start}</pre>
        <p className="muted">This page finds it by itself within a few seconds. Nothing is shaped until it is running.</p>
      </div>
    )
  }
  const s = state.status
  // A running scenario owns the conditions: the controls follow it, and a change from here would fight its next step.
  const driven = s.schedule?.state === 'running'
  const set = (patch: Partial<Sliders>) => onSliders({ ...sliders, ...patch })
  const last = BANDWIDTH_STEPS.length - 1
  return (
    <div className="net-panel">
      <p key={s.appliedAt} className={s.active ? 'net-state on flash' : 'net-state flash'} role="status">
        {s.active ? `Shaping the lab ports: ${s.profile ?? 'custom'}, ${describeConditions(s.conditions)}` : 'Not shaping: loopback runs as it is.'}
        {s.active && s.deadManExpiresAt !== null && <span className="muted"> · turns itself off {minutes(Math.max(s.deadManExpiresAt - now, 0))} after this page is closed</span>}
      </p>
      {driven && <p className="net-driven">Driven by the running scenario: the controls follow it and are locked until it ends.</p>}
      {message && <p className="auth-error" role="alert">{message}</p>}
      {s.deadManFiredAt !== null && !s.active && <p className="muted">The safety timer turned shaping off earlier.</p>}
      {s.readback.failures.length > 0 && <p className="auth-error" role="alert">The system would not report: {s.readback.failures.map((f) => f.what).join(', ')}</p>}
      <div className="net-profiles" role="group" aria-label="Profiles">
        {PROFILES.map((p) => (
          <button key={p.id} type="button" disabled={busy || driven} aria-pressed={s.active ? s.profile === p.id : p.id === 'none'} onClick={() => onProfile(p.id)}>
            {p.id === 'none' ? 'Off' : p.label.split(' (')[0]}
          </button>
        ))}
      </div>
      <div className="net-profiles" role="group" aria-label="Link">
        <button type="button" disabled={busy || driven} aria-pressed={link === 'shared'} onClick={() => onLink('shared')} title="All players on the lab ports compete for one link, like people in one household">
          One shared link
        </button>
        <button type="button" disabled={busy || driven} aria-pressed={link === 'own'} onClick={() => onLink('own')} title="Each lab port gets its own link with the same conditions, so players on different ports do not compete">
          A link per port
        </button>
      </div>
      <label className="net-slider">
        <span>Round trip</span>
        <input type="range" min={0} max={RTT_MAX} step={5} value={sliders.rttMs} onChange={(e) => set({ rttMs: Number(e.target.value) })} aria-label="Round trip time" disabled={driven} />
        <output>{sliders.rttMs} ms</output>
      </label>
      <label className="net-slider">
        <span>Packet loss</span>
        <input type="range" min={0} max={LOSS_MAX} step={0.1} value={sliders.lossPct} onChange={(e) => set({ lossPct: Number(e.target.value) })} aria-label="Packet loss" disabled={driven} />
        <output>{sliders.lossPct.toFixed(1)} %</output>
      </label>
      <label className="net-slider">
        <span>Download</span>
        <input type="range" min={0} max={last} step={1} value={sliders.downPos} onChange={(e) => set({ downPos: Number(e.target.value) })} aria-label="Download bandwidth" disabled={driven} />
        <output>{bandwidthLabel(BANDWIDTH_STEPS[sliders.downPos] ?? null)}</output>
      </label>
      <label className="net-slider">
        <span>Upload</span>
        <input type="range" min={0} max={last} step={1} value={sliders.upPos} onChange={(e) => set({ upPos: Number(e.target.value) })} aria-label="Upload bandwidth" disabled={driven} />
        <output>{bandwidthLabel(BANDWIDTH_STEPS[sliders.upPos] ?? null)}</output>
      </label>
      {s.active && (
        <button type="button" onClick={onOff} disabled={busy}>
          {driven ? 'Stop the scenario and turn shaping off' : 'Turn shaping off'}
        </button>
      )}
      <p className="muted">Applies to the lab ports (8441 h1, 8442 h1+h2, 8443 h1+h2+h3); with a link per port each has its own link with the same conditions. The packet size is set to 1500 bytes, as on a real link.</p>
    </div>
  )
}

/** The live control: sliders send their value as it settles, and the panel shows what the helper reports, not what was asked. */
/** `pollMs` is how often the helper is asked what is applied; a scenario asks every second so each of its changes is noticed. */
export function NetworkPanel({ pollMs = POLL_MS }: { pollMs?: number } = {}) {
  const [state, setState] = useState<ViewState | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const mounted = useRef(true)
  const [sliders, setSliders] = useState<Sliders>(IDLE)
  const [link, setLink] = useState<LinkMode>('shared')
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const pending = useRef<ReturnType<typeof setTimeout> | null>(null)

  const show = useCallback((next: NetworkState, follow: boolean) => {
    setNow(Date.now())
    if (next.kind === 'ready') networkRecorder.observe(next.status)
    if (next.kind === 'refused') return setMessage(next.message)
    setMessage(null)
    setState(next)
    // The sliders follow the helper (a profile, or a change made elsewhere) unless a drag is waiting to be sent.
    if (follow && next.kind === 'ready' && next.status.active && pending.current === null) {
      setSliders(slidersFromConditions(next.status.conditions))
      setLink(next.status.link)
    }
  }, [])

  useEffect(() => {
    mounted.current = true
    const tick = () => {
      if (document.visibilityState === 'visible') void fetchNetwork().then((n) => mounted.current && show(n, true))
    }
    tick()
    const id = setInterval(tick, pollMs)
    return () => {
      mounted.current = false
      clearInterval(id)
      if (pending.current) clearTimeout(pending.current)
    }
  }, [show, pollMs])

  const run = async (action: Promise<NetworkState>) => {
    setBusy(true)
    show(await action, true)
    setBusy(false)
  }
  const onSliders = (next: Sliders) => {
    setSliders(next)
    if (pending.current) clearTimeout(pending.current)
    pending.current = setTimeout(() => {
      pending.current = null
      const conditions: Conditions = conditionsFromSliders(next)
      void applyNetwork({ conditions, link }).then((n) => show(n, false))
    }, DEBOUNCE_MS)
  }
  return (
    <div className="panel">
      <h3>Network</h3>
      <NetworkView
        state={state}
        message={message}
        sliders={sliders}
        link={link}
        busy={busy}
        now={now}
        onSliders={onSliders}
        onProfile={(id) => void run(id === 'none' ? turnNetworkOff() : applyNetwork({ profile: id, link }))}
        onLink={(next) => {
          setLink(next)
          if (state?.kind === 'ready' && state.status.active) void run(applyNetwork({ conditions: state.status.conditions, link: next }))
        }}
        onOff={() => void run(cancelSchedule().then(() => turnNetworkOff()))}
      />
    </div>
  )
}
