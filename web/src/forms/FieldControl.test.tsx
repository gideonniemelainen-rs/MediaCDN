import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FieldControl } from './FieldControl'

const noop = () => {}
const render = (props: Partial<Parameters<typeof FieldControl>[0]> & Pick<Parameters<typeof FieldControl>[0], 'type'>) =>
  renderToStaticMarkup(<FieldControl id="f1" label="Label" value="" onChange={noop} {...props} />)

describe('FieldControl', () => {
  it('ties the label, help and error to the input for assistive technology', () => {
    const html = render({ type: { kind: 'url' }, help: 'Where it lives.', error: 'must be a URL', value: 'x' })
    expect(html).toContain('<label class="field-label" for="f1">Label</label>')
    expect(html).toContain('id="f1"')
    expect(html).toContain('aria-describedby="f1-help f1-error"')
    expect(html).toContain('aria-invalid="true"')
    expect(html).toMatch(/<p class="field-error" id="f1-error" role="alert">must be a URL<\/p>/)
    expect(html).toContain('Where it lives.')
  })

  it('has no error markup, and does not say invalid, when there is no error', () => {
    const html = render({ type: { kind: 'url' } })
    expect(html).not.toContain('field-error')
    expect(html).not.toContain('aria-invalid')
    expect(html).not.toContain('aria-describedby')
  })

  it('draws a checkbox for a required boolean and a Default / On / Off choice for an optional one', () => {
    expect(render({ type: { kind: 'boolean' }, value: 'true' })).toMatch(/<input[^>]*type="checkbox"[^>]*checked/)
    expect(render({ type: { kind: 'boolean' }, value: 'false' })).not.toContain('checked')
    const opt = render({ type: { kind: 'boolean' }, value: 'false', allowUnset: true })
    expect(opt).toContain('<select')
    expect(opt).toMatch(/<option value="">Default<\/option>/)
    expect(opt).toMatch(/<option value="false" selected="">Off<\/option>/)
  })

  it('draws an enum as a select, with a Default entry only when blank is allowed', () => {
    const type = { kind: 'enum', values: ['ffmpeg', 'shaka'] } as const
    expect(render({ type, value: 'shaka' })).toMatch(/<option value="shaka" selected="">shaka<\/option>/)
    expect(render({ type, value: 'shaka' })).not.toContain('Default')
    expect(render({ type, value: '', allowUnset: true })).toContain('>Default</option>')
    expect(render({ type, value: '' })).toContain('Choose…')
  })

  it('draws a number with its bounds, a list as a textarea, and text with its placeholder', () => {
    const n = render({ type: { kind: 'int', min: 2, max: 30 }, value: '5' })
    expect(n).toContain('type="number"')
    expect(n).toContain('min="2"')
    expect(n).toContain('max="30"')
    const l = render({ type: { kind: 'list', item: { kind: 'target' }, min: 1, max: 4 }, value: 'a=http://x\nb=http://y' })
    expect(l).toContain('<textarea')
    expect(l).toContain('a=http://x')
    expect(render({ type: { kind: 'url' }, placeholder: 'http://localhost:8788' })).toContain('placeholder="http://localhost:8788"')
  })

  it('escapes what it is given: a value or a message cannot become markup', () => {
    const html = render({ type: { kind: 'url' }, value: '"><script>alert(1)</script>', error: '<img src=x onerror=alert(1)>', help: '<b>x</b>' })
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<b>')
    expect(html).toContain('&lt;img')
  })

  it('can be disabled', () => {
    expect(render({ type: { kind: 'url' }, disabled: true })).toContain('disabled')
  })
})
