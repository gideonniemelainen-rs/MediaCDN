import { GROUPS } from '@shared/settings.ts'
import { WORKFLOWS } from '@shared/workflows.ts'
import { describe, expect, it } from 'vitest'
import { checkText, controlFor, fromText, toText } from './fieldText'

const int = { kind: 'int', min: 2, max: 30 } as const
const list = { kind: 'list', item: { kind: 'target' }, min: 1, max: 3 } as const

describe('controlFor', () => {
  it('picks an input for every type the schemas use', () => {
    const kinds = new Set<string>()
    const all = [...Object.values(GROUPS).flatMap((g) => g.fields.map((f) => f.type)), ...Object.values(WORKFLOWS).flatMap((w) => w.params.map((p) => p.type))]
    for (const t of all) {
      kinds.add(t.kind)
      if (t.kind === 'list') kinds.add(t.item.kind) // a list's items are drawn one per line
    }
    expect([...kinds].sort()).toEqual(['boolean', 'enum', 'int', 'list', 'target', 'text', 'url'])
    expect(controlFor({ kind: 'boolean' })).toBe('checkbox')
    expect(controlFor({ kind: 'enum', values: ['a'] })).toBe('select')
    expect(controlFor(int)).toBe('number')
    expect(controlFor(list)).toBe('lines')
    expect(controlFor({ kind: 'url' })).toBe('text')
    expect(controlFor({ kind: 'target' })).toBe('text')
  })
})

describe('toText and fromText', () => {
  it('round-trip a value of every kind', () => {
    for (const [type, value] of [
      [{ kind: 'boolean' }, true], [{ kind: 'boolean' }, false], [int, 12], [{ kind: 'url' }, 'https://x.example'],
      [{ kind: 'enum', values: ['ffmpeg', 'shaka'] }, 'shaka'], [list, ['a=http://x', 'b=http://y']],
    ] as const) expect(fromText(type, toText(type, value))).toEqual(value)
  })

  it('treats blank as no value, whatever the kind', () => {
    for (const t of ['', '   ', '\n \n']) {
      for (const type of [{ kind: 'boolean' }, int, { kind: 'url' }, list] as const) expect(fromText(type, t)).toBeUndefined()
    }
    expect(toText(int, undefined)).toBe('')
    expect(toText(list, undefined)).toBe('')
  })

  it('reads a whole number as a number and leaves anything else for the check to refuse', () => {
    expect(fromText(int, ' 7 ')).toBe(7)
    expect(fromText(int, '-3')).toBe(-3)
    for (const bad of ['7.5', '1e3', '0x10', 'seven', '7 8', '9'.repeat(16)]) expect(fromText(int, bad)).toBe(bad)
  })

  it('reads a list as its non-blank lines, trimmed, with either line ending', () => {
    expect(fromText(list, ' a=http://x \r\n\r\n b=http://y\n')).toEqual(['a=http://x', 'b=http://y'])
  })
})

describe('checkText', () => {
  it('says blank is fine and a bad value is not, with the schema\'s own message', () => {
    expect(checkText(int, '')).toEqual({ ok: true, value: undefined })
    expect(checkText(int, '5')).toEqual({ ok: true, value: 5 })
    expect(checkText(int, '99')).toEqual({ ok: false, error: 'must be a whole number from 2 to 30' })
    expect(checkText(int, '5.5')).toMatchObject({ ok: false })
  })

  it('returns the stored form: URLs cleaned, targets normalised, lists checked item by item', () => {
    expect(checkText({ kind: 'url' }, ' https://x.example/media/ ')).toEqual({ ok: true, value: 'https://x.example/media' })
    expect(checkText(list, 'a=http://x/\nb=http://y')).toEqual({ ok: true, value: ['a=http://x', 'b=http://y'] })
    expect(checkText(list, 'a=http://x\nnope')).toEqual({ ok: false, error: 'item 2 must be name=base URL, e.g. local=http://localhost:8788' })
    expect(checkText(list, 'a=http://x\nb=http://y\nc=http://z\nd=http://w')).toMatchObject({ ok: false })
  })

  it('refuses what a hand-edited form could send: hostile ids, credentials in URLs, a value of the wrong kind', () => {
    const slug = WORKFLOWS['package-title'].params[0].type
    for (const bad of ['../etc/passwd', 'a b', 'A', 'a;rm -rf /', '$(id)']) expect(checkText(slug, bad).ok, bad).toBe(false)
    expect(checkText({ kind: 'url' }, 'http://user:pw@x.example').ok).toBe(false)
    expect(checkText({ kind: 'url' }, 'javascript:alert(1)').ok).toBe(false)
    expect(checkText({ kind: 'boolean' }, 'maybe').ok).toBe(false)
    expect(checkText({ kind: 'enum', values: ['ffmpeg', 'shaka'] }, 'docker').ok).toBe(false)
  })

  it('agrees with the schemas for every settings field: a value the form accepts is one the server stores', () => {
    for (const g of Object.values(GROUPS)) {
      for (const f of g.fields) {
        const sample = f.type.kind === 'boolean' ? 'true' : f.type.kind === 'enum' ? f.type.values[0] : f.type.kind === 'int' ? String(f.type.min) : f.type.kind === 'url' ? 'https://x.example' : 'a1'
        const r = checkText(f.type, sample)
        expect(r.ok, `${f.key}: ${sample}`).toBe(f.type.kind !== 'text' || f.type.pattern.test(sample))
      }
    }
  })
})
