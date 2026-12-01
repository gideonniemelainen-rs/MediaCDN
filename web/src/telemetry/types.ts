import type { Delivery } from '../deliveries'

export type EventType =
  | 'load-start'
  | 'first-frame'
  | 'buffering-start'
  | 'buffering-end'
  | 'variant-change'
  | 'error'
  | 'sample'
  | 'request'
  | 'abr-cap'
  | 'net-change'

/** A network-change event is about no quadrant: it has this slot, an empty stream id and the local delivery. */
export const NETWORK_SLOT = -1

export interface TelemetryEvent {
  /** performance.now() timestamp in ms. */
  t: number
  slot: number
  streamId: string
  delivery: Delivery
  type: EventType
  data: Record<string, unknown>
}
