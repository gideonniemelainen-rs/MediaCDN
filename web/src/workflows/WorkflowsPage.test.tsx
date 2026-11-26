import { WORKFLOWS, WORKFLOW_IDS } from '@shared/workflows.ts'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resetAuth, signIn } from '../auth/store'
import { initialText } from './form'
import type { ConfirmState } from './confirm'
import type { RunRow } from './api'
import WorkflowsPage, { ConfirmPanel, CopyButton, GuideView, RunHistory, WorkflowForm } from './WorkflowsPage'

afterEach(() => {
  resetAuth()
  vi.unstubAllGlobals()
})

const noop = () => {}
const form = (id: keyof typeof WORKFLOWS, over: Partial<Parameters<typeof WorkflowForm>[0]> = {}) =>
  renderToStaticMarkup(
    <WorkflowForm wf={WORKFLOWS[id]} text={initialText(WORKFLOWS[id])} errors={{}} onChange={noop} onSubmit={noop} busy={false} available startLabel="Run" message={null} {...over} />,
  )

describe('WorkflowForm', () => {
  it('draws a field for each parameter, and none for confirm', () => {
    const html = form('upload-s3')
    expect(html).toContain('for="upload-s3-slug"')
    expect(html).toContain('for="upload-s3-bucket"')
    expect(html).not.toContain('confirm')
    expect(html).toContain('<h1 id="upload-s3-title">Upload a title to S3</h1>')
  })

  it('marks what is required, prefills defaults, and takes its button label from the page', () => {
    const html = form('bench', { startLabel: 'Dry run' })
    expect(html).toContain('required')
    expect(html).toContain('value="bbb"')
    expect(html).toContain('>Dry run</button>')
  })

  it('shows an error under its field and keeps the button off while there is one', () => {
    const html = form('package-title', { errors: { id: 'must be a lowercase id' } })
    expect(html).toContain('must be a lowercase id')
    expect(html).toMatch(/<button type="submit" disabled="">/)
  })

  it('is off, with a reason, when the server cannot run the workflow', () => {
    const html = form('make-ads', { available: false })
    expect(html).toContain('This server cannot run this workflow')
    expect(html).toMatch(/<button type="submit" disabled="">/)
  })

  it('is off while a run is starting, and shows the message it is given', () => {
    expect(form('make-ads', { busy: true })).toMatch(/<button type="submit" disabled="">/)
    expect(form('make-ads', { message: { tone: 'bad', text: 'cannot confirm x: it was already used' } })).toContain('cannot confirm x: it was already used')
  })

  it('does not let a parameter value become markup', () => {
    const html = form('package-title', { text: { id: '"><script>alert(1)</script>', quick: 'false' }, message: { tone: 'bad', text: '<img src=x onerror=1>' } })
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<img')
  })
})

describe('GuideView', () => {
  it('shows every command of a guide, and says it is not run from here', () => {
    const html = renderToStaticMarkup(<GuideView wf={WORKFLOWS['shape-network']} />)
    expect(html).toContain('not run from here')
    for (const s of WORKFLOWS['shape-network'].guide ?? []) expect(html).toContain(s.command)
  })
})

describe('GuideView copy buttons', () => {
  it('gives every command a Copy button', () => {
    const html = renderToStaticMarkup(<GuideView wf={WORKFLOWS['shape-network']} />)
    expect(html.match(/>Copy<\/button>/g)).toHaveLength((WORKFLOWS['shape-network'].guide ?? []).length)
  })

  it('draws a Copy button that starts idle', () => {
    expect(renderToStaticMarkup(<CopyButton text="x" />)).toBe('<button type="button">Copy</button>')
  })
})

describe('ConfirmPanel', () => {
  const panel = (state: ConfirmState, over: { busy?: boolean; summary?: string | null } = {}) =>
    renderToStaticMarkup(<ConfirmPanel state={state} summary={over.summary === undefined ? 'would upload 5 files (12M) to s3://b/media/bbb/' : over.summary} busy={over.busy ?? false} onConfirm={noop} label="Confirm: upload a title to s3" />)

  it('offers the button only when the dry run can be confirmed, with the countdown and what it found', () => {
    const html = panel({ kind: 'ready', msLeft: 125_000 })
    expect(html).toContain('would upload 5 files (12M) to s3://b/media/bbb/')
    expect(html).toContain('2:05')
    expect(html).not.toMatch(/<button[^>]*disabled/)
    expect(html).toContain('Confirm: upload a title to s3')
  })

  it('turns the button off, with the reason, in every other state', () => {
    for (const kind of ['running', 'failed', 'edited', 'expired', 'spent'] as const) {
      const html = panel({ kind })
      expect(html, kind).toMatch(/<button[^>]*disabled/)
      expect(html, kind).toContain('class="notice"')
    }
    expect(panel({ kind: 'edited' })).toContain('no longer matches')
    expect(panel({ kind: 'expired' })).toContain('15 minutes')
  })

  it('is off while the confirmed run is starting, and shows no summary line when the dry run had none', () => {
    expect(panel({ kind: 'ready', msLeft: 1000 }, { busy: true })).toMatch(/<button[^>]*disabled/)
    expect(panel({ kind: 'ready', msLeft: 1000 }, { summary: null })).not.toContain('Dry run:')
  })

  it('does not let a dry run\'s summary become markup', () => {
    const html = panel({ kind: 'ready', msLeft: 1000 }, { summary: '<img src=x onerror=1>' })
    expect(html).not.toContain('<img')
  })
})

describe('RunHistory', () => {
  const NOW = Date.parse('2026-11-26T12:00:00Z')
  const row = (id: string, over: Partial<RunRow> = {}): RunRow => ({
    id, workflow: 'upload-s3', params: { slug: 'bbb', bucket: 'my-bucket' }, dryRun: true, status: 'success', createdAt: NOW - 5 * 60_000, endedAt: NOW, durationMs: 1500, errorCode: null, owner: 'admin', ...over,
  })
  const render = (over: Partial<Parameters<typeof RunHistory>[0]> = {}) =>
    renderToStaticMarkup(<RunHistory rows={[row('1a2b3c4d')]} status="ready" now={NOW} filter="" onFilter={noop} onOpen={noop} activeId={null} hasMore={false} onMore={noop} loadingMore={false} {...over} />)

  it('shows what ran, with what, by whom, how it went and how long ago', () => {
    const html = render()
    expect(html).toContain('Upload a title to S3')
    expect(html).toContain('dry run')
    expect(html).toContain('slug=bbb bucket=my-bucket')
    expect(html).toContain('admin')
    expect(html).toContain('5 min ago')
    expect(html).toContain('1.5 s')
    expect(html).toContain('class="chip success"')
  })

  it('shows a failed run\'s code, and marks the run on screen', () => {
    const html = render({ rows: [row('1a2b3c4d', { status: 'failed', errorCode: 'E_NO_SOURCE', dryRun: false })], activeId: '1a2b3c4d' })
    expect(html).toContain('E_NO_SOURCE')
    expect(html).toContain('aria-current="true"')
    expect(html).not.toContain('dry run')
  })

  it('says when there is nothing, is loading, or failed, and offers older runs only when there are some', () => {
    expect(render({ rows: [] })).toContain('Nothing has run yet')
    expect(render({ rows: [], status: 'loading' })).toContain('Loading…')
    expect(render({ status: 'error', error: 'HTTP 500' })).toContain('Could not load the history: HTTP 500')
    expect(render()).not.toContain('Older runs')
    expect(render({ hasMore: true })).toContain('Older runs')
    expect(render({ hasMore: true, loadingMore: true })).toMatch(/<button[^>]*disabled[^>]*>Loading…/)
  })

  it('cannot open a run of a workflow that no longer exists, and does not trust its fields as markup', () => {
    const html = render({ rows: [row('1a2b3c4d', { workflow: 'retired-<b>', params: { a: '<script>alert(1)</script>' } })] })
    expect(html).toMatch(/<button[^>]*disabled/)
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('<b>')
  })

  it('lets the list be narrowed to one workflow', () => {
    const html = render({ filter: 'bench' })
    expect(html).toContain('all workflows')
    expect(html).toMatch(/<option value="bench" selected="">/)
  })
})

describe('WorkflowsPage', () => {
  it('refuses a person who is not signed in as an admin, without listing anything', () => {
    const html = renderToStaticMarkup(<WorkflowsPage />)
    expect(html).toContain('Only an admin can run workflows')
    expect(html).not.toContain('Run from here')
    expect(html).toContain('href="/workflows/"')
  })

  it('lists the workflows to run and the guides to follow, for an admin', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ user: { id: 'u', username: 'admin', role: 'admin', mustChangePassword: false } }))))
    await signIn('admin', 'admin')
    const html = renderToStaticMarkup(<WorkflowsPage />)
    expect(html).toContain('Run from here')
    expect(html).toContain('Run yourself')
    for (const id of WORKFLOW_IDS) expect(html, id).toContain(WORKFLOWS[id].label)
    expect(html).toContain('aria-current="true"')
    // nothing is available until the server has said what it can run
    expect(html).toContain('This server cannot run this workflow')
  })

  it('refuses a signed-in user who is not an admin', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ user: { id: 'u', username: 'bob', role: 'user', mustChangePassword: false } }))))
    await signIn('bob', 'x')
    expect(renderToStaticMarkup(<WorkflowsPage />)).toContain('Only an admin')
  })
})
