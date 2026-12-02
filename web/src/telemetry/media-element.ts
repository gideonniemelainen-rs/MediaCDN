// Telemetry for a single-file MP4, which Shaka plays in its `src=` mode: the networking engine is not used there, and Chrome's
// Resource Timing does not reliably list a media element's range requests, so what the player did is read from the element itself.
// It records what the segmented players report: the one quality it has (a fixed rendition), and every stall as a start and an end.
type Rec = (type: 'variant-change' | 'buffering-start' | 'buffering-end', data?: Record<string, unknown>) => void

/** Listens to the element and records into `rec`; returns the function that stops. */
export function attachMediaElementTelemetry(video: HTMLVideoElement, rec: Rec): () => void {
  let buffering = false
  const start = () => {
    if (buffering) return
    buffering = true
    rec('buffering-start')
  }
  const end = () => {
    if (!buffering) return
    buffering = false
    rec('buffering-end')
  }
  // `waiting` is the element running out of data; `playing` is it carrying on. `seeking` into an unbuffered place also waits.
  const onMetadata = () => {
    if (video.videoHeight > 0) rec('variant-change', { width: video.videoWidth, height: video.videoHeight, bandwidth: null, codecs: null, fixed: true })
  }
  video.addEventListener('waiting', start)
  video.addEventListener('playing', end)
  video.addEventListener('loadedmetadata', onMetadata)
  if (video.readyState >= 1) onMetadata() // metadata may already be there when attached
  return () => {
    video.removeEventListener('waiting', start)
    video.removeEventListener('playing', end)
    video.removeEventListener('loadedmetadata', onMetadata)
  }
}
