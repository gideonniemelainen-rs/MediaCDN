import { describe, expect, it } from 'vitest'
import { adDelayMs } from './useAutoAds'

describe('adDelayMs', () => {
  it('is the interval, spread 20% either way', () => {
    expect(adDelayMs(120, () => 0)).toBe(96_000)
    expect(adDelayMs(120, () => 0.5)).toBe(120_000)
    expect(adDelayMs(120, () => 1)).toBe(144_000)
  })
})
