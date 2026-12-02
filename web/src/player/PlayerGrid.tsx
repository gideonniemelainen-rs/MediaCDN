import { AdOverlay } from '../AdOverlay'
import { resolveStream } from '../catalog'
import { DELIVERIES, DELIVERY_LABEL, TRANSPORTS, type Delivery, type Transport, isEnabled, isIndexed, transportProblem } from '../deliveries'
import { findStream, streamsFor, type IndexStatus } from '../indexStore'
import { QuadrantPlayer } from '../QuadrantPlayer'
import { SLOT_COUNT, isMuted, isStreamMuted, type Action, type PlayerState } from '../state'
import { StatsOverlay } from '../StatsOverlay'
import type { StatsView } from './mode'
import { PlainStatsOverlay } from './PlainStats'

/**
 * The four quadrants. The Benchmark lab draws each with its pickers (source, connection type, quality, stream); the Player page draws
 * none, because its drawer chooses what the focused quadrant plays.
 */
export function PlayerGrid({ state, dispatch, uncapped, stats, pickers, pin, changeDelivery, statusOf, onAdEnd }: {
  state: PlayerState
  dispatch: (a: Action) => void
  uncapped: boolean
  stats: StatsView
  /** Draw each quadrant's pickers. */
  pickers: boolean
  /** Within the pickers: the adaptive/pinned choice. */
  pin: boolean
  changeDelivery: (slot: number, delivery: Delivery) => void | Promise<void>
  statusOf: (d: Delivery) => IndexStatus
  onAdEnd: (error?: string) => void
}) {
  return (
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
            {pickers && (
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
                {pin && (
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
            )}
            {!stream && !pickers && <div className="msg">Pick a video from the list</div>}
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
            {stream && stats === 'technical' && <StatsOverlay slot={slot} delivery={delivery} />}
            {stream && stats === 'plain' && <PlainStatsOverlay slot={slot} />}
            {state.ad?.slot === slot && (
              <AdOverlay
                clipUrl={state.ad.clipUrl}
                label={state.ad.label}
                attribution={state.ad.attribution}
                muted={isMuted(state, slot)}
                onEnd={(error) => {
                  onAdEnd(error)
                  dispatch({ type: 'endAd' })
                }}
              />
            )}
          </section>
        )
      })}
    </div>
  )
}
