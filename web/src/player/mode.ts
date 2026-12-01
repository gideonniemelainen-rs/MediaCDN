// What the Player page is doing, as one small model: Playback (watching) or Benchmark (comparing something), and in Benchmark what is
// being compared. It decides which panels show and which layout a comparison sets up; the toolbar only draws it. Pure.
import { COMPARE_LAYOUTS, type Layout } from './layouts'

export const MODES = ['playback', 'benchmark'] as const
export type Mode = (typeof MODES)[number]

export interface CompareInfo {
  id: Compare
  label: string
  /** One line for someone who does not know the terms. */
  hint: string
  adminOnly: boolean
}
export type Compare = 'transports' | 'deliveries' | 'network'

export const COMPARES: readonly CompareInfo[] = [
  { id: 'transports', label: 'Transports', hint: 'The same video over HTTP/1.1, HTTP/2 and HTTP/3', adminOnly: false },
  { id: 'deliveries', label: 'Deliveries', hint: 'The same video from the local server, S3 and the CDN', adminOnly: false },
  { id: 'network', label: 'Network conditions', hint: 'What a slow or lossy connection does to playback, live', adminOnly: true },
]

/** The overlay on each quadrant: plain words for someone who does not know streaming, the technical text, or none. */
export type StatsView = 'plain' | 'technical' | 'off'

export interface PlayerView {
  mode: Mode
  compare: Compare
  stats: StatsView
}

export const DEFAULT_VIEW: PlayerView = { mode: 'playback', compare: 'transports', stats: 'technical' }

/** The comparisons this person can choose: network control is for admins, as everything that shapes the machine is. */
export const availableCompares = ({ isAdmin }: { isAdmin: boolean }): readonly CompareInfo[] => COMPARES.filter((c) => isAdmin || !c.adminOnly)

export interface Panels {
  /** The telemetry summary and tables, and Save run: what a comparison produces. */
  telemetry: boolean
  /** The loader for a benchmark report the CLI wrote. */
  benchReport: boolean
  /** The live network controls. */
  network: boolean
  /** The trigger for an ad over a quadrant. */
  ads: boolean
  /** Per quadrant: adapt, or pin the best quality, so adaptive and fixed players can be compared. */
  pin: boolean
}

export function panelsFor(view: PlayerView, { isAdmin }: { isAdmin: boolean }): Panels {
  if (view.mode === 'playback') return { telemetry: false, benchReport: false, network: false, ads: true, pin: false }
  const network = view.compare === 'network'
  return { telemetry: true, benchReport: !network, network: network && isAdmin, ads: false, pin: true }
}

/** The layout a comparison sets up. */
export const layoutFor = (compare: Compare): Layout => COMPARE_LAYOUTS[compare]

// --- the address bar -------------------------------------------------------------------------------------------------------------
// ?mode=benchmark&compare=network reopens a trial run as it was set up. Anything unrecognised is the default, and the default is
// not written, so an ordinary Player address stays clean.

export function readView(search: string): PlayerView {
  const p = new URLSearchParams(search)
  const mode = MODES.find((m) => m === p.get('mode')) ?? DEFAULT_VIEW.mode
  const compare = COMPARES.find((c) => c.id === p.get('compare'))?.id ?? DEFAULT_VIEW.compare
  return { ...DEFAULT_VIEW, mode, compare }
}

/** `search` with the view's parts replaced, every other parameter kept. */
export function withView(search: string, view: PlayerView): string {
  const p = new URLSearchParams(search)
  p.delete('mode')
  p.delete('compare')
  if (view.mode !== DEFAULT_VIEW.mode) {
    p.set('mode', view.mode)
    p.set('compare', view.compare)
  }
  const text = p.toString()
  return text ? `?${text}` : ''
}
