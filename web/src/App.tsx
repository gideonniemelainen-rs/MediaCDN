import { useEffect, useReducer, useRef, useState } from 'react'
import { AdOverlay } from './AdOverlay'
import { fetchAd } from './ads'
import { resolveStream } from './catalog'
import { DELIVERIES, DELIVERY_LABEL, TRANSPORTS, type Delivery, type Transport, isEnabled, isIndexed, transportProblem } from './deliveries'
import { findStream, loadIndex, pickForPreset, streamForDelivery, streamsFor } from './indexStore'
import { playerSettings } from './settings/store'
import { useSettings } from './settings/useSettings'
import { useCatalogs } from './useCatalog'
import { QuadrantPlayer } from './QuadrantPlayer'
import { StatsOverlay } from './StatsOverlay'
import { SLOT_COUNT, initialState, isMuted, isStreamMuted, pickAdSlot, reducer } from './state'
import { readLaunch } from './launch'
import { BenchPanel } from './BenchPanel'
import { NetworkPanel } from './network/NetworkPanel'
import { useAuth } from './auth/useAuth'
import { TelemetryPanel } from './TelemetryPanel'
import NavBar from './NavBar'
import { type Layout } from './player/layouts'
import { PlainStatsOverlay } from './player/PlainStats'
import { PlayerToolbar } from './player/PlayerToolbar'
import { Preflight } from './player/Preflight'
import { ScenarioRunner } from './player/ScenarioRunner'
import { ThrottleTimeline } from './player/ThrottleTimeline'
import type { Titles } from './player/readiness'
import './player/dock.css'
import './player/present.css'
import type { Scenario } from './player/scenarios'
import { telemetry } from './telemetry/store'
import { PLAYBACK_LAYOUTS } from './player/layouts'
import { layoutFor, panelsFor, readView, withView, type Compare, type Mode, type PlayerView, type StatsView } from './player/mode'
import './index.css'

export default function App() {
  // /?delivery=local&stream=<id>-hls is how the upload page opens a published title here.
  const [launch] = useState(() => readLaunch(window.location.search))
  const [state, dispatch] = useReducer(reducer, launch, (l) => {
    let s = initialState
    if (l.delivery) s = reducer(s, { type: 'setDelivery', slot: 0, delivery: l.delivery })
    if (l.stream) s = reducer(s, { type: 'setStream', slot: 0, streamId: l.stream })
    return s
  })
  const auth = useAuth()
  const isAdmin = auth.status === 'signedIn' && auth.user.role === 'admin'
  // What the page is doing (watching, or comparing something) is in the address, so a trial run can be reopened as it was set up.
  const [view, setView] = useState<PlayerView>(() => readView(window.location.search))
  const panels = panelsFor(view, { isAdmin })
  // Panels below the players: with any, the page scrolls and the players keep a fixed height, instead of every panel squeezing them.
  const hasDock = panels.telemetry || panels.benchReport || panels.network || panels.scenario || panels.timeline || panels.preflight
  // Unfocused quadrants are capped at 360p, which makes bitrate and segment times incomparable with the focused one.
  // Until someone flips the switch it follows the settings' default, which can arrive after the first render.
  const [uncappedChoice, setUncappedChoice] = useState<boolean | null>(null)
  const settings = useSettings()
  const player = playerSettings()
  const uncapped = uncappedChoice ?? player.uncappedDefault
  const [adMessage, setAdMessage] = useState<string | null>(null)
  const { indexed, statusOf, reload } = useCatalogs(state.deliveries)
  // The scenarios play from the local origin, so that is the catalogue the readiness check asks about.
  const local = statusOf('local')
  const localTitles: Titles = local.state === 'ready' ? { state: 'ready', count: local.count } : local.state === 'error' ? { state: 'error', message: local.message } : { state: 'loading' }

  // Handlers that wait for an index to load need the state as it is then, not when they started.
  const latest = useRef(state)
  useEffect(() => {
    latest.current = state
  })

  // A preset entry the delivery doesn't offer (e.g. a title that isn't packaged yet) falls back to
  // whichever VOD titles are available, so presets still fill the grid; 'live' stays empty if absent.
  async function applyLayout(layout: Layout) {
    const preset = layout.slots
    if (layout.comparing) setUncappedChoice(true)
    const deliveries = preset.map((p, slot) => p.delivery ?? latest.current.deliveries[slot])
    // Titles are discovered from each delivery's index, so wait for the ones this layout needs.
    await Promise.all(deliveries.map((d) => loadIndex(d)))
    preset.forEach(({ entry, format, pinned }, slot) => {
      const delivery = deliveries[slot]
      const vod = streamsFor(delivery).filter((s) => s.kind === 'VOD')
      const pick = pickForPreset(entry, delivery, format) ?? (entry === 'live' ? undefined : vod[slot % Math.max(1, vod.length)])
      dispatch({ type: 'setDelivery', slot, delivery })
      if (preset[slot].transport !== undefined) dispatch({ type: 'setTransport', slot, transport: preset[slot].transport ?? null })
      dispatch({ type: 'setStream', slot, streamId: pick?.id ?? null })
      if (pinned !== undefined) dispatch({ type: 'setPinned', slot, pinned })
    })
  }

  // Switching a quadrant's source keeps its title where the new source has it, and otherwise
  // moves to that title's equivalent there (the public MP4 becomes the HLS copy, say).
  async function changeDelivery(slot: number, delivery: Delivery) {
    dispatch({ type: 'setDelivery', slot, delivery })
    await loadIndex(delivery)
    const streamId = streamForDelivery(latest.current.slots[slot], delivery)
    if (streamId !== latest.current.slots[slot]) dispatch({ type: 'setStream', slot, streamId })
  }

  function changeView(next: PlayerView, { apply }: { apply: boolean }) {
    setView(next)
    if (apply && next.mode === 'benchmark') void applyLayout(layoutFor(next.compare))
  }
  // Entering Benchmark sets the quadrants up for the comparison already chosen, so they are comparable from the start.
  const onMode = (mode: Mode) => changeView({ ...view, mode }, { apply: mode === 'benchmark' })
  const onCompare = (compare: Compare) => changeView({ ...view, compare }, { apply: true })
  const onStats = (stats: StatsView) => changeView({ ...view, stats }, { apply: false })
  const onPresent = () => changeView({ ...view, present: !view.present }, { apply: false })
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

  // A trial run reopened from its address (?mode=benchmark&compare=…) is set up as it was, unless it names a stream of its own.
  const reopened = useRef(false)
  useEffect(() => {
    if (reopened.current) return
    reopened.current = true
    if (view.mode === 'benchmark' && !launch.stream) void applyLayout(layoutFor(view.compare))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on load
  }, [])

  // A scenario starts from a clean record: its quadrants set up, what the telemetry held before gone, so its scorecard is its own.
  async function setUpScenario(scenario: Scenario) {
    await applyLayout({ id: scenario.id, label: scenario.title, slots: scenario.slots, comparing: true })
    telemetry.clear()
  }

  async function triggerAd() {
    const slot = pickAdSlot(state)
    if (slot === null || state.ad) return
    setAdMessage(null)
    try {
      const ad = await fetchAd()
      dispatch({ type: 'startAd', slot, clipUrl: ad.clipUrl, label: ad.label, attribution: ad.attribution })
    } catch (e) {
      setAdMessage(e instanceof Error ? e.message : String(e))
    }
  }

  const shown = [...new Set(state.slots)].map(findStream).filter((s) => s !== undefined)

  return (
    <div className={`app${view.present ? ' present' : ''}${hasDock ? ' dock-open' : ''}`}>
      {!view.present && <NavBar current="player" />}
      <PlayerToolbar
        view={view}
        isAdmin={isAdmin}
        uncapped={uncapped}
        adsEnabled={player.adsEnabled}
        adBusy={!!state.ad}
        onMode={onMode}
        onCompare={onCompare}
        onStats={onStats}
        onLayout={(id) => {
          const layout = PLAYBACK_LAYOUTS.find((l) => l.id === id)
          if (layout) void applyLayout(layout)
        }}
        onUncapped={setUncappedChoice}
        onTriggerAd={triggerAd}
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

      <div className="grid">
        {Array.from({ length: SLOT_COUNT }, (_, slot) => {
          const stream = findStream(state.slots[slot])
          const delivery = state.deliveries[slot]
          const offered = streamsFor(delivery)
          // Say why a quadrant is empty or unavailable when the cause is its source's index.
          const index = isIndexed(delivery) ? statusOf(delivery) : null
          const transport = state.transports[slot]
          const disabled = !isEnabled(delivery)
          const note =
            (disabled ? 'Disabled in settings' : undefined) ??
            transportProblem(delivery, transport) ??
            (index?.state === 'error' ? index.message : index?.state === 'loading' ? 'Loading titles…' : undefined)
          return (
            <section
              key={slot}
              className={state.focused === slot ? 'quad focused' : 'quad'}
              onClick={() => dispatch({ type: 'focus', slot })}
            >
              <div className="quad-pickers" onClick={(e) => e.stopPropagation()}>
                <select
                  aria-label={`Quadrant ${slot + 1} delivery`}
                  value={delivery}
                  onChange={(e) => void changeDelivery(slot, e.target.value as Delivery)}
                >
                  {/* A disabled delivery leaves the picker, except for the quadrant still on it, which keeps its choice visible. */}
                  {DELIVERIES.filter((d) => isEnabled(d) || d === delivery).map((d) => (
                    <option key={d} value={d}>
                      {DELIVERY_LABEL[d]}
                      {isEnabled(d) ? '' : ' (disabled)'}
                    </option>
                  ))}
                </select>
                {delivery === 'local' && (
                  <select
                    aria-label={`Quadrant ${slot + 1} transport`}
                    value={transport ?? ''}
                    onChange={(e) => dispatch({ type: 'setTransport', slot, transport: (e.target.value || null) as Transport | null })}
                  >
                    <option value="">default</option>
                    {TRANSPORTS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                )}
                {panels.pin && (
                  <select
                    aria-label={`Quadrant ${slot + 1} quality`}
                    title="Adaptive steps down when the network gets worse; pinned always plays the best quality, whatever happens"
                    value={state.pinned[slot] ? 'pinned' : 'adaptive'}
                    onChange={(e) => dispatch({ type: 'setPinned', slot, pinned: e.target.value === 'pinned' })}
                  >
                    <option value="adaptive">adaptive</option>
                    <option value="pinned">pinned (best)</option>
                  </select>
                )}
                <select
                  aria-label={`Quadrant ${slot + 1} stream`}
                  value={state.slots[slot] ?? ''}
                  onChange={(e) => dispatch({ type: 'setStream', slot, streamId: e.target.value || null })}
                >
                  <option value="">(empty)</option>
                  {stream && !offered.some((s) => s.id === stream.id) && <option value={stream.id}>{stream.title} (not offered here)</option>}
                  {offered.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title} [{s.kind}]
                    </option>
                  ))}
                </select>
              </div>
              <QuadrantPlayer
                slot={slot}
                streamId={stream?.id}
                resolved={stream && !transportProblem(delivery, transport) ? resolveStream(stream, delivery, transport) : undefined}
                note={note}
                delivery={delivery}
                muted={isStreamMuted(state, slot)}
                focused={state.focused === slot}
                uncapped={uncapped}
                pinned={state.pinned[slot]}
                adActive={state.ad?.slot === slot}
                onTakeAudio={() => dispatch({ type: 'focus', slot })}
              />
              {stream && view.stats === 'technical' && <StatsOverlay slot={slot} delivery={delivery} />}
              {stream && view.stats === 'plain' && <PlainStatsOverlay slot={slot} />}
              {state.ad?.slot === slot && (
                <AdOverlay
                  clipUrl={state.ad.clipUrl}
                  label={state.ad.label}
                  attribution={state.ad.attribution}
                  muted={isMuted(state, slot)}
                  onEnd={(error) => {
                    if (error) setAdMessage(error)
                    dispatch({ type: 'endAd' })
                  }}
                />
              )}
            </section>
          )
        })}
      </div>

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
