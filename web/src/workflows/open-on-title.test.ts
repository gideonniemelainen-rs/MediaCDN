import { describe, expect, it } from 'vitest'
import { titleUrlForRun } from './open-on-title'

const run = (over: { status?: 'success' | 'failed' | 'running' | 'queued'; workflow?: string; dryRun?: boolean; params?: Record<string, unknown> } = {}) => ({
  status: over.status ?? 'success', meta: { workflow: over.workflow ?? 'bench', name: 'x', params: over.params ?? { slug: 'bbb' }, dryRun: over.dryRun ?? false },
})

describe('titleUrlForRun', () => {
  it('links a finished benchmark run to its Title\'s page', () => {
    expect(titleUrlForRun(run())).toBe('/titles/?id=bbb')
  })
  it('has no link for another workflow, an unfinished or failed run, or a dry run', () => {
    expect(titleUrlForRun(run({ workflow: 'package-title' }))).toBeNull()
    for (const status of ['running', 'queued', 'failed'] as const) expect(titleUrlForRun(run({ status }))).toBeNull()
    expect(titleUrlForRun(run({ dryRun: true }))).toBeNull()
  })
  it('has no link when the Title is not a safe id', () => {
    expect(titleUrlForRun(run({ params: { slug: '../x' } }))).toBeNull()
    expect(titleUrlForRun(run({ params: {} }))).toBeNull()
    expect(titleUrlForRun(run({ params: { slug: 42 } }))).toBeNull()
  })
})
