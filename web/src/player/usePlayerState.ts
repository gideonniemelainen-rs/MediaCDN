// The state both pages that show the four quadrants share: which stream each plays, from which source, the catalogues, and the few things
// done to all of them (set up a layout, change a source, play an ad). The pages decide what to draw around them.
import { useEffect, useReducer, useRef, useState } from 'react'
import { fetchAd } from '../ads'
import type { Delivery } from '../deliveries'
import { loadIndex, pickForPreset, streamForDelivery, streamsFor } from '../indexStore'
import { readLaunch } from '../launch'
import { playerSettings } from '../settings/store'
import { useSettings } from '../settings/useSettings'
import { initialState, pickAdSlot, reducer } from '../state'
import { useCatalogs } from '../useCatalog'
import type { Layout } from './layouts'

export function usePlayerState() {
  // /?delivery=local&stream=<id>-hls is how the upload page opens a published title here.
  const [launch] = useState(() => readLaunch(window.location.search))
  const [state, dispatch] = useReducer(reducer, launch, (l) => {
    let s = initialState
    if (l.delivery) s = reducer(s, { type: 'setDelivery', slot: 0, delivery: l.delivery })
    if (l.stream) s = reducer(s, { type: 'setStream', slot: 0, streamId: l.stream })
    return s
  })
  // Unfocused quadrants are capped at 360p, which makes bitrate and segment times incomparable with the focused one.
  // Until someone flips the switch it follows the settings' default, which can arrive after the first render.
  const [uncappedChoice, setUncappedChoice] = useState<boolean | null>(null)
  const settings = useSettings()
  const player = playerSettings()
  const uncapped = uncappedChoice ?? player.uncappedDefault
  const [adMessage, setAdMessage] = useState<string | null>(null)
  const catalogs = useCatalogs(state.deliveries)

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

  async function triggerAd() {
    const slot = pickAdSlot(latest.current)
    if (slot === null || latest.current.ad) return
    setAdMessage(null)
    try {
      const ad = await fetchAd()
      dispatch({ type: 'startAd', slot, clipUrl: ad.clipUrl, label: ad.label, attribution: ad.attribution })
    } catch (e) {
      setAdMessage(e instanceof Error ? e.message : String(e))
    }
  }

  return { launch, state, dispatch, latest, uncapped, setUncappedChoice, settings, player, adMessage, setAdMessage, triggerAd, applyLayout, changeDelivery, ...catalogs }
}
