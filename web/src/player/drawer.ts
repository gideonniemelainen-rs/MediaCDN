// What the Player page's drawer lists: every source, and under it the titles that source offers, each with a button per format.
// Pure: the catalogue and the settings are passed in, so it is tested without either.
import { formatOf, type Format, type Stream } from '../catalog'
import type { Delivery } from '../deliveries'

export interface DrawerOption {
  streamId: string
  /** "HLS", "DASH", "MP4", "MP4 moov last", "Live". */
  label: string
}
export interface DrawerTitle {
  group: string
  name: string
  options: DrawerOption[]
}
export interface DrawerSource {
  delivery: Delivery
  label: string
  titles: DrawerTitle[]
}

const FORMAT_CHIP: Record<Format, string> = { hls: 'HLS', dash: 'DASH', mp4: 'MP4', 'mp4-moovlast': 'MP4 moov last' }

export const optionLabel = (stream: Stream, delivery: Delivery): string => (stream.kind === 'LIVE' ? 'Live' : FORMAT_CHIP[formatOf(stream, delivery) ?? 'hls'])

/**
 * A title's name from its streams: "Big Buck Bunny (HLS)" and "(DASH)" are one title. A lone stream loses only a format in brackets, since
 * its button says that, and keeps any other ("Big Buck Bunny (Akamai DASH ladder)" is a different video from the Blender one).
 */
const nameOf = (streams: Stream[]): string =>
  streams.length === 1 ? streams[0].title.replace(/\s*\((HLS|DASH)\)\s*$/, '') : streams[0].title.replace(/\s*\([^)]*\)\s*$/, '')

export function buildDrawer({ deliveries, streamsOf, labelOf }: {
  /** The sources to list, in order, already without the disabled ones. */
  deliveries: readonly Delivery[]
  streamsOf: (delivery: Delivery) => Stream[]
  labelOf: (delivery: Delivery) => string
}): DrawerSource[] {
  return deliveries.map((delivery) => {
    const groups = new Map<string, Stream[]>()
    for (const s of streamsOf(delivery)) groups.set(s.group, [...(groups.get(s.group) ?? []), s])
    const titles = [...groups].map(([group, streams]) => ({
      group,
      name: nameOf(streams.filter((s) => s.kind === 'VOD').length ? streams.filter((s) => s.kind === 'VOD') : streams),
      options: streams.map((s) => ({ streamId: s.id, label: optionLabel(s, delivery) })),
    }))
    return { delivery, label: labelOf(delivery), titles }
  })
}
