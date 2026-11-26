import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HandoffError, createHandoff } from './handoff.mjs'

const chain = [
  { id: 'a', needs: [] },
  { id: 'b', needs: ['a'] },
  { id: 'c', needs: ['b'] },
]
const diamond = [
  { id: 'a', needs: [] },
  { id: 'b', needs: ['a'] },
  { id: 'c', needs: ['a'] },
  { id: 'd', needs: ['b', 'c'] },
]
const handoff = (over = {}) =>
  createHandoff({ stages: chain, outputs: { a: ['x', 'y'], b: ['z'] }, reads: { b: { a: ['x'] }, c: { a: ['y'], b: ['z'] } }, ...over })
const fails = (fn, message) => assert.throws(fn, (e) => e instanceof HandoffError && e.code === 'E_HANDOFF' && message.test(e.message), String(message))

test('a stage reads what it declared, from the stages that produced it, including a grandparent', () => {
  const h = handoff()
  const produced = { a: { x: 1, y: 2 }, b: { z: 3 } }
  assert.equal(h.inputsFor('b', produced).a.x, 1)
  const c = h.inputsFor('c', produced)
  assert.equal(c.a.y, 2) // a is not c's direct dependency; it is an ancestor
  assert.equal(c.b.z, 3)
  const { a: { y }, b: { z } } = c // destructuring works
  assert.deepEqual([y, z], [2, 3])
})

test('reading what was not declared fails at the read, naming who and what', () => {
  const h = handoff()
  const produced = { a: { x: 1, y: 2 }, b: { z: 3 } }
  fails(() => h.inputsFor('b', produced).a.y, /b reads a\.y, which it did not declare/)
  fails(() => h.inputsFor('b', produced).c, /b reads c, which it did not declare/)
  fails(() => h.inputsFor('b', produced).a.nope, /b reads a\.nope/)
  fails(() => h.inputsFor('a', produced).anything, /a reads anything, which it did not declare/)
})

test('reading a stage that has produced nothing fails, not undefined', () => {
  const h = handoff()
  fails(() => h.inputsFor('c', { a: { x: 1, y: 2 } }).b.z, /c reads b, which has produced nothing/)
})

test('what a stage reads cannot be changed, so nothing is handed on behind the table', () => {
  const view = handoff().inputsFor('b', { a: { x: 1, y: 2 } })
  fails(() => { view.a = 1 }, /read-only/)
  fails(() => { view.a.x = 2 }, /read-only/)
  fails(() => { delete view.a.x }, /read-only/)
  fails(() => Object.defineProperty(view.a, 'x', { value: 5 }), /read-only/)
})

test('a view can be listed and logged without counting as a read', () => {
  const view = handoff().inputsFor('c', { a: { x: 1, y: 2 }, b: { z: 3 } })
  assert.deepEqual(Object.keys(view), ['a', 'b'])
  assert.deepEqual(Object.keys(view.a), ['y'])
  assert.deepEqual(Object.entries(view.b), [['z', 3]])
  assert.equal(JSON.stringify(view), '{"a":{"y":2},"b":{"z":3}}')
  assert.equal(view.then, undefined, 'awaiting one is not a read')
  assert.equal('y' in view.a, true)
  assert.equal('x' in view.a, false)
})

test('an output is held to exactly what the stage declared', () => {
  const h = handoff()
  h.checkOutput('a', { x: 1, y: 2 })
  h.checkOutput('a', { x: 1, y: null }) // null is a value, undefined is not
  fails(() => h.checkOutput('a', { x: 1 }), /a did not hand on y/)
  fails(() => h.checkOutput('a', { x: 1, y: undefined }), /a did not hand on y/)
  fails(() => h.checkOutput('a', { x: 1, y: 2, w: 3 }), /a handed on w, which it does not declare/)
  fails(() => h.checkOutput('a', undefined), /declares outputs \(x, y\) but returned no out/)
  fails(() => h.checkOutput('a', [1, 2]), /returned no out/)
})

test('a stage that declares nothing hands nothing on', () => {
  const h = handoff()
  h.checkOutput('c', undefined)
  h.checkOutput('c', null)
  fails(() => h.checkOutput('c', { x: 1 }), /c returned an out but declares no outputs/)
})

test('parallel stages keep their outputs apart, and a join reads both', () => {
  const h = createHandoff({
    stages: diamond,
    outputs: { b: ['value'], c: ['value'] },
    reads: { d: { b: ['value'], c: ['value'] } },
  })
  const view = h.inputsFor('d', { b: { value: 'from b' }, c: { value: 'from c' } })
  assert.equal(view.b.value, 'from b')
  assert.equal(view.c.value, 'from c')
})

test('a sibling is not an ancestor: it cannot be read', () => {
  assert.throws(
    () => createHandoff({ stages: diamond, outputs: { b: ['v'] }, reads: { c: { b: ['v'] } } }),
    /c reads b, which is not upstream of it/,
  )
})

test('tables that do not fit the graph are refused when made', () => {
  assert.throws(() => createHandoff({ stages: chain, outputs: { nope: ['x'] } }), /not a stage/)
  assert.throws(() => createHandoff({ stages: chain, outputs: { a: ['x'] }, reads: { nope: { a: ['x'] } } }), /not a stage/)
  assert.throws(() => createHandoff({ stages: chain, outputs: { b: ['z'] }, reads: { a: { b: ['z'] } } }), /a reads b, which is not upstream/)
  assert.throws(() => createHandoff({ stages: chain, outputs: { a: ['x'] }, reads: { b: { a: ['y'] } } }), /b reads a\.y, which a does not declare as an output/)
  assert.throws(() => createHandoff({ stages: chain, outputs: {}, reads: { b: { a: ['x'] } } }), /does not declare/)
})

test('a stage with no declared reads reads nothing', () => {
  fails(() => createHandoff({ stages: chain, outputs: { a: ['x'] } }).inputsFor('b', { a: { x: 1 } }).a, /b reads a, which it did not declare/)
})
