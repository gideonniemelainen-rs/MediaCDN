import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BenchPanel } from './BenchPanel'

describe('BenchPanel', () => {
  it('waits for a file, as it always did', () => {
    const html = renderToStaticMarkup(<BenchPanel />)
    expect(html).toContain('Delivery benchmark')
    expect(html).toContain('type="file"')
    expect(html).toContain('bench/report.json')
  })
})
