import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { StageDetails } from '../upload/StageDetails'
import type { Stage } from '../upload/types'
import { RunResult } from './RunResult'
import { classify, runFileUrl } from './result-shape'

const stage = (id: string, result: Stage['result'], over: Partial<Stage> = {}): Stage => ({
  id, label: id, needs: [], status: 'success', startedAt: 0, endedAt: 10, progress: null, summary: null, result, log: [], ...over,
})

describe('classify', () => {
  it('reads each workflow result by its shape', () => {
    expect(classify({ lines: ['a', 'b'] })).toEqual({ kind: 'lines', lines: ['a', 'b'] })
    expect(classify({ ok: true, checks: [{ name: 'x', ok: true }] })).toMatchObject({ kind: 'checks' })
    expect(classify({ height: 720, rungs: [{ height: 360, kbps: 800 }] })).toMatchObject({ kind: 'probe', height: 720 })
    expect(classify({ files: 5, size: '12M' })).toEqual({ kind: 'dry-run', files: 5, size: '12M' })
    expect(classify({ files: 5, size: null })).toEqual({ kind: 'dry-run', files: 5, size: null })
    expect(classify({ titles: 3 })).toEqual({ kind: 'titles', titles: 3 })
    expect(classify({ file: 'report.json', bytes: 40 })).toEqual({ kind: 'file', file: 'report.json', bytes: 40 })
    expect(classify({ something: 1 })).toEqual({ kind: 'json', value: { something: 1 } })
  })

  it('shows nothing for no result or a bare failure code, and drops the code from the rest', () => {
    expect(classify(null)).toBeNull()
    expect(classify({})).toBeNull()
    expect(classify({ code: 'E_NO_SOURCE' })).toBeNull()
    expect(classify({ code: 'E_X', something: 1 })).toEqual({ kind: 'json', value: { something: 1 } })
  })

  it('does not take a malformed result for a known one', () => {
    expect(classify({ lines: [1, 2] })).toMatchObject({ kind: 'json' })
    expect(classify({ files: 'many' })).toMatchObject({ kind: 'json' })
    expect(classify({ height: '720', rungs: [] })).toMatchObject({ kind: 'json' })
  })
})

describe('runFileUrl', () => {
  it('links a plain json file of a run, and nothing else', () => {
    expect(runFileUrl('1a2b3c4d', 'report.json')).toBe('/api/pipeline/runs/1a2b3c4d/files/report.json')
    for (const bad of ['../x.json', 'report.txt', 'a/b.json', '.hidden.json', 'REPORT.json', 'x.json?y']) expect(runFileUrl('1a2b3c4d', bad), bad).toBeNull()
    for (const bad of ['zzzzzzzz', '1a2b', '../x', '1A2B3C4D']) expect(runFileUrl(bad, 'report.json'), bad).toBeNull()
  })
})

describe('RunResult', () => {
  const html = (s: Stage) => renderToStaticMarkup(<>{RunResult({ stage: s, runId: '1a2b3c4d' })}</>)

  it('shows the benchmark comparison, escaped', () => {
    const out = html(stage('run', { lines: ['target   reqs', 'local <b>1</b>'] }))
    expect(out).toContain('aria-label="Comparison"')
    expect(out).toContain('local &lt;b&gt;1&lt;/b&gt;')
    expect(out).not.toContain('<b>')
  })

  it('shows a package run\'s probe as a source height and its rungs, not an upload\'s probe panel', () => {
    const out = html(stage('probe', { height: 720, rungs: [{ height: 360, kbps: 800 }, { height: 720, kbps: 2800 }] }))
    expect(out).toContain('720p')
    expect(out).toContain('2800 kbps')
    expect(out).not.toContain('Container')
  })

  it('shows verify checks, a dry run\'s files and size, and a link to the report the run wrote', () => {
    expect(html(stage('verify', { checks: [{ name: 'HLS master present', ok: true }, { name: 'Segments', ok: false, detail: 'missing 2' }] }))).toContain('missing 2')
    const dry = html(stage('dry-run', { files: 5, size: '12M' }))
    expect(dry).toContain('5')
    expect(dry).toContain('12M')
    expect(html(stage('report', { file: 'report.json', bytes: 40 }))).toContain('href="/api/pipeline/runs/1a2b3c4d/files/report.json"')
  })

  it('shows nothing for a failed stage that only has a code', () => {
    expect(html(stage('probe', { code: 'E_NO_SOURCE' }, { status: 'failed' }))).toBe('')
  })
})

describe('StageDetails', () => {
  const details = (s: Stage, result?: React.ReactNode) => renderToStaticMarkup(<StageDetails stage={s} now={100} result={result} />)

  it('keeps the upload panels for an upload stage: the package stage still shows its rungs table and packager', () => {
    const out = details(stage('package', { rungs: [{ height: 360, kbps: 800 }], bytes: 1000, packager: 'shaka' }))
    expect(out).toContain('Shaka Packager (CMAF)')
  })

  it('shows what a run passes instead, so a stage named like an upload stage is not drawn as one', () => {
    const s = stage('package', { rungs: [{ height: 360, kbps: 800 }], bytes: 1000, packager: 'shaka' })
    const out = details(s, <p>run panel</p>)
    expect(out).toContain('run panel')
    expect(out).not.toContain('Shaka Packager')
  })

  it('shows the summary, the failure code and the log either way', () => {
    const s = stage('probe', { code: 'E_NO_SOURCE' }, { status: 'failed', summary: 'no source', log: ['line one'] })
    const out = details(s, null)
    expect(out).toContain('E_NO_SOURCE')
    expect(out).toContain('no source')
    expect(out).toContain('line one')
  })
})
