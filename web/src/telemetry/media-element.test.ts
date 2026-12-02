import { describe, expect, it } from 'vitest'
import { attachMediaElementTelemetry } from './media-element'

const fake = (readyState = 0, videoHeight = 0) => Object.assign(new EventTarget(), { readyState, videoHeight, videoWidth: videoHeight * 16 / 9 }) as unknown as HTMLVideoElement
const fire = (v: HTMLVideoElement, type: string) => v.dispatchEvent(new Event(type))

describe('attachMediaElementTelemetry', () => {
  it('records the one quality once the metadata is there, marked as a fixed rendition', () => {
    const v = fake()
    const got: unknown[][] = []
    attachMediaElementTelemetry(v, (t, d) => got.push([t, d]))
    Object.assign(v, { videoHeight: 720, videoWidth: 1280 })
    fire(v, 'loadedmetadata')
    expect(got).toEqual([['variant-change', { width: 1280, height: 720, bandwidth: null, codecs: null, fixed: true }]])
  })
  it('records the quality at once if the metadata was there before it attached', () => {
    const got: string[] = []
    attachMediaElementTelemetry(fake(1, 720), (t) => got.push(t))
    expect(got).toEqual(['variant-change'])
  })
  it('turns waiting and playing into a stall, each once however often the element repeats itself', () => {
    const v = fake()
    const got: string[] = []
    attachMediaElementTelemetry(v, (t) => got.push(t))
    fire(v, 'playing') // nothing to end
    fire(v, 'waiting')
    fire(v, 'waiting')
    fire(v, 'playing')
    fire(v, 'playing')
    expect(got).toEqual(['buffering-start', 'buffering-end'])
  })
  it('stops listening when detached', () => {
    const v = fake()
    const got: string[] = []
    attachMediaElementTelemetry(v, (t) => got.push(t))()
    fire(v, 'waiting')
    expect(got).toEqual([])
  })
})
