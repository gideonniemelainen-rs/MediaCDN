import { GROUPS, GROUP_NAMES, type GroupName } from '@shared/settings.ts'
import { useState } from 'react'
import { useAuth } from '../auth/useAuth'
import { defaultOf } from '../deliveries'
import { FieldControl } from '../forms/FieldControl'
import NavBar from '../NavBar'
import { putGroup, resetField, SettingsError } from './api'
import { afterReset, canSave, checkDraft, edit, isDirty, openDraft, reconcile, type GroupDraft } from './form'
import { getOverrides, getRevisions, loadSettings } from './store'
import { useSettings } from './useSettings'
import './settings.css'

type Message = { tone: 'ok' | 'bad'; text: string } | null

/** The build's default for a field, as a hint in the empty input (only the URL fields the build knows a value for). */
const hint = (group: GroupName, key: string): string | undefined => {
  const v = group === 'deliveries' ? defaultOf(key) : undefined
  return typeof v === 'string' ? v : undefined
}

interface CardProps {
  group: GroupName
  /** Whether this person may change settings, and the server has answered (so there is something to base a change on). */
  canEdit: boolean
}

/** One group of settings: a field each, with where its value comes from, and Save / Discard for the group. */
export function GroupCard({ group, canEdit }: CardProps) {
  useSettings() // re-render when the store changes
  const stored = getOverrides()[group]
  const revision = getRevisions()[group] ?? 0
  const [draft, setDraft] = useState<GroupDraft>(() => openDraft(group, stored, revision))
  const [stale, setStale] = useState(false)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<Message>(null)
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})

  // The server's copy moved (another admin saved, or this tab's own save): follow it unless that would lose an edit.
  // Adjusted during render, from the values that changed, rather than in an effect that would render twice.
  const [seen, setSeen] = useState({ revision, stored })
  if (seen.revision !== revision || seen.stored !== stored) {
    setSeen({ revision, stored })
    const r = reconcile(group, draft, stored, revision)
    if (r.draft !== draft) setDraft(r.draft)
    setStale(r.stale)
  }

  const { errors } = checkDraft(group, draft)
  const dirty = isDirty(group, draft)
  const disabled = !canEdit || busy

  async function run(action: () => Promise<void>) {
    setBusy(true)
    setMessage(null)
    setServerErrors({})
    try {
      await action()
    } catch (e) {
      if (!(e instanceof SettingsError)) throw e
      if (e.kind === 'conflict') setStale(true)
      if (e.kind === 'invalid' && e.errors) setServerErrors(e.errors)
      setMessage({ tone: 'bad', text: e.kind === 'conflict' ? `${e.message}. Someone else changed this group: reload it to see their values.` : e.message })
    } finally {
      setBusy(false)
    }
  }

  const save = () =>
    run(async () => {
      const s = await putGroup(group, checkDraft(group, draft).values, draft.base)
      setDraft(openDraft(group, s.value, s.revision))
      setStale(false)
      setMessage({ tone: 'ok', text: 'Saved.' })
    })

  const reset = (key: string) =>
    run(async () => {
      const s = await resetField(group, key, draft.base)
      setDraft((d) => afterReset(d, key, s))
      setMessage({ tone: 'ok', text: 'Back to the default.' })
    })

  async function reload() {
    setBusy(true)
    await loadSettings()
    setDraft(openDraft(group, getOverrides()[group], getRevisions()[group] ?? 0))
    setStale(false)
    setMessage(null)
    setServerErrors({})
    setBusy(false)
  }

  return (
    <section className="card" aria-labelledby={`${group}-title`}>
      <h2 id={`${group}-title`}>{GROUPS[group].label}</h2>
      {stale && (
        <p className="notice">
          This group was changed elsewhere since you started editing. <button type="button" className="link-button" onClick={() => void reload()}>Reload it</button> (your edits here are dropped).
        </p>
      )}
      {GROUPS[group].fields.map((f) => {
        const overridden = stored?.[f.key] !== undefined
        return (
          <FieldControl
            key={f.key}
            id={`${group}-${f.key}`}
            label={f.label}
            help={f.help}
            type={f.type}
            value={draft.text[f.key] ?? ''}
            onChange={(text) => setDraft(edit(draft, f.key, text))}
            error={errors[f.key] ?? serverErrors[f.key]}
            disabled={disabled}
            allowUnset
            placeholder={hint(group, f.key) && `Default: ${hint(group, f.key)}`}
            extra={
              <>
                <span className={`chip${overridden ? ' overridden' : ''}`}>{overridden ? 'Overridden' : 'Default'}</span>
                {overridden && canEdit && (
                  <button type="button" className="link-button" disabled={busy} onClick={() => void reset(f.key)} aria-label={`Reset ${f.label} to the default`}>
                    Reset
                  </button>
                )}
              </>
            }
          />
        )
      })}
      {canEdit && (
        <div className="card-actions">
          <button type="button" disabled={busy || !canSave(group, draft) || stale} onClick={() => void save()}>Save</button>
          <button type="button" disabled={busy || !dirty} onClick={() => { setDraft(openDraft(group, stored, revision)); setServerErrors({}); setMessage(null) }}>Discard</button>
          {message && <span className={`status ${message.tone}`} role="status">{message.text}</span>}
        </div>
      )}
    </section>
  )
}

/** The settings the server holds. Anyone signed in can read them; only an admin can change them. */
export default function SettingsPage() {
  const settings = useSettings()
  const auth = useAuth()
  const admin = auth.status === 'signedIn' && auth.user.role === 'admin'
  const ready = settings.status === 'ready'
  return (
    <div className="app settings-page">
      <NavBar current="settings" />
      <main className="st-main">
        <header>
          <h1>Settings</h1>
          <p className="muted">
            What the Player, the pipeline and the origin use. A value you set overrides the build or server default; Reset puts the default back. Credentials never live here: the AWS profile comes from the host.
          </p>
        </header>
        {settings.status === 'unavailable' && <p className="notice bad">The pipeline server did not answer, so these are the last values known and changes are off until it does.</p>}
        {!admin && <p className="notice">Only an admin can change settings. You are seeing the current values.</p>}
        {GROUP_NAMES.map((g) => (
          <GroupCard key={g} group={g} canEdit={admin && ready} />
        ))}
      </main>
    </div>
  )
}
