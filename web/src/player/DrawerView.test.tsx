import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DrawerView } from './DrawerView'
import type { DrawerSource } from './drawer'

const sources: DrawerSource[] = [
  { delivery: 'local', label: 'Origin (local)', titles: [{ group: 'bbb', name: 'Big Buck Bunny', options: [{ streamId: 'bbb-hls', label: 'HLS' }, { streamId: 'bbb-dash', label: 'DASH' }] }] },
  { delivery: 's3-near', label: 'S3 near', titles: [] },
]
const status = (d: string) => (d === 's3-near' ? ({ state: 'error', message: 'no base URL configured' } as const) : ({ state: 'ready', count: 1 } as const))
const draw = (over: Partial<Parameters<typeof DrawerView>[0]> = {}) =>
  renderToStaticMarkup(<DrawerView sources={sources} statusOf={status} playing={{ delivery: 'local', streamId: 'bbb-dash' }} open onToggle={() => {}} onPlay={() => {}} onReload={() => {}} {...over} />)

describe('DrawerView', () => {
  it('lists each source with its titles and a button per format, the one playing pressed', () => {
    const html = draw()
    expect(html).toContain('Origin (local)')
    expect(html).toContain('Big Buck Bunny')
    expect(html).toContain('<button type="button" aria-pressed="false">HLS</button>')
    expect(html).toContain('<button type="button" aria-pressed="true">DASH</button>')
    expect(html).toContain('Reload titles')
  })
  it('says why a source has nothing, in its own section', () => {
    expect(draw()).toContain('no base URL configured')
  })
  it('collapsed is only a way to open it again', () => {
    const html = draw({ open: false })
    expect(html).toContain('drawer closed')
    expect(html).toContain('aria-expanded="false"')
    expect(html).not.toContain('Big Buck Bunny')
  })
  it('shows a quiet message at the foot, such as an ad that could not load', () => {
    expect(draw({ message: 'ad: no inventory' })).toContain('ad: no inventory')
    expect(draw()).not.toContain('drawer-foot')
  })
})
