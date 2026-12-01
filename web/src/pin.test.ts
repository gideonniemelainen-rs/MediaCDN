import { describe, expect, it, vi } from 'vitest'
import { applyPin, topTrack } from './pin'

const t = (id: number, height: number | null, bandwidth: number) => ({ id, height, bandwidth })

describe('topTrack', () => {
  it('is the tallest, then the one with the most bandwidth, and nothing for no tracks', () => {
    expect(topTrack([t(1, 360, 500), t(2, 720, 1400), t(3, 720, 2000), t(4, 480, 900)])?.id).toBe(3)
    expect(topTrack([t(1, null, 100), t(2, 240, 50)])?.id).toBe(2)
    expect(topTrack([])).toBeUndefined()
  })
})

describe('applyPin', () => {
  const fake = (tracks = [t(1, 360, 500), t(2, 720, 1400)]) => ({ configure: vi.fn(), getVariantTracks: () => tracks, selectVariantTrack: vi.fn() })
  it('turns ABR off and selects the best track, dropping what is buffered', () => {
    const p = fake()
    applyPin(p, true)
    expect(p.configure).toHaveBeenCalledWith({ abr: { enabled: false } })
    expect(p.selectVariantTrack).toHaveBeenCalledWith(expect.objectContaining({ id: 2 }), true)
  })
  it('turns ABR back on when released, and selects nothing', () => {
    const p = fake()
    applyPin(p, false)
    expect(p.configure).toHaveBeenCalledWith({ abr: { enabled: true } })
    expect(p.selectVariantTrack).not.toHaveBeenCalled()
  })
  it('before a load there are no tracks: ABR is switched and nothing is selected', () => {
    const p = fake([])
    applyPin(p, true)
    expect(p.configure).toHaveBeenCalledWith({ abr: { enabled: false } })
    expect(p.selectVariantTrack).not.toHaveBeenCalled()
  })
})
