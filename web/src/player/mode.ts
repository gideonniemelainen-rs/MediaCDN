// What the Benchmark lab is doing, as one small model: what is being compared, how the players are overlaid, and whether it is being
// presented. It decides which panels show and which layout a comparison sets up; the toolbar only draws it. Pure.
// (The Player page is not part of this: it is only the four quadrants and a drawer.)
import { COMPARE_LAYOUTS, type Layout } from './layouts'

export interface CompareInfo {
  id: Compare
  label: string
  /** One line for someone who does not know the terms. */
  hint: string
  adminOnly: boolean
}
export type Compare = 'transports' | 'deliveries' | 'formats' | 'network'

export const COMPARES: readonly CompareInfo[] = [
  { id: 'transports', label: 'Transports', hint: 'The same video over HTTP/1.1, HTTP/2 and HTTP/3', adminOnly: false },
  { id: 'deliveries', label: 'Deliveries', hint: 'The same video from the local server, S3 and the CDN', adminOnly: false },
  { id: 'formats', label: 'Formats', hint: 'Many small pieces (HLS, DASH) against one big file (MP4), as the connection gets worse', adminOnly: true },
  { id: 'network', label: 'Network conditions', hint: 'What a slow or lossy connection does to playback, live', adminOnly: true },
]

/** The overlay on each quadrant: plain words for someone who does not know streaming, the technical text, or none. */
export type StatsView = 'plain' | 'technical' | 'off'

export interface PlayerView {
  compare: Compare
  stats: StatsView
  /** For a room: bigger type, the controls out of the way, only what the audience needs to see. A display setting, not a mode. */
  present: boolean
}

export const DEFAULT_VIEW: PlayerView = { compare: 'transports', stats: 'technical', present: false }

/** The comparisons this person can choose: network control is for admins, as everything that shapes the machine is. */
export const availableCompares = ({ isAdmin }: { isAdmin: boolean }): readonly CompareInfo[] => COMPARES.filter((c) => isAdmin || !c.adminOnly)

export interface Panels {
  /** The telemetry summary and tables, and Save run: what a comparison produces. */
  telemetry: boolean
  /** The loader for a benchmark report the CLI wrote. */
  benchReport: boolean
  /** The live network controls. */
  network: boolean
  /** Per quadrant: adapt, or pin the best quality, so adaptive and fixed players can be compared. */
  pin: boolean
  /** Picking and running a scenario, with its captions and scorecard. */
  scenario: boolean
  /** The live strip of connection speed against picture quality. */
  timeline: boolean
  /** The check that the lab is ready (helper, Caddy, titles) before a scenario is run. */
  preflight: boolean
}

export function panelsFor(view: PlayerView, { isAdmin }: { isAdmin: boolean }): Panels {
  const none = { telemetry: false, benchReport: false, network: false, pin: false, scenario: false, timeline: false, preflight: false }
  // Formats is compared under a throttled network, so it has the same controls as Network conditions.
  const shaped = view.compare === 'network' || view.compare === 'formats'
  const network = shaped && isAdmin
  // Presenting keeps what the room watches (the scenario with its captions, the strip) and drops the instruments.
  if (view.present) return { ...none, scenario: network, timeline: network }
  return { telemetry: true, benchReport: !shaped, network, pin: true, scenario: network, timeline: network, preflight: network }
}

/** The layout a comparison sets up. */
export const layoutFor = (compare: Compare): Layout => COMPARE_LAYOUTS[compare]

// --- the address bar -------------------------------------------------------------------------------------------------------------
// /bench/?compare=network reopens a trial run as it was set up. Anything unrecognised is the default.

export function readView(search: string): PlayerView {
  const p = new URLSearchParams(search)
  const compare = COMPARES.find((c) => c.id === p.get('compare'))?.id ?? DEFAULT_VIEW.compare
  return { ...DEFAULT_VIEW, compare, present: p.get('present') === '1' }
}

/** `search` with the view's parts replaced, every other parameter kept. */
export function withView(search: string, view: PlayerView): string {
  const p = new URLSearchParams(search)
  p.delete('compare')
  p.delete('present')
  p.set('compare', view.compare)
  if (view.present) p.set('present', '1')
  return `?${p.toString()}`
}

/**
 * Benchmark used to be a mode of the Player page (`/?mode=benchmark&compare=network`). Where that address now belongs, or null when
 * `search` is an ordinary Player address.
 */
export function legacyBenchAddress(search: string): string | null {
  const p = new URLSearchParams(search)
  if (p.get('mode') !== 'benchmark') return null
  p.delete('mode')
  return `/bench/${p.toString() ? `?${p.toString()}` : ''}`
}
