import { WORKFLOWS } from '@shared/workflows.ts'
import { describe, expect, it } from 'vitest'
import { fieldErrors, formParams, initialText, isValid, serverDefaults, toInput, validateForm } from './form'

describe('initialText', () => {
  it('prefills the workflow\'s own defaults, and blanks the rest', () => {
    expect(initialText(WORKFLOWS.bench)).toEqual({ targets: '', slug: 'bbb', rounds: '5', segments: '6' })
    expect(initialText(WORKFLOWS['package-title'])).toEqual({ id: '', quick: 'false' })
    expect(initialText(WORKFLOWS['probe-sources'])).toEqual({ origin: 'http://localhost:5173' })
  })

  it('prefills the server\'s bucket, and never shows the confirm field', () => {
    expect(initialText(WORKFLOWS['upload-s3'], serverDefaults('env-bucket'))).toEqual({ slug: '', bucket: 'env-bucket' })
    expect(initialText(WORKFLOWS['upload-s3'])).toEqual({ slug: '', bucket: '' })
    for (const wf of Object.values(WORKFLOWS)) expect(formParams(wf).some((p) => p.key === 'confirm')).toBe(false)
  })

  it('has nothing to fill in for a guide', () => {
    expect(initialText(WORKFLOWS['shape-network'])).toEqual({})
  })
})

describe('toInput', () => {
  it('turns the text into typed values and leaves blanks out', () => {
    expect(toInput(WORKFLOWS.bench, { targets: ' a=http://x \n\n b=http://y', slug: '', rounds: '7', segments: '' })).toEqual({ targets: ['a=http://x', 'b=http://y'], rounds: 7 })
    expect(toInput(WORKFLOWS['package-title'], { id: 'bbb', quick: 'true' })).toEqual({ id: 'bbb', quick: true })
  })
})

describe('validateForm', () => {
  it('accepts what the server will accept, filling the same defaults', () => {
    const r = validateForm('bench', initialText(WORKFLOWS.bench), {})
    expect(r.ok).toBe(false) // targets are required
    const ok = validateForm('bench', { ...initialText(WORKFLOWS.bench), targets: 'local=http://localhost:8788/' })
    expect(ok).toEqual({ ok: true, params: { targets: ['local=http://localhost:8788'], slug: 'bbb', rounds: 5, segments: 6 } })
  })

  it('applies the server\'s bucket when the field is blank, and needs one when there is none', () => {
    expect(validateForm('upload-s3', { slug: 'bbb', bucket: '' }, serverDefaults('env-bucket'))).toEqual({ ok: true, params: { slug: 'bbb', bucket: 'env-bucket' } })
    expect(isValid('upload-s3', { slug: 'bbb', bucket: '' })).toBe(false)
  })

  it('refuses hostile input with a message per field', () => {
    const r = validateForm('package-title', { id: '../../etc/passwd', quick: 'maybe' })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['id', 'quick'])
    expect(isValid('bench', { targets: 'a=ftp://x', slug: 'bbb', rounds: '5', segments: '6' })).toBe(false)
    expect(isValid('bench', { targets: 'a=http://x', slug: 'bbb', rounds: '500', segments: '6' })).toBe(false)
  })

  it('refuses a guide', () => {
    expect(isValid('chrome-lab', {})).toBe(false)
  })
})

describe('fieldErrors', () => {
  it('says nothing about an untouched blank required field, and something about a bad value', () => {
    expect(fieldErrors('package-title', { id: '', quick: 'false' })).toEqual({})
    expect(fieldErrors('package-title', { id: 'A B', quick: 'false' })).toHaveProperty('id')
    expect(fieldErrors('package-title', { id: 'bbb', quick: 'false' })).toEqual({})
  })
})
