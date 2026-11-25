import { describe, expect, it } from 'vitest'
import { afterReset, canSave, checkDraft, edit, isDirty, openDraft, reconcile } from './form'

const open = (values?: Record<string, string | number | boolean>, rev = 3) => openDraft('origin', values, rev)

describe('openDraft', () => {
  it('has a text for every field, blank where nothing is overridden', () => {
    expect(open({ liveWindow: 8 }).text).toEqual({ liveEnabled: '', liveWindow: '8' })
    expect(open().text).toEqual({ liveEnabled: '', liveWindow: '' })
    expect(openDraft('deliveries', { 's3-near.base': 'https://n.example', 'local.enabled': false }, 1).text['local.enabled']).toBe('false')
  })
})

describe('checkDraft', () => {
  it('gives the overrides the draft stands for, in stored form, and leaves blanks out', () => {
    const d = edit(edit(open(), 'liveWindow', ' 9 '), 'liveEnabled', 'false')
    expect(checkDraft('origin', d)).toEqual({ values: { liveEnabled: false, liveWindow: 9 }, errors: {} })
    expect(checkDraft('origin', open())).toEqual({ values: {}, errors: {} })
  })

  it('reports each invalid field with the schema\'s message, and still reads the valid ones', () => {
    const d = edit(edit(open(), 'liveWindow', '99'), 'liveEnabled', 'false')
    const c = checkDraft('origin', d)
    expect(c.errors).toEqual({ liveWindow: 'must be a whole number from 2 to 30' })
    expect(c.values).toEqual({ liveEnabled: false })
  })

  it('cleans URLs the way the server will', () => {
    const d = edit(openDraft('deliveries', undefined, 0), 's3-near.base', ' https://near.example.com/ ')
    expect(checkDraft('deliveries', d).values).toEqual({ 's3-near.base': 'https://near.example.com' })
  })
})

describe('isDirty and canSave', () => {
  it('is clean when nothing changed, and when a change is undone', () => {
    const d = open({ liveWindow: 8 })
    expect(isDirty('origin', d)).toBe(false)
    expect(isDirty('origin', edit(d, 'liveWindow', '8 '))).toBe(false) // same value, different text
    expect(isDirty('origin', edit(edit(d, 'liveWindow', '9'), 'liveWindow', '8'))).toBe(false)
  })

  it('is dirty when a value changes, one is cleared, or one is added', () => {
    const d = open({ liveWindow: 8 })
    expect(isDirty('origin', edit(d, 'liveWindow', '9'))).toBe(true)
    expect(isDirty('origin', edit(d, 'liveWindow', ''))).toBe(true)
    expect(isDirty('origin', edit(d, 'liveEnabled', 'false'))).toBe(true)
  })

  it('is dirty but cannot be saved while any field is invalid', () => {
    const d = edit(open({ liveWindow: 8 }), 'liveWindow', 'many')
    expect(isDirty('origin', d)).toBe(true)
    expect(canSave('origin', d)).toBe(false)
    expect(canSave('origin', edit(open({ liveWindow: 8 }), 'liveWindow', '9'))).toBe(true)
    expect(canSave('origin', open())).toBe(false)
  })
})

describe('reconcile', () => {
  it('leaves a draft alone while the revision is the one it started from', () => {
    const d = edit(open({ liveWindow: 8 }), 'liveWindow', '9')
    expect(reconcile('origin', d, { liveWindow: 8 }, 3)).toEqual({ draft: d, stale: false })
  })

  it('reopens an untouched draft on what the server holds now', () => {
    const r = reconcile('origin', open({ liveWindow: 8 }), { liveWindow: 12 }, 7)
    expect(r.stale).toBe(false)
    expect(r.draft).toEqual(open({ liveWindow: 12 }, 7))
  })

  it('keeps an edited draft and says it was changed under the person', () => {
    const d = edit(open({ liveWindow: 8 }), 'liveWindow', '9')
    const r = reconcile('origin', d, { liveWindow: 12 }, 7)
    expect(r.stale).toBe(true)
    expect(r.draft).toBe(d)
  })
})

describe('afterReset', () => {
  it('moves to the new revision, blanks the field and keeps the other edits', () => {
    const d = edit(edit(open({ liveWindow: 8, liveEnabled: false }), 'liveEnabled', 'true'), 'liveWindow', '9')
    const next = afterReset(d, 'liveWindow', { value: { liveEnabled: false }, revision: 6 })
    expect(next.base).toBe(6)
    expect(next.baseValues).toEqual({ liveEnabled: false })
    expect(next.text).toEqual({ liveEnabled: 'true', liveWindow: '' })
    expect(isDirty('origin', next)).toBe(true) // the other edit is still unsaved
  })
})
