import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PROFILES } from '@shared/net-profiles.ts'
import type { HelperStatus } from './api'
import { NetworkView, type ViewState } from './NetworkPanel'
import { slidersFromConditions } from './sliders'

const threeG = PROFILES.find((p) => p.id === '3g')!
const status = (over: Partial<HelperStatus> = {}): HelperStatus => ({
  active: true, conditions: threeG, profile: '3g', link: 'shared', appliedAt: 1, schedule: null, deadManMs: 900_000, deadManExpiresAt: 1_000 + 900_000, deadManFiredAt: null,
  readback: { pipes: 2, rules: 2, mtu: 1500, failures: [] }, ...over,
})
const draw = (state: ViewState | null, message?: string, link: 'shared' | 'own' = 'shared') =>
  renderToStaticMarkup(<NetworkView state={state} message={message} sliders={slidersFromConditions(threeG)} link={link} busy={false} now={1_000} onSliders={() => {}} onProfile={() => {}} onLink={() => {}} onOff={() => {}} />)

describe('NetworkView', () => {
  it('says what is applied, with the safety timer, and marks the active profile', () => {
    const html = draw({ kind: 'ready', status: status() })
    expect(html).toContain('Shaping the lab ports: 3g')
    expect(html).toContain('turns itself off 15 min after this page is closed')
    expect(html).toMatch(/aria-pressed="true"[^>]*>3G</)
    expect(html).toContain('Turn shaping off')
  })
  it('shows the sliders at the conditions given, in the units a person says', () => {
    const html = draw({ kind: 'ready', status: status() })
    expect(html).toContain('150 ms')
    expect(html).toContain('1.0 %')
    expect(html).toContain('1.6 Mbps')
    expect(html).toContain('768 kbps')
  })
  it('idle: off is pressed and there is nothing to turn off', () => {
    const html = draw({ kind: 'ready', status: status({ active: false, profile: null, deadManExpiresAt: null }) })
    expect(html).toContain('Not shaping')
    expect(html).toMatch(/aria-pressed="true"[^>]*>Off</)
    expect(html).not.toContain('Turn shaping off')
  })
  it('reports what the system would not say, instead of hiding it', () => {
    expect(draw({ kind: 'ready', status: status({ readback: { pipes: null, rules: 2, mtu: 1500, failures: [{ what: 'list the pipes', message: 'x' }] } }) })).toContain('list the pipes')
  })
  it('while a scenario runs, the controls are locked, follow it, and stopping is still possible', () => {
    const html = draw({ kind: 'ready', status: status({ schedule: { state: 'running', startedAt: 1, changes: 3, error: null } }) })
    expect(html).toContain('Driven by the running scenario')
    expect((html.match(/type="range"[^>]*disabled/g) ?? []).length).toBe(4)
    expect(html).toContain('Stop the scenario and turn shaping off')
    expect(html).toContain('150 ms')
  })
  it('a finished schedule does not lock anything', () => {
    const html = draw({ kind: 'ready', status: status({ schedule: { state: 'done', startedAt: 1, changes: 3, error: null } }) })
    expect(html).not.toContain('Driven by')
    expect(html).not.toMatch(/type="range"[^>]*disabled/)
  })
  it('says which link mode is in use', () => {
    expect(draw({ kind: 'ready', status: status() })).toMatch(/aria-pressed="true"[^>]*>One shared link</)
    expect(draw({ kind: 'ready', status: status({ link: 'own' }) }, undefined, 'own')).toMatch(/aria-pressed="true"[^>]*>A link per port</)
  })
  it('a refusal is a message above the controls, which stay', () => {
    const html = draw({ kind: 'ready', status: status() }, 'rttMs must be 0–2000')
    expect(html).toContain('rttMs must be 0–2000')
    expect(html).toContain('type="range"')
  })
  it('a helper that is down shows the command to start it, and no sliders', () => {
    const html = draw({ kind: 'down', reason: 'the network helper has not been started', start: 'sudo node tools/shaperd.mjs' })
    expect(html).toContain('sudo node tools/shaperd.mjs')
    expect(html).not.toContain('type="range"')
  })
  it('loading, forbidden and unreachable are their own messages', () => {
    expect(draw(null)).toContain('Checking')
    expect(draw({ kind: 'forbidden' })).toContain('Only an admin')
    expect(draw({ kind: 'unreachable' })).toContain('Could not reach')
  })
})
