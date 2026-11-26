// The state of a workflow's form, as pure functions: the text of each parameter, turned into the parameters the server
// validates. The parameter list and the validation are the shared registry's, so the form and the server agree.
import { WORKFLOWS, validateParams, type Param, type Params, type ParamsResult, type Workflow, type WorkflowId } from '@shared/workflows.ts'
import { fromText, toText } from '../forms/fieldText'

export type FormText = Record<string, string>

/** What the server fills in for a parameter nobody gave: the S3 bucket from its environment. */
export const serverDefaults = (bucket: string | null): Params => (bucket ? { bucket } : {})

/** The parameters a person fills in. `confirm` is not one of them: the page sets it from a dry run. */
export const formParams = (wf: Workflow): readonly Param[] => wf.params.filter((p) => p.key !== 'confirm')

/** Every field prefilled with its default (the workflow's own, else the server's), blank where there is none. */
export function initialText(wf: Workflow, defaults: Params = {}): FormText {
  return Object.fromEntries(formParams(wf).map((p) => [p.key, toText(p.type, p.default ?? defaults[p.key])]))
}

/** The raw input the text stands for: a value per non-blank field. */
export function toInput(wf: Workflow, text: FormText): Record<string, unknown> {
  const input: Record<string, unknown> = {}
  for (const p of formParams(wf)) {
    const v = fromText(p.type, text[p.key] ?? '')
    if (v !== undefined) input[p.key] = v
  }
  return input
}

/** Checks the form as the server will: the same parameters and the same defaults. */
export function validateForm(id: WorkflowId, text: FormText, defaults: Params = {}): ParamsResult {
  return validateParams(id, toInput(WORKFLOWS[id], text), defaults)
}

/** True when the form would be accepted. */
export const isValid = (id: WorkflowId, text: FormText, defaults: Params = {}): boolean => validateForm(id, text, defaults).ok

/** The error to show under each field, only for fields that have text (an untouched blank required field is not shouted at). */
export function fieldErrors(id: WorkflowId, text: FormText, defaults: Params = {}): Record<string, string> {
  const r = validateForm(id, text, defaults)
  if (r.ok) return {}
  const wf = WORKFLOWS[id]
  return Object.fromEntries(Object.entries(r.errors).filter(([key]) => key === '' || (text[key] ?? '').trim() !== '' || !wf.params.some((p) => p.key === key)))
}

/** The form text for a run's recorded parameters, so an old run can be looked at (and run again) with its own values. */
export function textFromParams(wf: Workflow, params: Record<string, unknown>): FormText {
  return Object.fromEntries(formParams(wf).map((p) => [p.key, toText(p.type, params[p.key])]))
}
