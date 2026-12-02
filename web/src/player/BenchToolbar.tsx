import type { ReactNode } from 'react'
import { availableCompares, type Compare, type PlayerView, type StatsView } from './mode'

const STATS_LABEL: Record<StatsView, string> = { plain: 'Plain', technical: 'Technical', off: 'Off' }

/**
 * The Benchmark lab's controls. Compare says what is compared and sets the quadrants up for it. It holds no state: the page owns it.
 */
export function BenchToolbar({ view, isAdmin, uncapped, onCompare, onStats, onUncapped, onPresent, status, trailing }: {
  view: PlayerView
  isAdmin: boolean
  uncapped: boolean
  onCompare: (compare: Compare) => void
  onStats: (stats: StatsView) => void
  onUncapped: (on: boolean) => void
  /** Turns presenting on or off. */
  onPresent: () => void
  /** The catalogue's state and its reload, on the left. */
  status?: ReactNode
  /** Messages that are about the page, on the right. */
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
  const compares = availableCompares({ isAdmin })
  // An address can name a comparison this person may not use (network conditions, as a non-admin): show the first they can.
  const compare = compares.find((c) => c.id === view.compare) ?? compares[0]
  const hint = compare?.hint
  return (
    <header className="bar toolbar">
      {status}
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
      <button type="button" onClick={onPresent} title="Hide the controls and use big type, for showing this to a room">
        Present
      </button>
      {trailing}
    </header>
  )
}
