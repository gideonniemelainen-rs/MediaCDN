import { describe, expect, it } from 'vitest'
import { expandSchedule, isUnshaped, scheduleLengthSec, validateSchedule } from '@shared/net-profiles.ts'
import { SCENARIOS, captionAt, scenarioById, scenariosFor } from './scenarios'

describe.each(SCENARIOS)('scenario $id', (s) => {
  it('has a title, an intro and four quadrants', () => {
    expect(s.title.length).toBeGreaterThan(3)
    expect(s.intro.length).toBeGreaterThan(30)
    expect(s.slots).toHaveLength(4)
    expect(s.slots.every((q) => q.entry === 'bbb' && q.delivery === 'local')).toBe(true)
  })
  it('has a schedule the helper accepts, that never turns shaping off', () => {
    const checked = validateSchedule({ steps: s.steps })
    expect(checked.ok).toBe(true)
    if (!checked.ok) return
    const points = expandSchedule(checked.value)
    expect(points.ok).toBe(true)
    if (!points.ok) return
    expect(points.value.some((p) => isUnshaped(p.conditions))).toBe(false)
    expect(scheduleLengthSec(points.value)).toBeLessThan(s.durationSec)
  })
  it('has captions in time order, the first at the start, all inside the scenario', () => {
    expect(s.captions[0].atSec).toBe(0)
    expect(s.captions.map((c) => c.atSec)).toEqual([...s.captions.map((c) => c.atSec)].sort((a, b) => a - b))
    expect(s.captions.every((c) => c.atSec < s.durationSec && c.text.length > 20)).toBe(true)
  })
  it('puts a caption on every change of the network, so each is explained as it happens', () => {
    for (const step of s.steps.slice(1)) expect(s.captions.some((c) => Math.abs(c.atSec - step.atSec) <= 1)).toBe(true)
  })
})

describe('the scenarios together', () => {
  it('have distinct ids, found by id', () => {
    expect(new Set(SCENARIOS.map((s) => s.id)).size).toBe(SCENARIOS.length)
    expect(scenarioById('loss')?.title).toMatch(/loss/i)
    expect(scenarioById('nope')).toBeUndefined()
  })
  it('the adaptive-versus-pinned scenario pins exactly two of its four, one of each format', () => {
    const slots = scenarioById('worse')!.slots
    expect(slots.filter((q) => q.pinned).map((q) => q.format).sort()).toEqual(['dash', 'hls'])
    expect(slots.filter((q) => q.pinned === false).map((q) => q.format).sort()).toEqual(['dash', 'hls'])
  })
  it('the formats scenario plays one title in all four formats on one shared link', () => {
    const s = scenarioById('formats')!
    expect(s.compare).toBe('formats')
    expect(s.slots.map((q) => q.format)).toEqual(['hls', 'dash', 'mp4', 'mp4-moovlast'])
    expect(s.link).toBe('shared')
    expect(scenariosFor('formats').map((x) => x.id)).toEqual(['formats'])
    expect(scenariosFor('network').map((x) => x.id)).toEqual(['baseline', 'worse', 'loss'])
  })
  it('the loss scenario gives each lab port a link of its own and a plain reference quadrant', () => {
    const s = scenarioById('loss')!
    expect(s.link).toBe('own')
    expect(s.slots.map((q) => q.transport)).toEqual(['h1', 'h2', 'h3', null])
  })
  it('the dip leaves each of the four sharing players enough for the lowest rung and not for the top one', () => {
    // bbb's ladder: 360p at 0.93 Mbps, 720p at 2.93 Mbps. Below the first nobody can play; above the second nobody needs to adapt.
    for (const id of ['worse', 'formats']) {
      const dip = scenarioById(id)!.steps.find((st) => 'conditions' in st && st.conditions?.downKbps)!
      const share = (dip as { conditions: { downKbps: number } }).conditions.downKbps / 4
      expect(share, id).toBeGreaterThan(932 * 1.3)
      expect(share, id).toBeLessThan(2932)
    }
  })
  it('no caption claims an outcome for a protocol or a player', () => {
    const text = SCENARIOS.flatMap((s) => s.captions.map((c) => c.text)).join(' ').toLowerCase()
    for (const claim of ['wins', 'faster than', 'better than', 'freezes', 'will freeze', 'is best']) expect(text).not.toContain(claim)
  })
})

describe('captionAt', () => {
  const s = scenarioById('worse')!
  it('is the last caption that has started, and none before the first', () => {
    expect(captionAt(s, 0)?.atSec).toBe(0)
    expect(captionAt(s, 19.9)?.atSec).toBe(0)
    expect(captionAt(s, 20)?.atSec).toBe(20)
    expect(captionAt(s, 999)?.atSec).toBe(50)
    expect(captionAt(s, -1)).toBeNull()
  })
})
