// Pinning a quadrant's quality: play the best the player is allowed and never adapt. Used to show what an adaptive player
// does by contrast with one that cannot step down, and as the fixed-rendition mode of a benchmark.

export interface TrackLike {
  id: number
  height: number | null
  bandwidth: number
}

/** The best track: the tallest, and among equals the one with the most bandwidth. Undefined when there are none. */
export function topTrack<T extends TrackLike>(tracks: readonly T[]): T | undefined {
  return tracks.reduce<T | undefined>((best, t) => {
    if (!best) return t
    const [h, bh] = [t.height ?? 0, best.height ?? 0]
    return h > bh || (h === bh && t.bandwidth > best.bandwidth) ? t : best
  }, undefined)
}

/** The part of a Shaka player pinning needs, so it can be tested without one. */
export interface PinnablePlayer {
  configure(config: { abr: { enabled: boolean } }): unknown
  getVariantTracks(): TrackLike[]
  selectVariantTrack(track: never, clearBuffer?: boolean): void
}

/**
 * Pins (ABR off, best track selected) or releases (ABR on). Before a stream is loaded there are no tracks, so it only sets whether
 * ABR runs; call it again after the load.
 */
export function applyPin(player: PinnablePlayer, pinned: boolean): void {
  player.configure({ abr: { enabled: !pinned } })
  if (!pinned) return
  const best = topTrack(player.getVariantTracks())
  if (best) player.selectVariantTrack(best as never, true)
}
