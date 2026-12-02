import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SCENARIOS, scenarioById } from './scenarios'
import { ScenarioView, whyNot, type Phase } from './ScenarioRunner'

const draw = (phase: Phase, over: { id?: string; message?: string | null; rows?: { slot: number; label: string; sentences: string[] }[] } = {}) =>
  renderToStaticMarkup(
    <ScenarioView scenarios={SCENARIOS.filter((s) => s.compare === (scenarioById(over.id ?? 'worse')!.compare))} scenario={scenarioById(over.id ?? 'worse')!} phase={phase} rows={over.rows ?? []} message={over.message ?? null} onSelect={() => {}} onStart={() => {}} onReset={() => {}} />,
  )

describe('ScenarioView', () => {
  it('idle: offers every scenario, explains the chosen one, and can start but not reset', () => {
    const html = draw({ kind: 'idle' })
    for (const s of SCENARIOS.filter((q) => q.compare === 'network')) expect(html).toContain(s.title)
    expect(html).not.toContain(scenarioById('formats')!.title)
    expect(html).toContain('Two adapt to it; two are forced')
    expect(html).toMatch(/<button type="button">Start<\/button>/)
    expect(html).toMatch(/<button type="button" disabled="">Reset<\/button>/)
  })
  it('running: shows the caption in force and the time, and cannot start again or change scenario', () => {
    const html = draw({ kind: 'running', elapsedSec: 25 })
    expect(html).toContain('The connection just got much slower')
    expect(html).toContain('0:25 of 1:20')
    expect(html).toMatch(/<button type="button" disabled="">Start<\/button>/)
    expect(html).toContain('aria-valuenow="25"')
  })
  it('running before the first caption shows the intro rather than nothing', () => {
    expect(draw({ kind: 'running', elapsedSec: 0 })).toContain('Top two: adaptive players')
  })
  it('done: the scorecard, a way to run again, and how to keep the run', () => {
    const html = draw({ kind: 'done' }, { rows: [{ slot: 0, label: 'bbb-hls · HTTP/2 · adaptive', sentences: ['Stepped down to 360p after 3.0 s.'] }] })
    expect(html).toContain('Quadrant 1: bbb-hls · HTTP/2 · adaptive')
    expect(html).toContain('Stepped down to 360p after 3.0 s.')
    expect(html).toContain('Run again')
    expect(html).toContain('Save run')
  })
  it('says the network is simulated and whether the players share a link', () => {
    expect(draw({ kind: 'idle' })).toContain('one link')
    expect(draw({ kind: 'idle' }, { id: 'loss' })).toContain('each connection type on a link of its own')
    expect(draw({ kind: 'idle' })).toContain('not a benchmark')
  })
  it('shows why it could not start', () => {
    expect(draw({ kind: 'idle' }, { message: 'The network helper is not running.' })).toContain('The network helper is not running.')
  })
})

describe('whyNot', () => {
  it('says what to do when the helper is down', () => {
    expect(whyNot({ kind: 'down', reason: 'x', start: 'sudo node tools/shaperd.mjs' })).toContain('sudo node tools/shaperd.mjs')
    expect(whyNot({ kind: 'refused', message: 'invalid schedule' })).toBe('invalid schedule')
    expect(whyNot({ kind: 'forbidden' })).toMatch(/admin/)
  })
})
