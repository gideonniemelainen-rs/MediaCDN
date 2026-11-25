import type { ParamType } from '@shared/workflows.ts'
import { controlFor } from './fieldText'
import './forms.css'

interface Props {
  /** Unique on the page: ties the label, the help and the error to the input. */
  id: string
  label: string
  help?: string
  type: ParamType
  /** The text being edited (see fieldText.ts): "true"/"false" for a checkbox, one item per line for a list. */
  value: string
  onChange: (text: string) => void
  error?: string | null
  disabled?: boolean
  /** Shown when the field is blank. */
  placeholder?: string
  /** Blank is allowed and means "the default": a boolean gets a Default / On / Off choice and an enum a Default entry. */
  allowUnset?: boolean
  /** What sits next to the label (a "Default" / "Overridden" badge, a Reset button). */
  extra?: React.ReactNode
}

const choices = (type: ParamType) => (type.kind === 'enum' ? type.values : [])

/** One labelled input for a field of any type, with its help text and inline error. */
export function FieldControl({ id, label, help, type, value, onChange, error, disabled, placeholder, allowUnset, extra }: Props) {
  const control = controlFor(type)
  const describedBy = [help ? `${id}-help` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') || undefined
  const common = { id, disabled, 'aria-invalid': error ? true : undefined, 'aria-describedby': describedBy } as const
  let input: React.ReactNode
  if (control === 'checkbox' && !allowUnset) {
    input = <input {...common} type="checkbox" checked={value === 'true'} onChange={(e) => onChange(e.target.checked ? 'true' : 'false')} />
  } else if (control === 'checkbox' || control === 'select') {
    const options: [string, string][] = control === 'checkbox' ? [['true', 'On'], ['false', 'Off']] : choices(type).map((v) => [v, v])
    input = (
      <select {...common} value={value} onChange={(e) => onChange(e.target.value)}>
        {(allowUnset || value === '') && <option value="">{allowUnset ? 'Default' : 'Choose…'}</option>}
        {options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
      </select>
    )
  } else if (control === 'lines') {
    input = <textarea {...common} value={value} placeholder={placeholder} rows={4} spellCheck={false} onChange={(e) => onChange(e.target.value)} />
  } else {
    input = (
      <input
        {...common}
        type={control === 'number' ? 'number' : 'text'}
        value={value}
        placeholder={placeholder}
        {...(control === 'number' && type.kind === 'int' ? { min: type.min, max: type.max, step: 1 } : { spellCheck: false, autoComplete: 'off' })}
        onChange={(e) => onChange(e.target.value)}
      />
    )
  }
  return (
    <div className="field">
      <div className="field-head">
        <label className="field-label" htmlFor={id}>{label}</label>
        {extra}
      </div>
      {input}
      {help && <p className="field-help" id={`${id}-help`}>{help}</p>}
      {error && <p className="field-error" id={`${id}-error`} role="alert">{error}</p>}
    </div>
  )
}
