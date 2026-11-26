// Initial state requested through the URL, e.g. /?delivery=local&stream=ugc-demo-hls, which is how
// the upload page opens a freshly published title in the player. Pure.
import { isSafeId } from '@shared/title-layout.ts'
import { DELIVERIES, type Delivery } from './deliveries'

export interface Launch {
  delivery?: Delivery
  stream?: string
  /** A benchmark run whose saved report the benchmark panel should show (the Workflows page's "Open in Player"). */
  bench?: string
}

export function readLaunch(search: string): Launch {
  const params = new URLSearchParams(search)
  const delivery = DELIVERIES.find((d) => d === params.get('delivery'))
  const stream = params.get('stream') ?? ''
  const bench = params.get('bench') ?? ''
  return { ...(delivery && { delivery }), ...(isSafeId(stream) && { stream }), ...(/^[0-9a-f]{8}$/.test(bench) && { bench }) }
}
