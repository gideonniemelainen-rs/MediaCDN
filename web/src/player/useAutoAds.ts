// The Player page plays an ad over one of its quadrants every couple of minutes, so it looks like a real streaming workload rather than
// four videos left alone. The timing is pure and tested; the hook only keeps the timer.
import { useEffect, useRef } from 'react'

/** The wait before the next ad: the interval, spread by up to 20% either way so the ads do not land on a metronome. `rand` is 0..1. */
export const adDelayMs = (intervalSec: number, rand: () => number = Math.random): number => Math.round(intervalSec * 1000 * (0.8 + 0.4 * rand()))

/** Calls `play` about every `intervalSec` seconds while `enabled`; an interval of 0 or less never does. */
export function useAutoAds({ enabled, intervalSec, play }: { enabled: boolean; intervalSec: number; play: () => void }) {
  const latest = useRef(play)
  useEffect(() => {
    latest.current = play
  })
  useEffect(() => {
    if (!enabled || !(intervalSec > 0)) return
    let timer: ReturnType<typeof setTimeout>
    const next = () => {
      timer = setTimeout(() => {
        latest.current()
        next()
      }, adDelayMs(intervalSec))
    }
    next()
    return () => clearTimeout(timer)
  }, [enabled, intervalSec])
}
