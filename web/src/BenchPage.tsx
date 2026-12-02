import { useEffect, useRef, useState } from 'react'
import { DELIVERY_LABEL } from './deliveries'
import { findStream } from './indexStore'
import { BenchPanel } from './BenchPanel'
import { NetworkPanel } from './network/NetworkPanel'
import { useAuth } from './auth/useAuth'
import { TelemetryPanel } from './TelemetryPanel'
import NavBar from './NavBar'
import { PlayerGrid } from './player/PlayerGrid'
import { BenchToolbar } from './player/BenchToolbar'
import { Preflight } from './player/Preflight'
import { ScenarioRunner } from './player/ScenarioRunner'
import { ThrottleTimeline } from './player/ThrottleTimeline'
import { usePlayerState } from './player/usePlayerState'
import type { Titles } from './player/readiness'
import './player/dock.css'
import './player/present.css'
import type { Scenario } from './player/scenarios'
import { telemetry } from './telemetry/store'
import { layoutFor, panelsFor, readView, withView, type Compare, type PlayerView, type StatsView } from './player/mode'
import './index.css'

export default function BenchPage() {
  const { launch, state, dispatch, uncapped, setUncappedChoice, settings, adMessage, setAdMessage, applyLayout, changeDelivery, indexed, statusOf, reload } = usePlayerState()
  const auth = useAuth()
  const isAdmin = auth.status === 'signedIn' && auth.user.role === 'admin'
  // What the page is doing (watching, or comparing something) is in the address, so a trial run can be reopened as it was set up.
  const [view, setView] = useState<PlayerView>(() => readView(window.location.search))
  const panels = panelsFor(view, { isAdmin })
  // Panels below the players: with any, the page scrolls and the players keep a fixed height, instead of every panel squeezing them.
  const hasDock = panels.telemetry || panels.benchReport || panels.network || panels.scenario || panels.timeline || panels.preflight
  // The scenarios play from the local origin, so that is the catalogue the readiness check asks about.
  const local = statusOf('local')
  const localTitles: Titles = local.state === 'ready' ? { state: 'ready', count: local.count } : local.state === 'error' ? { state: 'error', message: local.message } : { state: 'loading' }

  // Choosing a comparison sets the quadrants up for it, so they are comparable from the start.
  const onCompare = (compare: Compare) => {
    setView({ ...view, compare })
    void applyLayout(layoutFor(compare))
  }
  const onStats = (stats: StatsView) => setView({ ...view, stats })
  const onPresent = () => setView({ ...view, present: !view.present })
  // Esc leaves presenting: the controls are hidden, so the way out must not depend on finding them.
  useEffect(() => {
    if (!view.present) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setView((v) => ({ ...v, present: false }))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [view.present])
  // Keep the address in step with the view however it changed.
  useEffect(() => {
    window.history.replaceState(null, '', `${window.location.pathname}${withView(window.location.search, view)}`)
  }, [view])

  // A trial run reopened from its address (/bench/?compare=…) is set up as it was, unless it names a stream of its own.
  const reopened = useRef(false)
  useEffect(() => {
    if (reopened.current) return
    reopened.current = true
    if (!launch.stream) void applyLayout(layoutFor(view.compare))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on load
  }, [])

  // A scenario starts from a clean record: its quadrants set up, what the telemetry held before gone, so its scorecard is its own.
  async function setUpScenario(scenario: Scenario) {
    await applyLayout({ id: scenario.id, label: scenario.title, slots: scenario.slots, comparing: true })
    telemetry.clear()
  }

  const shown = [...new Set(state.slots)].map(findStream).filter((s) => s !== undefined)

  return (
    <div className={`app${view.present ? ' present' : ''}${hasDock ? ' dock-open' : ''}`}>
      {!view.present && <NavBar current="bench" />}
      <BenchToolbar
        view={view}
        isAdmin={isAdmin}
        uncapped={uncapped}
        onCompare={onCompare}
        onStats={onStats}
        onUncapped={setUncappedChoice}
        onPresent={onPresent}
        status={
          <>
            <span className="catalog-status">
              {indexed.map((d) => {
                const st = statusOf(d)
                return (
                  <span key={d} className={st.state === 'error' ? 'error' : undefined}>
                    {DELIVERY_LABEL[d]}: {st.state === 'ready' ? `${st.count} titles` : st.state === 'error' ? st.message : 'loading…'}
                  </span>
                )
              })}
            </span>
            {indexed.length > 0 && <button onClick={reload}>Reload titles</button>}
          </>
        }
        trailing={
          <>
            {adMessage && <span className="error">ad: {adMessage}</span>}
            {settings.status === 'unavailable' && (
              <span className="error" title="The pipeline server did not answer, so the delivery settings fall back to the build's defaults">
                settings unavailable
              </span>
            )}
          </>
        }
      />

      <PlayerGrid
        state={state}
        dispatch={dispatch}
        uncapped={uncapped}
        stats={view.stats}
        pickers
        pin={panels.pin}
        changeDelivery={changeDelivery}
        statusOf={statusOf}
        onAdEnd={(error) => error && setAdMessage(error)}
      />

      {hasDock && (
        <div className="dock">
          {panels.preflight && (
            <div className="dock-item">
              <Preflight titles={localTitles} />
            </div>
          )}
          {panels.scenario && (
            <div className="dock-item">
              <ScenarioRunner compare={view.compare} onSetup={setUpScenario} />
            </div>
          )}
          {panels.network && (
            <div className="dock-item">
              <NetworkPanel />
            </div>
          )}
          {panels.timeline && (
            <div className="dock-item wide">
              <ThrottleTimeline />
            </div>
          )}
          {panels.telemetry && (
            <div className="dock-item wide">
              <TelemetryPanel />
            </div>
          )}
          {panels.benchReport && (
            <div className="dock-item wide">
              <BenchPanel />
            </div>
          )}
        </div>
      )}

      <footer className="credits">
        {shown.map((s) => (
          <span key={s.id}>
            {s.title}: {s.attribution}, {s.license} {s.sourceUrl && <>(<a href={s.sourceUrl}>source</a>)</>}
          </span>
        ))}
      </footer>
    </div>
  )
}
