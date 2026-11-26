import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { RetentionCard } from './TitleRetention'

const noop = () => {}
const base = { busy: false, message: null, confirming: null, onAsk: noop, onConfirm: noop, onCancel: noop }
const retention = { local: 9_000_000, source: 4_000_000, mezzanine: 1_000_000, total: 5_000_000 }

describe('RetentionCard', () => {
  it('lists what is kept and offers both removals', () => {
    const html = renderToStaticMarkup(<RetentionCard {...base} retention={retention} />)
    for (const text of ['Packaged files', '9.0 MB', 'Uploaded file', '4.0 MB', 'Normalised intermediate', '1.0 MB']) expect(html).toContain(text)
    expect(html).toContain('Let go of the uploaded file')
    expect(html).toContain('Remove the local Title')
    expect(html).not.toContain('Confirm removal')
  })
  it('asks first, saying what it costs, and offers to keep them', () => {
    const html = renderToStaticMarkup(<RetentionCard {...base} retention={retention} confirming="local" />)
    expect(html).toContain('Confirm removal')
    expect(html).toContain('stops playing')
    expect(html).toContain('Remove the local files')
    expect(html).toContain('Keep them')
    expect(html).not.toContain('Let go of the uploaded file')
  })
  it('has nothing to let go of when nothing is kept, or nothing is local', () => {
    const html = renderToStaticMarkup(<RetentionCard {...base} retention={{ local: 0, source: 0, mezzanine: 0, total: 0 }} />)
    expect(html.match(/disabled=""/g)).toHaveLength(2)
  })
  it('says what happened', () => {
    expect(renderToStaticMarkup(<RetentionCard {...base} retention={retention} message={{ tone: 'ok', text: 'Freed 5.0 MB.' }} />)).toContain('Freed 5.0 MB.')
    expect(renderToStaticMarkup(<RetentionCard {...base} retention={retention} message={{ tone: 'bad', text: 'wait for that job to end' }} />)).toContain('wait for that job to end')
  })
  it('cannot be clicked twice while it works', () => {
    expect(renderToStaticMarkup(<RetentionCard {...base} retention={retention} busy confirming="kept" />).match(/disabled=""/g)).toHaveLength(2)
  })
})
