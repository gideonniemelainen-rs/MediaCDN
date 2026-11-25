// Writes to the pipeline server's /settings routes (admin only). A write is checked against the revision the caller's
// edit started from (`If-Match`), so a change someone else made in between is a conflict, not an overwrite. On success
// the answer goes straight into the store, so the Player and the page agree without waiting for the next read.
import type { GroupName, Values } from '@shared/settings.ts'
import { sessionEnded } from '../auth/store'
import { recordWrite } from './store'

const BASE = '/api/pipeline/settings'

export type SettingsErrorKind = 'conflict' | 'invalid' | 'forbidden' | 'unauthorized' | 'unreachable' | 'failed'

export class SettingsError extends Error {
  readonly kind: SettingsErrorKind
  /** Per-field messages from the server (kind 'invalid'), by setting key. */
  readonly errors?: Record<string, string>
  constructor(kind: SettingsErrorKind, message: string, errors?: Record<string, string>) {
    super(message)
    this.kind = kind
    this.errors = errors
  }
}

export interface Stored {
  value: Values
  revision: number
}

async function write(method: 'PUT' | 'DELETE', path: string, group: GroupName, ifRevision: number, body: unknown, fetchFn: typeof fetch): Promise<Stored> {
  let res: Response
  try {
    res = await fetchFn(`${BASE}${path}`, {
      method,
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'If-Match': `"${ifRevision}"` },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    })
  } catch {
    throw new SettingsError('unreachable', 'could not reach the pipeline server')
  }
  const json = (await res.json().catch(() => ({}))) as { error?: string; errors?: Record<string, string>; value?: unknown; revision?: unknown }
  if (!res.ok) {
    const message = json.error ?? `request failed (${res.status})`
    if (res.status === 401) {
      sessionEnded()
      throw new SettingsError('unauthorized', 'sign in again')
    }
    if (res.status === 403) throw new SettingsError('forbidden', 'only an admin can change settings')
    if (res.status === 409) throw new SettingsError('conflict', message)
    if (res.status === 400) throw new SettingsError('invalid', message, json.errors)
    throw new SettingsError('failed', message)
  }
  if (typeof json.revision !== 'number' || typeof json.value !== 'object' || json.value === null) throw new SettingsError('failed', 'unexpected answer from the server')
  const stored = { value: json.value as Values, revision: json.revision }
  recordWrite(group, stored.value, stored.revision)
  return stored
}

/** Replaces a group's overrides with `values`; `ifRevision` is the group's revision the edit started from (0 for a group never set). */
export const putGroup = (group: GroupName, values: Values, ifRevision: number, fetchFn: typeof fetch = fetch) =>
  write('PUT', `/${group}`, group, ifRevision, values, fetchFn)

/** Removes one override, so the setting goes back to the default. */
export const resetField = (group: GroupName, field: string, ifRevision: number, fetchFn: typeof fetch = fetch) =>
  write('DELETE', `/${group}/${encodeURIComponent(field)}`, group, ifRevision, undefined, fetchFn)
