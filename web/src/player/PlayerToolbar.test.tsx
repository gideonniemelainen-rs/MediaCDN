import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DEFAULT_VIEW, type PlayerView } from './mode'
import { PlayerToolbar } from './PlayerToolbar'

const draw = (view: PlayerView, over: { isAdmin?: boolean; adsEnabled?: boolean } = {}) =>
  renderToStaticMarkup(
    <PlayerToolbar view={view} isAdmin={over.isAdmin ?? true} uncapped={false} adsEnabled={over.adsEnabled ?? true} adBusy={false} onMode={() => {}} onCompare={() => {}} onStats={() => {}} onLayout={() => {}} onUncapped={() => {}} onTriggerAd={() => {}} onPresent={() => {}} />,
  )
const bench = (compare: PlayerView['compare']): PlayerView => ({ ...DEFAULT_VIEW, mode: 'benchmark', compare })

describe('PlayerToolbar', () => {
  it('playback offers layouts and ads, and no comparison', () => {
    const html = draw(DEFAULT_VIEW)
    expect(html).toContain('aria-label="Layout"')
    expect(html).toContain('4× same title')
    expect(html).toContain('Trigger ad')
    expect(html).not.toContain('aria-label="Compare"')
  })
  it('benchmark offers the comparisons, says what the chosen one is, and no layouts or ads', () => {
    const html = draw(bench('transports'))
    expect(html).toContain('aria-label="Compare"')
    expect(html).toContain('The same video over HTTP/1.1, HTTP/2 and HTTP/3')
    expect(html).not.toContain('aria-label="Layout"')
    expect(html).not.toContain('Trigger ad')
  })
  it('network conditions are a choice for admins only', () => {
    expect(draw(bench('transports'))).toContain('Network conditions')
    expect(draw(bench('transports'), { isAdmin: false })).not.toContain('Network conditions')
  })
  it('an address naming a comparison the person may not use shows one they may', () => {
    const html = draw(bench('network'), { isAdmin: false })
    expect(html).toContain('<option value="transports" selected="">Transports</option>')
  })
  it('offers Present, and while presenting shows only the way out', () => {
    expect(draw(DEFAULT_VIEW)).toContain('>Present<')
    const html = draw({ ...DEFAULT_VIEW, present: true })
    expect(html).toContain('Exit presenting (Esc)')
    expect(html).not.toContain('aria-label="Mode"')
    expect(html).not.toContain('>Present<')
  })
  it('no ad button when ads are off in the settings', () => {
    expect(draw(DEFAULT_VIEW, { adsEnabled: false })).not.toContain('Trigger ad')
  })
})
