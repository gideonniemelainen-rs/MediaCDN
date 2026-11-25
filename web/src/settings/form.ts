// The editing state of one settings group, as pure functions: a draft of text per field, started from the stored
// overrides at a known revision, so a save can say which revision it is based on. Blank text means "no override".
import { GROUPS, type GroupName, type Values } from '@shared/settings.ts'
import { checkText, toText } from '../forms/fieldText'

/** A group being edited: the text of each field, and what it started from. */
export interface GroupDraft {
  /** The group's revision when the draft was opened; a save is checked against it. */
  base: number
  /** The overrides the draft started from. */
  baseValues: Values
  text: Record<string, string>
}

const fieldsOf = (group: GroupName) => GROUPS[group].fields

export function openDraft(group: GroupName, values: Values | undefined, revision: number): GroupDraft {
  const baseValues = values ?? {}
  return { base: revision, baseValues, text: Object.fromEntries(fieldsOf(group).map((f) => [f.key, toText(f.type, baseValues[f.key])])) }
}

export const edit = (d: GroupDraft, key: string, text: string): GroupDraft => ({ ...d, text: { ...d.text, [key]: text } })

export interface Checked {
  /** The overrides this draft stands for: each non-blank, valid field in its stored form. */
  values: Values
  errors: Record<string, string>
}

export function checkDraft(group: GroupName, d: GroupDraft): Checked {
  const values: Values = {}
  const errors: Record<string, string> = {}
  for (const f of fieldsOf(group)) {
    const r = checkText(f.type, d.text[f.key] ?? '')
    if (!r.ok) errors[f.key] = r.error
    else if (r.value !== undefined) values[f.key] = r.value as Values[string]
  }
  return { values, errors }
}

/** True when saving would change something: a field differs from what it started from, or holds text that is not valid. */
export function isDirty(group: GroupName, d: GroupDraft): boolean {
  const { values, errors } = checkDraft(group, d)
  if (Object.keys(errors).length) return true
  return fieldsOf(group).some((f) => JSON.stringify(values[f.key]) !== JSON.stringify(d.baseValues[f.key]))
}

export const canSave = (group: GroupName, d: GroupDraft): boolean => isDirty(group, d) && Object.keys(checkDraft(group, d).errors).length === 0

/**
 * Brings a draft in line with what the server holds now. Nothing changed: the same draft. Changed, and the person has
 * edited nothing: reopened on the new values. Changed, and they have: kept, and `stale` says it was changed under them,
 * so the page can offer to reload instead of letting a save fail on the revision check.
 */
export function reconcile(group: GroupName, d: GroupDraft, values: Values | undefined, revision: number): { draft: GroupDraft; stale: boolean } {
  if (revision === d.base) return { draft: d, stale: false }
  if (!isDirty(group, d)) return { draft: openDraft(group, values, revision), stale: false }
  return { draft: d, stale: true }
}

/** After a successful reset of one field: the group is at its new revision, this field is blank, and the person's other edits stay. */
export function afterReset(d: GroupDraft, key: string, stored: { value: Values; revision: number }): GroupDraft {
  return { base: stored.revision, baseValues: stored.value, text: { ...d.text, [key]: '' } }
}
