import { useEffect, useState } from 'react'
import { watchJob } from './api'
import type { Job } from './types'

/** What follows one thing over server-sent events: its id, the snapshot callback and the connection callback; returns a stop function. */
export type Watch<T> = (id: string, onSnapshot: (snapshot: T) => void, onConnection: (live: boolean) => void) => () => void

/**
 * The live snapshot of one thing (an upload job, a workflow run), plus whether the event stream is currently connected.
 * `watch` must be a stable function (a module-level one), or the stream would restart on every render.
 */
export function useSnapshot<T>(id: string | null, watch: Watch<T>) {
  // Keyed by id so switching never shows the previous snapshot for a render.
  const [state, setState] = useState<{ id: string | null; snapshot: T | null }>({ id: null, snapshot: null })
  const [live, setLive] = useState(true)
  useEffect(() => {
    if (!id) return
    return watch(id, (snapshot) => setState({ id, snapshot }), setLive)
  }, [id, watch])
  return { snapshot: state.id === id ? state.snapshot : null, live }
}

/** The live snapshot of one upload job. */
export function useJob(id: string | null) {
  const { snapshot, live } = useSnapshot<Job>(id, watchJob)
  return { job: snapshot, live }
}

/** A clock that ticks while `active`, so running stages show a live elapsed time. */
export function useNow(active: boolean, everyMs = 500) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const t = setInterval(() => setNow(Date.now()), everyMs)
    return () => clearInterval(t)
  }, [active, everyMs])
  return now
}
