import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { PreflightView } from './Preflight'
import type { Readiness } from './readiness'

const draw = (readiness: Readiness | null, message: string | null = null) => renderToStaticMarkup(<PreflightView readiness={readiness} message={message} onRecheck={() => {}} />)

describe('PreflightView', () => {
  const failing: Readiness = {
    ready: false,
    checks: [
      { id: 'helper', label: 'Network helper', state: 'ok', detail: 'running' },
      { id: 'shaping', label: 'Shaping is off', state: 'warn', detail: 'it is on now' },
      { id: 'lab', label: 'Lab listeners (Caddy)', state: 'fail', detail: 'nothing listening on 8442', fix: 'caddy run --config infra/local/Caddyfile --adapter caddyfile' },
    ],
  }
  it('says Not ready, lists every check with its mark, and the command next to a failure', () => {
    const html = draw(failing)
    expect(html).toContain('Not ready')
    expect(html).toContain('class="check ok"')
    expect(html).toContain('class="check warn"')
    expect(html).toContain('class="check fail"')
    expect(html).toContain('<code>caddy run --config infra/local/Caddyfile --adapter caddyfile</code>')
  })
  it('says Ready when nothing failed, and has no command to run', () => {
    const html = draw({ ready: true, checks: [{ id: 'lab', label: 'Lab listeners (Caddy)', state: 'ok', detail: 'listening on 8441, 8442, 8443' }] })
    expect(html).toContain('>Ready<')
    expect(html).not.toContain('<code>')
  })
  it('shows a message while checking or when it cannot, with no verdict', () => {
    const html = draw(null, 'Checking…')
    expect(html).toContain('Checking…')
    expect(html).not.toContain('Not ready')
  })
  it('always says what cannot be checked: the browser flags for HTTP/3', () => {
    expect(draw(null)).toContain('chrome-lab.sh')
  })
})
