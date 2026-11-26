// What stages hand to each other. A stage returns an `out` next to its `result` (the `result` is what is shown and
// stored; the `out` is what later stages need, such as the probe's facts or the mezzanine's path), and a stage reads the
// `out` of the stages it depends on through `ctx.in`. Nothing is shared by name: outputs are kept per stage id, so stages
// that run in parallel cannot overwrite each other, and a read of something that was not declared, or is not upstream,
// fails at the read with a coded error (E_HANDOFF) instead of arriving later as `undefined`.
//
// The interface is two tables a person can read, per graph:
//   outputs: { probe: ['info'], normalise: ['mezzanine', 'fps'] }              what each stage hands on
//   reads:   { normalise: { probe: ['info'] }, ladder: { normalise: ['fps'] } } what each stage takes, from which stage
// `createHandoff` checks the tables against the graph when it is made (a stage may only read from its own ancestry, and
// only keys that stage declares), and the checks below hold the steps to them while they run.

export class HandoffError extends Error {
  constructor(message) {
    super(message)
    this.code = 'E_HANDOFF'
  }
}

/** Every stage `id` depends on, directly or through others. */
function ancestors(stages, id) {
  const byId = new Map(stages.map((s) => [s.id, s]))
  const found = new Set()
  const walk = (sid) => {
    for (const n of byId.get(sid)?.needs ?? []) {
      if (!found.has(n)) {
        found.add(n)
        walk(n)
      }
    }
  }
  walk(id)
  return found
}

// Looked at by Promise resolution, JSON.stringify and the like, which must not be treated as a read.
const PASSIVE = new Set(['then', 'toJSON'])

/** A read-only view of `keys` of `source`; touching anything else throws, naming who tried. */
function view(keys, get, describe) {
  const allowed = new Set(keys)
  return new Proxy(Object.create(null), {
    get(_t, key) {
      if (typeof key === 'symbol' || PASSIVE.has(key)) return undefined
      if (!allowed.has(key)) throw new HandoffError(describe(key))
      return get(key)
    },
    has: (_t, key) => allowed.has(key),
    ownKeys: () => [...allowed],
    getOwnPropertyDescriptor: (_t, key) => (allowed.has(key) ? { enumerable: true, configurable: true, value: get(key) } : undefined),
    set() {
      throw new HandoffError('outputs are read-only: a stage hands on its own through what it returns')
    },
    deleteProperty() {
      throw new HandoffError('outputs are read-only')
    },
    defineProperty() {
      throw new HandoffError('outputs are read-only')
    },
  })
}

/**
 * @param {object} o
 * @param {{ id: string, needs: string[] }[]} o.stages  the graph
 * @param {Record<string, string[]>} [o.outputs]        keys each stage's `out` has
 * @param {Record<string, Record<string, string[]>>} [o.reads]  for each stage, the keys it reads from each upstream stage
 */
export function createHandoff({ stages, outputs = {}, reads = {} }) {
  const ids = new Set(stages.map((s) => s.id))
  for (const id of Object.keys(outputs)) if (!ids.has(id)) throw new Error(`outputs name "${id}", which is not a stage`)
  for (const [reader, sources] of Object.entries(reads)) {
    if (!ids.has(reader)) throw new Error(`reads name "${reader}", which is not a stage`)
    const upstream = ancestors(stages, reader)
    for (const [from, keys] of Object.entries(sources)) {
      if (!upstream.has(from)) throw new Error(`${reader} reads ${from}, which is not upstream of it`)
      for (const key of keys) if (!(outputs[from] ?? []).includes(key)) throw new Error(`${reader} reads ${from}.${key}, which ${from} does not declare as an output`)
    }
  }

  return {
    outputs,
    reads,

    /** The same tables for a graph of only some of the stages (see stages.mjs `subgraph`): what mentions a stage left out is dropped. */
    restrictTo(subStages) {
      const keep = new Set(subStages.map((s) => s.id))
      return createHandoff({
        stages: subStages,
        outputs: Object.fromEntries(Object.entries(outputs).filter(([id]) => keep.has(id))),
        reads: Object.fromEntries(
          Object.entries(reads)
            .filter(([id]) => keep.has(id))
            .map(([id, sources]) => [id, Object.fromEntries(Object.entries(sources).filter(([from]) => keep.has(from)))]),
        ),
      })
    },

    /**
     * The `ctx.in` for `reader`: what it declared, from the stages that have produced it. `produced` maps a stage id to the
     * `out` it returned.
     */
    inputsFor(reader, produced) {
      const sources = reads[reader] ?? {}
      return view(
        Object.keys(sources),
        (from) => {
          if (!(from in produced)) throw new HandoffError(`${reader} reads ${from}, which has produced nothing (it did not run, or returned no out)`)
          return view(sources[from], (key) => produced[from][key], (key) => `${reader} reads ${from}.${key}, which it did not declare`)
        },
        (from) => `${reader} reads ${from}, which it did not declare`,
      )
    },

    /** Holds a stage's `out` to what it declared: exactly those keys, each with a value; nothing when it declares none. */
    checkOutput(stage, out) {
      const declared = outputs[stage] ?? []
      if (!declared.length) {
        if (out !== undefined && out !== null) throw new HandoffError(`${stage} returned an out but declares no outputs`)
        return
      }
      if (typeof out !== 'object' || out === null || Array.isArray(out)) throw new HandoffError(`${stage} declares outputs (${declared.join(', ')}) but returned no out`)
      const have = Object.keys(out)
      const missing = declared.filter((k) => out[k] === undefined)
      const extra = have.filter((k) => !declared.includes(k))
      if (missing.length) throw new HandoffError(`${stage} did not hand on ${missing.join(', ')}`)
      if (extra.length) throw new HandoffError(`${stage} handed on ${extra.join(', ')}, which it does not declare`)
    },
  }
}
