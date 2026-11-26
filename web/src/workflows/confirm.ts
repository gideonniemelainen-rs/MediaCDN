// Whether a dry run can be confirmed, as a pure function of what the page knows. The server is the gate (pipeline/src/runs.mjs
// checks the same things and is the one that decides); this only tells the person, before they click, why a button is off.
import type { Params } from '@shared/workflows.ts'
import type { Run } from '../upload/types'

/** How long a dry run stays good, as the server counts it from when the dry run ended. */
export const CONFIRM_WINDOW_MS = 15 * 60_000

export type ConfirmState =
  | { kind: 'running' }
  | { kind: 'failed' }
  | { kind: 'edited' }
  | { kind: 'expired' }
  | { kind: 'spent' }
  | { kind: 'ready'; msLeft: number }

/** The parameters other than `confirm`, in a fixed order, so two sets can be compared the way the server compares them. */
const key = (p: Params): string => JSON.stringify(Object.entries(p).filter(([k]) => k !== 'confirm').sort(([a], [b]) => (a < b ? -1 : 1)))
export const sameParams = (a: Params, b: Params): boolean => key(a) === key(b)

/** When the dry run ended: its latest stage end (the server's rule), or its creation if nothing has ended. */
export const endedAt = (run: Pick<Run, 'createdAt' | 'stages'>): number => Math.max(run.createdAt, ...run.stages.map((s) => s.endedAt ?? 0))

/**
 * @param dry      the dry run's snapshot
 * @param current  the form's parameters now, validated (null while the form is invalid)
 * @param spent    this dry run was already used by a confirmed run
 */
export function confirmState(dry: Pick<Run, 'status' | 'meta' | 'createdAt' | 'stages'>, current: Params | null, now: number, spent = false): ConfirmState {
  if (spent) return { kind: 'spent' }
  if (dry.status === 'failed') return { kind: 'failed' }
  if (dry.status !== 'success') return { kind: 'running' }
  if (!current || !sameParams(dry.meta.params as Params, current)) return { kind: 'edited' }
  const msLeft = endedAt(dry) + CONFIRM_WINDOW_MS - now
  return msLeft > 0 ? { kind: 'ready', msLeft } : { kind: 'expired' }
}

/** `12:34` for a number of milliseconds, rounded up to whole seconds so it reads 0:01 until it is really over. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`
}

/** What to tell the person about each state. */
export function confirmMessage(state: ConfirmState): string {
  switch (state.kind) {
    case 'running': return 'The dry run is still going. When it finishes you can confirm it here.'
    case 'failed': return 'The dry run failed, so there is nothing to confirm. Fix the cause and run it again.'
    case 'edited': return 'The form no longer matches the dry run. Run the dry run again to confirm these values.'
    case 'expired': return 'The dry run is more than 15 minutes old. Run it again.'
    case 'spent': return 'This dry run was already used. Run it again to do it again.'
    case 'ready': return `Looks right? Confirming runs it for real. This dry run stays valid for ${formatCountdown(state.msLeft)}.`
  }
}

/** Copies text with the clipboard API; false when the browser will not (no permission, an insecure page). */
export async function copyText(text: string, clipboard: Pick<Clipboard, 'writeText'> | undefined = globalThis.navigator?.clipboard): Promise<boolean> {
  if (!clipboard) return false
  try {
    await clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
