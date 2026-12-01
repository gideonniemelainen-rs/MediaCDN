import type { ReactNode } from 'react'
import { PLAYBACK_LAYOUTS } from './layouts'
import { MODES, availableCompares, panelsFor, type Compare, type Mode, type PlayerView, type StatsView } from './mode'

const MODE_LABEL: Record<Mode, string> = { playback: 'Playback', benchmark: 'Benchmark' }
const STATS_LABEL: Record<StatsView, string> = { plain: 'Plain', technical: 'Technical', off: 'Off' }

/**
 * The Player's controls. Mode says what the page is for (watching, or comparing something); Compare, in Benchmark, says what is
 * compared and sets the quadrants up for it. Only what matters to the mode is drawn. It holds no state: App owns it.
 */
export function PlayerToolbar({ view, isAdmin, uncapped, adsEnabled, adBusy, onMode, onCompare, onStats, onLayout, onUncapped, onTriggerAd, onPresent, status, trailing }: {
  view: PlayerView
  isAdmin: boolean
  uncapped: boolean
  adsEnabled: boolean
  adBusy: boolean
  onMode: (mode: Mode) => void
  onCompare: (compare: Compare) => void
  onStats: (stats: StatsView) => void
  onLayout: (id: string) => void
  onUncapped: (on: boolean) => void
  onTriggerAd: () => void
  /** Turns presenting on or off. */
  onPresent: () => void
  /** The catalogue's state and its reload, on the left. */
  status?: ReactNode
  /** Messages that are about the page, not a mode, on the right. */
  trailing?: ReactNode
}) {
  // Presenting hides everything but the way out, so the room sees only the players and what is being shown.
  if (view.present) {
    return (
      <header className="bar toolbar present-bar">
        <button type="button" onClick={onPresent}>
          Exit presenting (Esc)
        </button>
        {trailing}
      </header>
    )
  }
  const panels = panelsFor(view, { isAdmin })
  const compares = availableCompares({ isAdmin })
  // An address can name a comparison this person may not use (network conditions, as a non-admin): show the first they can.
  const compare = compares.find((c) => c.id === view.compare) ?? compares[0]
  const hint = compare?.hint
  return (
    <header className="bar toolbar">
      {status}
      <label>
        Mode{' '}
        <select aria-label="Mode" value={view.mode} onChange={(e) => onMode(e.target.value as Mode)}>
          {MODES.map((m) => (
            <option key={m} value={m}>
              {MODE_LABEL[m]}
            </option>
          ))}
        </select>
      </label>
      {view.mode === 'playback' ? (
        <label>
          Layout{' '}
          <select aria-label="Layout" value="" onChange={(e) => e.target.value && onLayout(e.target.value)}>
            <option value="">Set up…</option>
            {PLAYBACK_LAYOUTS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <>
          <label>
            Compare{' '}
            <select aria-label="Compare" value={compare?.id} onChange={(e) => onCompare(e.target.value as Compare)}>
              {compares.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          {hint && <span className="muted toolbar-hint">{hint}</span>}
        </>
      )}
      <label>
        Stats{' '}
        <select aria-label="Stats" value={view.stats} onChange={(e) => onStats(e.target.value as StatsView)}>
          {(Object.keys(STATS_LABEL) as StatsView[]).map((s) => (
            <option key={s} value={s}>
              {STATS_LABEL[s]}
            </option>
          ))}
        </select>
      </label>
      <label title="Lift the 360p cap on unfocused quadrants, so quadrants are compared at the same quality">
        <input type="checkbox" checked={uncapped} onChange={(e) => onUncapped(e.target.checked)} /> uncapped
      </label>
      {panels.ads && adsEnabled && (
        <button onClick={onTriggerAd} disabled={adBusy}>
          Trigger ad
        </button>
      )}
      <button type="button" onClick={onPresent} title="Hide the controls and use big type, for showing this to a room">
        Present
      </button>
      {trailing}
    </header>
  )
}
