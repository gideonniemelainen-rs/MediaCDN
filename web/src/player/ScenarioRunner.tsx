import { useEffect, useRef, useState } from 'react'
import { applyNetwork, cancelSchedule, fetchNetwork, startSchedule, turnNetworkOff, type NetworkState } from '../network/api'
import { networkRecorder } from '../network/live'
import { telemetry } from '../telemetry/store'
import { SCENARIOS, captionAt, scenarioById, type Scenario } from './scenarios'
import { scorecard, type ScoreRow } from './scorecard'
import './scenario.css'

export type Phase = { kind: 'idle' } | { kind: 'starting' } | { kind: 'running'; elapsedSec: number } | { kind: 'done' }

const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`

/** Why a scenario could not start, in words and with what to do about it. */
export function whyNot(state: Exclude<NetworkState, { kind: 'ready' }>): string {
  switch (state.kind) {
    case 'down': return `The network helper is not running. Start it in a terminal with: ${state.start}`
    case 'forbidden': return 'Only an admin can change the network.'
    case 'unreachable': return 'Could not reach the pipeline server.'
    case 'refused': return state.message
  }
}

/** What the runner draws; the container below owns the timers and the calls. */
export function ScenarioView({ scenario, phase, rows, message, onSelect, onStart, onReset }: {
  scenario: Scenario
  phase: Phase
  rows: ScoreRow[]
  message: string | null
  onSelect: (id: string) => void
  onStart: () => void
  onReset: () => void
}) {
  const running = phase.kind === 'running'
  const caption = running ? captionAt(scenario, phase.elapsedSec) : null
  return (
    <div className="panel scenario">
      <div className="scenario-bar">
        <strong>Scenario</strong>
        <select aria-label="Scenario" value={scenario.id} disabled={phase.kind === 'starting' || running} onChange={(e) => onSelect(e.target.value)}>
          {SCENARIOS.map((s) => (
            <option key={s.id} value={s.id}>
              {s.title}
            </option>
          ))}
        </select>
        <button type="button" onClick={onStart} disabled={phase.kind === 'starting' || running}>
          {phase.kind === 'done' ? 'Run again' : 'Start'}
        </button>
        <button type="button" onClick={onReset} disabled={phase.kind === 'idle'}>
          Reset
        </button>
      </div>
      {phase.kind === 'idle' && <p className="scenario-intro">{scenario.intro}</p>}
      {phase.kind === 'starting' && <p className="muted">Setting up the players and the network…</p>}
      {message && (
        <p className="auth-error" role="alert">
          {message}
        </p>
      )}
      {running && (
        <>
          <p className="scenario-caption" aria-live="polite">
            {caption?.text ?? scenario.intro}
          </p>
          <div className="scenario-progress" role="progressbar" aria-valuemin={0} aria-valuemax={scenario.durationSec} aria-valuenow={Math.round(phase.elapsedSec)}>
            <span style={{ width: `${Math.min(1, phase.elapsedSec / scenario.durationSec) * 100}%` }} />
          </div>
          <p className="muted">
            {clock(phase.elapsedSec)} of {clock(scenario.durationSec)}
          </p>
        </>
      )}
      {phase.kind === 'done' && (
        <div className="scorecard">
          <h3>What each player did</h3>
          {rows.length === 0 ? <p className="muted">Nothing was playing.</p> : rows.map((r) => (
            <div key={r.slot} className="score-row">
              <strong>
                Quadrant {r.slot + 1}: {r.label}
              </strong>
              {r.sentences.map((s) => (
                <p key={s}>{s}</p>
              ))}
            </div>
          ))}
          <p className="muted">Keep this run with Save run in the telemetry panel below. The conditions each change set are in it.</p>
        </div>
      )}
      <p className="muted">Simulated network on this machine, not a benchmark: the players share its CPU{scenario.link === 'shared' ? ' and one link' : ', each connection type on a link of its own'}.</p>
    </div>
  )
}

/**
 * Runs a scenario: sets the quadrants up (`onSetup`), starts the helper's schedule, and counts the time. The helper keeps the
 * schedule's time, so a slow page cannot make a change late; this only watches, and records each change into the telemetry.
 */
export function ScenarioRunner({ onSetup }: { onSetup: (scenario: Scenario) => Promise<void> }) {
  const [id, setId] = useState<string>(SCENARIOS[0].id)
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' })
  const [rows, setRows] = useState<ScoreRow[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const startedAt = useRef(0)
  const scenario = scenarioById(id) ?? SCENARIOS[0]
  const running = phase.kind === 'running'

  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => {
      const elapsedSec = (Date.now() - startedAt.current) / 1000
      void fetchNetwork().then((n) => n.kind === 'ready' && networkRecorder.observe(n.status))
      // A little after the last change, so the last one has been seen and recorded before the scorecard reads the events.
      if (elapsedSec >= scenario.durationSec) {
        clearInterval(timer)
        setRows(scorecard(telemetry.getEvents(), performance.now()))
        setPhase({ kind: 'done' })
      } else setPhase({ kind: 'running', elapsedSec })
    }, 1000)
    return () => clearInterval(timer)
  }, [running, scenario])

  async function start() {
    setMessage(null)
    setPhase({ kind: 'starting' })
    await onSetup(scenario)
    const linked = await applyNetwork({ profile: 'broadband', link: scenario.link })
    if (linked.kind !== 'ready') return fail(whyNot(linked))
    const started = await startSchedule(scenario.steps)
    if (started.kind !== 'started') return fail(whyNot(started))
    startedAt.current = Date.now()
    setPhase({ kind: 'running', elapsedSec: 0 })
  }
  function fail(text: string) {
    setMessage(text)
    setPhase({ kind: 'idle' })
  }
  async function reset() {
    await cancelSchedule()
    const off = await turnNetworkOff()
    setMessage(off.kind === 'ready' || off.kind === 'down' ? null : whyNot(off))
    setRows([])
    setPhase({ kind: 'idle' })
  }

  return <ScenarioView scenario={scenario} phase={phase} rows={rows} message={message} onSelect={setId} onStart={() => void start()} onReset={() => void reset()} />
}
