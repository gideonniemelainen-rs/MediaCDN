// The quadrant layouts the Player can set up in one go. Pure data: a layout names, per quadrant, a title entry, optionally the
// delivery and the transport; the Player resolves each against what the deliveries actually offer.
import type { Format } from '../catalog'
import type { Delivery, Transport } from '../deliveries'

export interface LayoutSlot {
  /** A title group ('bbb') or 'live'; resolved to whichever variant the quadrant's delivery offers. */
  entry: string
  /** A slot without a delivery keeps the one it already has. */
  delivery?: Delivery
  /** Only meaningful for the local origin; a slot without one keeps its own. */
  transport?: Transport | null
  /** Which format of the title: its HLS, DASH or MP4 stream. Without one, whichever the delivery offers first. */
  format?: Format
  /** Play the best quality allowed and never adapt. Without it the quadrant keeps its own setting. */
  pinned?: boolean
}

export interface Layout {
  id: string
  label: string
  slots: LayoutSlot[]
  /** The point is to compare quadrants, so the 360p cap on unfocused ones is lifted and they play at equal quality. */
  comparing: boolean
}

const same = (entry: string, delivery?: Delivery): LayoutSlot[] => Array.from({ length: 4 }, () => ({ entry, delivery }))

/** For watching: what the quadrants show, not a comparison of them. */
export const PLAYBACK_LAYOUTS: readonly Layout[] = [
  { id: 'same', label: '4× same title', slots: same('bbb'), comparing: false },
  // Live is only simulated by the local origin.
  { id: 'mixed', label: 'Mixed VOD + live', slots: ['llamigos', 'agent-327', 'bbb', 'live'].map((entry) => ({ entry, delivery: 'local' as const })), comparing: false },
]

/** One title over the lab's h1, h2 and h3 listeners, and the plain local origin for reference. */
export const TRANSPORT_SLOTS: LayoutSlot[] = (['h1', 'h2', 'h3', null] as const).map((transport) => ({ entry: 'bbb', delivery: 'local' as const, transport }))

export const COMPARE_LAYOUTS = {
  transports: { id: 'transports', label: 'Compare transports', slots: TRANSPORT_SLOTS, comparing: true },
  // One title, four ways of getting it.
  deliveries: { id: 'deliveries', label: 'Compare deliveries', slots: (['local', 's3-near', 's3-far', 'cdn-s3'] as const).map((delivery) => ({ entry: 'bbb', delivery })), comparing: true },
  // The lab's listeners are what the network conditions shape, so that is the layout to see them on.
  // One title in every format it is packaged in: two that adapt, and the same file twice that cannot (only the moov box's place differs).
  formats: { id: 'formats', label: 'Compare formats', slots: (['hls', 'dash', 'mp4', 'mp4-moovlast'] as const).map((format) => ({ entry: 'bbb', delivery: 'local' as const, transport: 'h2' as const, format })), comparing: true },
  network: { id: 'network', label: 'Network conditions', slots: TRANSPORT_SLOTS, comparing: true },
} as const satisfies Record<string, Layout>
