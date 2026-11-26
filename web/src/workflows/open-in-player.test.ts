import { describe, expect, it } from 'vitest'
import { playerUrlForRun } from './open-in-player'

const run = (over: { id?: string; status?: 'success' | 'failed' | 'running' | 'queued'; workflow?: string } = {}) => ({
  id: over.id ?? '1a2b3c4d', status: over.status ?? 'success', meta: { workflow: over.workflow ?? 'bench', name: 'x', params: {}, dryRun: false },
})

describe('playerUrlForRun', () => {
  it('links a finished benchmark run to the Player, by its id', () => {
    expect(playerUrlForRun(run())).toBe('/?bench=1a2b3c4d')
  })

  it('has nothing for a run that is not a finished benchmark', () => {
    expect(playerUrlForRun(run({ workflow: 'package-title' }))).toBeNull()
    for (const status of ['running', 'queued', 'failed'] as const) expect(playerUrlForRun(run({ status }))).toBeNull()
  })

  it('has nothing for an id that is not one the server makes', () => {
    expect(playerUrlForRun(run({ id: '../x' }))).toBeNull()
    expect(playerUrlForRun(run({ id: '1a2b3c4d&delivery=local' }))).toBeNull()
  })
})
