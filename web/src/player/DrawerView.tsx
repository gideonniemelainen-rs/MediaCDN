import type { Delivery } from '../deliveries'
import type { IndexStatus } from '../indexStore'
import type { DrawerSource } from './drawer'
import './drawer.css'

const KEY = 'mediacdn.drawer.open'

/** Whether the drawer was left open; open when nothing is remembered or storage is not there (a private window, say). */
export function readDrawerOpen(): boolean {
  try {
    return localStorage.getItem(KEY) !== '0'
  } catch {
    return true
  }
}
export function writeDrawerOpen(open: boolean): void {
  try {
    localStorage.setItem(KEY, open ? '1' : '0')
  } catch {
    /* remembering is a convenience */
  }
}

/** What the drawer draws; the page owns what is playing and what a click does. */
export function DrawerView({ sources, statusOf, playing, open, onToggle, onPlay, onReload, message }: {
  sources: DrawerSource[]
  statusOf: (d: Delivery) => IndexStatus
  /** What the focused quadrant plays now, so its button is shown pressed. */
  playing: { delivery: Delivery; streamId: string | null }
  open: boolean
  onToggle: () => void
  onPlay: (delivery: Delivery, streamId: string) => void
  onReload: () => void
  /** Something the page wants to say quietly, such as an ad that could not load. */
  message?: string | null
}) {
  if (!open) {
    return (
      <aside className="drawer closed" aria-label="Videos">
        <button type="button" className="drawer-toggle" onClick={onToggle} aria-expanded="false" title="Show the list of videos">
          Videos ◂
        </button>
      </aside>
    )
  }
  return (
    <aside className="drawer" aria-label="Videos">
      <div className="drawer-head">
        <strong>Videos</strong>
        <button type="button" onClick={onReload} title="Ask every source for its titles again">
          Reload titles
        </button>
        <button type="button" className="drawer-toggle" onClick={onToggle} aria-expanded="true" title="Hide the list">
          ▸
        </button>
      </div>
      <div className="drawer-body">
        <p className="drawer-hint">Pick a video to play it in the highlighted box. Click a box to choose which.</p>
        {sources.map((src) => {
          const st = statusOf(src.delivery)
          return (
            <section key={src.delivery} className="drawer-source">
              <h3>{src.label}</h3>
              {st.state === 'loading' && <p className="drawer-status">Loading titles…</p>}
              {st.state === 'error' && <p className="drawer-status error">{st.message}</p>}
              {st.state === 'ready' && src.titles.length === 0 && <p className="drawer-status">No titles.</p>}
              {src.titles.map((t) => (
                <div key={t.group} className="drawer-title">
                  <span className="name">{t.name}</span>
                  <div className="drawer-chips">
                    {t.options.map((o) => (
                      <button
                        key={o.streamId}
                        type="button"
                        aria-pressed={playing.delivery === src.delivery && playing.streamId === o.streamId}
                        onClick={() => onPlay(src.delivery, o.streamId)}
                      >
                        {o.label}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </section>
          )
        })}
      </div>
      {message && <div className="drawer-foot">{message}</div>}
    </aside>
  )
}
