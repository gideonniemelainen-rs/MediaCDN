import { GROUPS, GROUP_NAMES } from '@shared/settings.ts'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resetAuth } from '../auth/store'
import SettingsPage, { GroupCard } from './SettingsPage'
import { applySettings, loadSettings, resetSettings } from './store'

afterEach(() => {
  resetSettings()
  resetAuth()
})

describe('GroupCard', () => {
  it('draws every field of the group with its label, help and a Default badge when nothing is overridden', () => {
    for (const g of GROUP_NAMES) {
      const html = renderToStaticMarkup(<GroupCard group={g} canEdit />)
      expect(html).toContain(GROUPS[g].label)
      for (const f of GROUPS[g].fields) {
        expect(html, `${g}.${f.key}`).toContain(`for="${g}-${f.key}"`)
        expect(html).toContain(f.help.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#x27;'))
      }
      expect(html).not.toContain('Overridden')
      expect(html).not.toContain('Reset')
    }
  })

  it('shows an override with its value, an Overridden badge and a Reset that names the field', () => {
    applySettings({ revision: 4, overrides: { origin: { liveWindow: 9, liveEnabled: false } }, revisions: { origin: 4 } })
    const html = renderToStaticMarkup(<GroupCard group="origin" canEdit />)
    expect(html.match(/Overridden/g)).toHaveLength(2)
    expect(html).toContain('value="9"')
    expect(html).toMatch(/<option value="false" selected="">Off<\/option>/)
    expect(html).toContain('aria-label="Reset Live window (segments) to the default"')
  })

  it('has Save and Discard for an admin, both disabled until something is edited', () => {
    const html = renderToStaticMarkup(<GroupCard group="origin" canEdit />)
    expect(html).toMatch(/<button type="button" disabled="">Save<\/button>/)
    expect(html).toMatch(/<button type="button" disabled="">Discard<\/button>/)
  })

  it('is read-only for anyone else: no Save, no Reset, controls disabled', () => {
    applySettings({ revision: 4, overrides: { origin: { liveWindow: 9 } }, revisions: { origin: 4 } })
    const html = renderToStaticMarkup(<GroupCard group="origin" canEdit={false} />)
    expect(html).not.toContain('Save')
    expect(html).not.toContain('Reset')
    expect(html).toContain('Overridden')
    expect(html.match(/<(?:input|select)[^>]*disabled/g)?.length).toBe(2)
  })

  it('hints at the build default of a delivery\'s base URL', () => {
    const html = renderToStaticMarkup(<GroupCard group="deliveries" canEdit />)
    expect(html).toContain('placeholder="Default: http://localhost:8788"')
  })

  it('does not let a stored value become markup', () => {
    applySettings({ revision: 1, overrides: { deliveries: { 's3-near.base': 'https://x.example/"><script>alert(1)</script>' } }, revisions: { deliveries: 1 } })
    // not a valid URL, so it is dropped on the way in (parseSettings); even if it were kept, the control escapes it
    expect(renderToStaticMarkup(<GroupCard group="deliveries" canEdit />)).not.toContain('<script>')
  })
})

describe('SettingsPage', () => {
  it('shows every group, and tells a person who is not an admin that they are read-only', () => {
    const html = renderToStaticMarkup(<SettingsPage />)
    for (const g of GROUP_NAMES) expect(html).toContain(GROUPS[g].label)
    expect(html).toContain('Only an admin can change settings')
    expect(html).toContain('href="/settings/"')
  })

  it('says so when the server did not answer', async () => {
    await loadSettings(vi.fn(async () => { throw new TypeError('down') }))
    expect(renderToStaticMarkup(<SettingsPage />)).toContain('did not answer')
  })
})
