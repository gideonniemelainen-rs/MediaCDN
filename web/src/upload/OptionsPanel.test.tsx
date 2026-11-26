import { DEFAULT_UPLOAD_OPTIONS, type UploadOptions } from '@shared/upload-options.ts'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { OptionsPanel } from './OptionsPanel'
import type { Capabilities } from './options'

const CAPS: Capabilities = { packagers: { ffmpeg: { available: true }, shaka: { available: true } }, canPublishToS3: true, s3: { available: true, bucket: 'my-bucket' } }
const noop = () => {}
/** The whole tag of the packager radio with this value (attribute order is React's, so tests read the tag, not a pattern). */
const radio = (html: string, value: string) => /<input[^>]*value="[^"]*"[^>]*>/g[Symbol.match](html)?.find((t) => t.includes(`value="${value}"`)) ?? ''
const render = (over: { options?: UploadOptions; caps?: Capabilities | null; name?: string } = {}) =>
  renderToStaticMarkup(<OptionsPanel file={{ name: over.name ?? 'clip.mov', size: 12_500_000 }} options={over.options ?? DEFAULT_UPLOAD_OPTIONS} onChange={noop} caps={over.caps === undefined ? CAPS : over.caps} onStart={noop} onCancel={noop} />)

describe('OptionsPanel', () => {
  it('shows the file, the three packaging choices with the current one checked, and what will happen', () => {
    const html = render({ options: { packager: 'shaka', publishToS3: false } })
    expect(html).toContain('clip.mov')
    expect(html).toContain('12.5 MB')
    expect(html).toContain('Shaka Packager, content-aware encoding')
    expect(html).toContain('ffmpeg, fixed ladder')
    expect(html).toContain('Use the Packaging setting')
    expect(radio(html, 'shaka')).toContain('checked')
    expect(radio(html, 'ffmpeg')).not.toContain('checked')
    expect(html).toContain('Packaged with Shaka Packager (content-aware ladder) and published to the local origin.')
  })

  it('has a Start that is on, and a Cancel', () => {
    const html = render()
    expect(html).toMatch(/<button type="button">Start<\/button>/)
    expect(html).toContain('>Cancel</button>')
  })

  it('switches Shaka off with the reason and tells the person if they had chosen it', () => {
    const caps = { ...CAPS, packagers: { ffmpeg: { available: true }, shaka: { available: false, reason: 'Docker was not found' } } }
    const html = render({ caps })
    expect(radio(html, 'shaka')).toContain('disabled')
    expect(radio(html, 'ffmpeg')).not.toContain('disabled')
    expect(html).toContain('Docker was not found')
    const chosen = render({ caps, options: { packager: 'shaka', publishToS3: false } })
    expect(chosen).toMatch(/<button type="button" disabled="">Start<\/button>/)
    expect(chosen).toContain('role="alert"')
  })

  it('offers S3 to an admin with the bucket and the promise of a confirm, and to nobody else', () => {
    const html = render()
    expect(html).toContain('Upload to S3')
    expect(html).toContain('Bucket my-bucket.')
    expect(html).toContain('asked to confirm')
    expect(render({ caps: { ...CAPS, canPublishToS3: false } })).not.toContain('Upload to S3')
    expect(render({ caps: null })).not.toContain('Upload to S3')
  })

  it('shows S3 switched off with why when the server is not set up for it', () => {
    const html = render({ caps: { ...CAPS, s3: { available: false, reason: 'no bucket is configured on the server (set S3_BUCKET)' } } })
    expect(html.match(/<input[^>]*type="checkbox"[^>]*>/)?.[0]).toContain('disabled')
    expect(html).toContain('set S3_BUCKET')
  })

  it('says in the summary when it will pause for a confirm', () => {
    expect(render({ options: { packager: 'default', publishToS3: true } })).toContain('paused for your Confirm')
  })

  it('does not let a file name become markup', () => {
    const html = render({ name: '<img src=x onerror=alert(1)>.mov' })
    expect(html).not.toContain('<img')
    expect(html).toContain('&lt;img')
  })
})
