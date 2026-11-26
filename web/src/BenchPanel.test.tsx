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

  it('still offers the file picker when it was opened for a run (the report loads after it mounts)', () => {
    const html = renderToStaticMarkup(<BenchPanel runId="1a2b3c4d" />)
    expect(html).toContain('type="file"')
  })
})
