// Between what a person types and the typed values the shared schemas check. A form holds text for every field (a
// checkbox is "true" or "false", a list is one item per line); this turns it into the value `validateParamValue` and
// `validateField` expect, and back. Blank means "no value" for every kind: the caller decides whether that is an error
// (a required parameter) or fine (no override, the default applies). Pure, so it is tested without a DOM.
import { validateParamValue, type ParamType, type ParamValue } from '@shared/workflows.ts'

/** Which input element draws a type. */
export type Control = 'checkbox' | 'select' | 'number' | 'text' | 'lines'

export function controlFor(type: ParamType): Control {
  switch (type.kind) {
    case 'boolean': return 'checkbox'
    case 'enum': return 'select'
    case 'int': return 'number'
    case 'list': return 'lines'
    default: return 'text'
  }
}

/** The text that edits `value`. */
export function toText(type: ParamType, value: unknown): string {
  if (value === undefined || value === null) return ''
  if (type.kind === 'list') return Array.isArray(value) ? value.join('\n') : ''
  return String(value)
}

/**
 * The raw value a text stands for, before checking: undefined when blank, a number for a whole number in an int field,
 * a boolean for "true" or "false", a list of the non-blank lines. Anything else stays a string, so the check says what is wrong.
 */
export function fromText(type: ParamType, text: string): unknown {
  if (type.kind === 'list') {
    const items = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
    return items.length ? items : undefined
  }
  const t = text.trim()
  if (t === '') return undefined
  if (type.kind === 'int') return /^-?\d{1,15}$/.test(t) ? Number(t) : t
  if (type.kind === 'boolean') return t === 'true' ? true : t === 'false' ? false : t
  return t
}

export type TextCheck = { ok: true; value: ParamValue | undefined } | { ok: false; error: string }

/** Checks typed text: blank is fine (no value), anything else must be a valid value of the type. */
export function checkText(type: ParamType, text: string): TextCheck {
  const raw = fromText(type, text)
  if (raw === undefined) return { ok: true, value: undefined }
  return validateParamValue(type, raw)
}
