// The settings the server holds, as this tab sees them. A plain external store (like the auth and catalog stores) read
// with useSyncExternalStore. Nothing here is required: until the server answers, and whenever it cannot, every client
// value is the build's default (the VITE_* values), which is also what a store with nothing overridden gives.
import { parseSettings, resolve, type GroupName, type SettingsDocument, type Values } from '@shared/settings.ts'
import { deliveryBase, setDeliveryOverrides } from '../deliveries'

const SETTINGS_URL = '/api/pipeline/settings'

export type SettingsStatus = 'loading' | 'ready' | 'unavailable'
export interface SettingsState {
  status: SettingsStatus
  /** The highest revision seen, null until the server has answered once. */
  revision: number | null
}

let state: SettingsState = { status: 'loading', revision: null }
let overrides: SettingsDocument['overrides'] = {}
let revisions: SettingsDocument['revisions'] = {}
/** Counts writes made from this tab, so a read that began before one cannot undo it. */
let writes = 0
let version = 0
const listeners = new Set<() => void>()

const changed = () => {
  version++
  playerCache = undefined
  listeners.forEach((l) => l())
}

export const subscribeSettings = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}
/** Changes whenever what a reader of the settings would see changes. */
export const settingsVersion = () => version
export const getSettingsState = () => state
/** The overrides the server holds for each group, as this tab last saw them. */
export const getOverrides = (): SettingsDocument['overrides'] => overrides
/** Each group's own revision (what a write to it is checked against); a group never written has none, which a write treats as 0. */
export const getRevisions = (): SettingsDocument['revisions'] => revisions

/** Forgets everything the server said and goes back to the build's defaults (tests, and signing out of a changed server). */
export function resetSettings() {
  state = { status: 'loading', revision: null }
  overrides = {}
  revisions = {}
  writes = 0
  setDeliveryOverrides()
  changed()
}

/** Takes a settings document as the new truth. Unchanged revisions are a no-op, so polling does not re-render. */
export function applySettings(doc: SettingsDocument) {
  if (state.status === 'ready' && state.revision === doc.revision) return
  overrides = doc.overrides
  revisions = doc.revisions
  state = { status: 'ready', revision: doc.revision }
  setDeliveryOverrides(doc.overrides.deliveries)
  changed()
}

/**
 * Takes the server's answer to a write of one group as the truth for that group, without waiting for the next read. A
 * read that was already on its way when this happened is discarded (see `loadSettings`), and the next one reconciles.
 */
export function recordWrite(group: GroupName, value: Values, revision: number) {
  writes++
  overrides = { ...overrides, [group]: value }
  revisions = { ...revisions, [group]: revision }
  state = { status: 'ready', revision: Math.max(state.revision ?? 0, revision) }
  if (group === 'deliveries') setDeliveryOverrides(value)
  changed()
}

function markUnavailable() {
  if (state.status === 'unavailable') return
  // The last settings the server gave stay in force: a blip must not flip every quadrant back to the defaults.
  state = { ...state, status: 'unavailable' }
  changed()
}

let inflight: Promise<void> | undefined

/** Fetches the settings once. Callers that overlap share one request. Never throws: failure marks the settings unavailable. */
export function loadSettings(fetchFn: typeof fetch = fetch): Promise<void> {
  inflight ??= (async () => {
    const before = writes
    try {
      const res = await fetchFn(SETTINGS_URL, { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const doc = parseSettings(await res.json())
      if (writes === before) applySettings(doc) // else it may predate our own write; the next read has it
    } catch {
      markUnavailable()
    } finally {
      inflight = undefined
    }
  })()
  return inflight
}

/** Lets a refresh through at most once per `minMs`, so flicking between tabs does not hammer the server. */
export function createSyncGate(minMs: number, now: () => number = Date.now) {
  let last = -Infinity
  return () => {
    const t = now()
    if (t - last < minMs) return false
    last = t
    return true
  }
}

/** Loads the settings now and again whenever this tab comes back into view. Returns a function that stops it. */
export function startSettingsSync(minMs = 5000): () => void {
  const allowed = createSyncGate(minMs)
  const refresh = () => {
    if (document.visibilityState === 'visible' && allowed()) void loadSettings()
  }
  refresh()
  document.addEventListener('visibilitychange', refresh)
  window.addEventListener('focus', refresh)
  return () => {
    document.removeEventListener('visibilitychange', refresh)
    window.removeEventListener('focus', refresh)
  }
}

// --- the player group -------------------------------------------------------------------------------------------------

export interface PlayerSettings {
  adsEnabled: boolean
  /** About how often the Player page plays an ad; 0 is never. */
  adIntervalSec: number
  adsBase: string
  uncappedDefault: boolean
}

const env = import.meta.env as Record<string, string | undefined>
const trim = (s: string | undefined) => s?.replace(/\/$/, '')

let playerCache: PlayerSettings | undefined

/**
 * The effective player settings. Ads come from the local origin unless told otherwise, which is the origin the
 * deliveries use, so an overridden local base moves the ads with it.
 */
export function playerSettings(): PlayerSettings {
  playerCache ??= resolve(
    'player',
    { adsEnabled: true, adIntervalSec: 120, adsBase: trim(env.VITE_ADS_BASE) ?? deliveryBase('local') ?? 'http://localhost:8788', uncappedDefault: false } satisfies Values,
    overrides.player,
  ) as unknown as PlayerSettings
  return playerCache
}
