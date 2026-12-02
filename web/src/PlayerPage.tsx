import { useEffect, useState } from 'react'
import { DELIVERIES, DELIVERY_LABEL, type Delivery, isEnabled } from './deliveries'
import { findStream, streamsFor } from './indexStore'
import NavBar from './NavBar'
import { buildDrawer } from './player/drawer'
import { DrawerView, readDrawerOpen, writeDrawerOpen } from './player/DrawerView'
import { PlayerGrid } from './player/PlayerGrid'
import { useAutoAds } from './player/useAutoAds'
import { usePlayerState } from './player/usePlayerState'
import { useCatalogs } from './useCatalog'
import './index.css'

/**
 * The page to watch on: four players, and a drawer of the videos each source offers. Ads come over a quadrant every couple of minutes, as
 * in a real streaming session. Comparing and measuring is the Benchmark lab's job (/bench/).
 */
export default function PlayerPage() {
  const { state, dispatch, uncapped, player, adMessage, setAdMessage, triggerAd, changeDelivery, statusOf } = usePlayerState()
  // The drawer lists every source, not only the ones a quadrant is on.
  const all = useCatalogs(DELIVERIES)
  const [open, setOpen] = useState(readDrawerOpen)
  useEffect(() => writeDrawerOpen(open), [open])
  useAutoAds({ enabled: player.adsEnabled, intervalSec: player.adIntervalSec, play: () => void triggerAd() })

  const sources = buildDrawer({
    deliveries: DELIVERIES.filter(isEnabled),
    streamsOf: streamsFor,
    labelOf: (d) => DELIVERY_LABEL[d],
  })

  // A pick plays in the focused quadrant, from that source and the origin's default connection.
  function play(delivery: Delivery, streamId: string) {
    const slot = state.focused
    dispatch({ type: 'setDelivery', slot, delivery })
    dispatch({ type: 'setTransport', slot, transport: null })
    dispatch({ type: 'setStream', slot, streamId })
  }

  const shown = [...new Set(state.slots)].map(findStream).filter((s) => s !== undefined)
  return (
    <div className="app">
      <NavBar current="player" />
      <div className="stage">
        <PlayerGrid
          state={state}
          dispatch={dispatch}
          uncapped={uncapped}
          stats="plain"
          pickers={false}
          pin={false}
          changeDelivery={changeDelivery}
          statusOf={statusOf}
          onAdEnd={(error) => error && setAdMessage(error)}
        />
        <DrawerView
          sources={sources}
          statusOf={all.statusOf}
          playing={{ delivery: state.deliveries[state.focused], streamId: state.slots[state.focused] }}
          open={open}
          onToggle={() => setOpen((o) => !o)}
          onPlay={play}
          onReload={all.reload}
          message={adMessage ? `ad: ${adMessage}` : null}
        />
      </div>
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
