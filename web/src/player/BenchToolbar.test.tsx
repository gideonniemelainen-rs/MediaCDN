import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BenchToolbar } from './BenchToolbar'
import { DEFAULT_VIEW, type PlayerView } from './mode'

const draw = (view: PlayerView, over: { isAdmin?: boolean } = {}) =>
  renderToStaticMarkup(<BenchToolbar view={view} isAdmin={over.isAdmin ?? true} uncapped={false} onCompare={() => {}} onStats={() => {}} onUncapped={() => {}} onPresent={() => {}} />)
const view = (compare: PlayerView['compare']): PlayerView => ({ ...DEFAULT_VIEW, compare })

describe('BenchToolbar', () => {
  it('offers the comparisons and says what the chosen one is; it has no mode, layout or ad controls', () => {
    const html = draw(view('transports'))
    expect(html).toContain('aria-label="Compare"')
    expect(html).toContain('The same video over HTTP/1.1, HTTP/2 and HTTP/3')
    for (const gone of ['aria-label="Mode"', 'aria-label="Layout"', 'Trigger ad']) expect(html).not.toContain(gone)
  })
  it('formats and network conditions are a choice for admins only', () => {
    for (const label of ['Network conditions', 'Formats']) {
      expect(draw(view('transports'))).toContain(label)
      expect(draw(view('transports'), { isAdmin: false })).not.toContain(label)
    }
  })
  it('an address naming a comparison the person may not use shows one they may', () => {
    expect(draw(view('network'), { isAdmin: false })).toContain('<option value="transports" selected="">Transports</option>')
  })
  it('offers Present, and while presenting shows only the way out', () => {
    expect(draw(DEFAULT_VIEW)).toContain('>Present<')
    const html = draw({ ...DEFAULT_VIEW, present: true })
    expect(html).toContain('Exit presenting (Esc)')
    expect(html).not.toContain('aria-label="Compare"')
    expect(html).not.toContain('>Present<')
  })
})
