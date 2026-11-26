import { WORKFLOWS, WORKFLOW_IDS, type Workflow, type WorkflowId } from '@shared/workflows.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useAuth } from '../auth/useAuth'
import { FieldControl } from '../forms/FieldControl'
import NavBar from '../NavBar'
import { activeStageId } from '../upload/format'
import { useNow } from '../upload/hooks'
import { StageDetails } from '../upload/StageDetails'
import type { Run } from '../upload/types'
import { WorkflowGraph } from '../upload/WorkflowGraph'
import '../upload/upload.css'
import { fetchCatalog, fetchRuns, startRun, WorkflowError, type Catalog, type RunRow } from './api'
import { confirmMessage, confirmState, copyText, type ConfirmState } from './confirm'
import { fieldErrors, formParams, initialText, serverDefaults, textFromParams, validateForm, type FormText } from './form'
import { appendPage, applyNewest, durationLabel, formatWhen, openableWorkflow, paramsSummary, workflowLabel, type HistoryState } from './history'
import { titleUrlForRun } from './open-on-title'
import { RunResult } from './RunResult'
import { useRun } from './useRun'
import './workflows.css'

const RUNNABLE = WORKFLOW_IDS.filter((id) => WORKFLOWS[id].kind === 'run')
const GUIDES = WORKFLOW_IDS.filter((id) => WORKFLOWS[id].kind === 'guide')

/** The form of one workflow, drawn from its parameters. */
export function WorkflowForm({ wf, text, errors, onChange, onSubmit, busy, available, startLabel, message }: {
  wf: Workflow
  text: FormText
  errors: Record<string, string>
  onChange: (key: string, value: string) => void
  onSubmit: () => void
  busy: boolean
  /** False when this server has no implementation of the workflow. */
  available: boolean
  startLabel: string
  message: { tone: 'ok' | 'bad'; text: string } | null
}) {
  return (
    <section className="card" aria-labelledby={`${wf.id}-title`}>
      <h1 id={`${wf.id}-title`}>{wf.label}</h1>
      <p className="muted">{wf.summary}</p>
      {!available && <p className="notice">This server cannot run this workflow.</p>}
      <form onSubmit={(e) => { e.preventDefault(); onSubmit() }} noValidate>
        {formParams(wf).map((p) => (
          <FieldControl
            key={p.key}
            id={`${wf.id}-${p.key}`}
            label={p.label}
            help={p.help}
            type={p.type}
            value={text[p.key] ?? ''}
            onChange={(v) => onChange(p.key, v)}
            error={errors[p.key]}
            disabled={busy || !available}
            extra={p.required ? <span className="chip">required</span> : undefined}
          />
        ))}
        {errors[''] && <p className="field-error" role="alert">{errors['']}</p>}
        <div className="form-actions">
          <button type="submit" disabled={busy || !available || Object.keys(errors).length > 0}>{startLabel}</button>
          {message && <span className={message.tone === 'bad' ? 'error' : 'muted'} role="status">{message.text}</span>}
        </div>
      </form>
    </section>
  )
}

/** Copies a command; says so, and says when the browser would not let it. */
export function CopyButton({ text }: { text: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  async function copy() {
    setState((await copyText(text)) ? 'copied' : 'failed')
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setState('idle'), 2000)
  }
  return (
    <button type="button" onClick={() => void copy()}>
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Could not copy: select the command' : 'Copy'}
    </button>
  )
}

/** What to run yourself: the commands, in order. The API never runs these. */
export function GuideView({ wf }: { wf: Workflow }) {
  return (
    <section className="card" aria-labelledby={`${wf.id}-title`}>
      <h1 id={`${wf.id}-title`}>{wf.label}</h1>
      <p className="muted">{wf.summary}</p>
      <p className="notice">This one is not run from here. Paste the commands into a terminal in the repository.</p>
      {(wf.guide ?? []).map((s) => (
        <div className="guide-step" key={s.title}>
          <strong>{s.title}</strong>
          <pre><code>{s.command}</code></pre>
          <CopyButton text={s.command} /> <span className="muted">{s.note}</span>
        </div>
      ))}
    </section>
  )
}

/** After a dry run: what it found, whether it can be confirmed, and the button that does it for real. */
export function ConfirmPanel({ state, summary, busy, onConfirm, label }: { state: ConfirmState; summary: string | null; busy: boolean; onConfirm: () => void; label: string }) {
  return (
    <section className="card" aria-label="Confirm">
      {summary && <p><strong>Dry run:</strong> {summary}</p>}
      <p className={state.kind === 'ready' ? 'muted' : 'notice'} role="status">{confirmMessage(state)}</p>
      <div className="form-actions">
        <button type="button" disabled={busy || state.kind !== 'ready'} onClick={onConfirm}>{label}</button>
      </div>
    </section>
  )
}

function RunView({ run, live }: { run: Run; live: boolean }) {
  const [selected, setSelected] = useState<string | null>(null)
  const working = run.status === 'running' || run.status === 'queued'
  const now = useNow(working)
  const shown = selected ?? activeStageId(run.stages)
  const stage = run.stages.find((s) => s.id === shown)
  const titleUrl = titleUrlForRun(run)
  return (
    <>
      <section className="card" aria-label="Run">
        <div className="run-head">
          <strong>{run.meta.name}{run.meta.dryRun ? ' (dry run)' : ''}</strong>
          <span className={`chip ${run.status}`}>{run.status}</span>
          <code>{run.id}</code>
          {!live && <span className="muted">reconnecting…</span>}
          {titleUrl && <a href={titleUrl}>See it on the Title page</a>}
        </div>
        {run.status === 'queued' && <p className="muted">Waiting its turn: uploads and runs go one at a time.</p>}
        <WorkflowGraph stages={run.stages} selected={shown} onSelect={setSelected} now={now} />
      </section>
      {stage && <StageDetails stage={stage} now={now} result={<RunResult stage={stage} runId={run.id} />} />}
    </>
  )
}

/** The recent runs, newest first: what ran, with what, by whom, how it went. Opening one shows it. */
export function RunHistory({ rows, status, error, now, filter, onFilter, onOpen, activeId, hasMore, onMore, loadingMore }: {
  rows: readonly RunRow[]
  status: 'loading' | 'ready' | 'error'
  error?: string
  now: number
  filter: WorkflowId | ''
  onFilter: (id: WorkflowId | '') => void
  onOpen: (row: RunRow) => void
  activeId: string | null
  hasMore: boolean
  onMore: () => void
  loadingMore: boolean
}) {
  return (
    <section className="card" aria-labelledby="history-title">
      <div className="run-head">
        <h1 id="history-title">Recent runs</h1>
        <label className="muted">
          Show{' '}
          <select value={filter} onChange={(e) => onFilter(e.target.value as WorkflowId | '')}>
            <option value="">all workflows</option>
            {RUNNABLE.map((id) => <option key={id} value={id}>{WORKFLOWS[id].label}</option>)}
          </select>
        </label>
      </div>
      {status === 'error' && <p className="notice bad">Could not load the history: {error}</p>}
      {status === 'loading' && !rows.length && <p className="muted">Loading…</p>}
      {status === 'ready' && !rows.length && <p className="muted">Nothing has run yet.</p>}
      <ul className="history">
        {rows.map((r) => {
          const openable = openableWorkflow(r.workflow) !== null
          return (
            <li key={r.id}>
              <button type="button" className="history-row" aria-current={activeId === r.id} disabled={!openable} onClick={() => onOpen(r)}>
                <span className="history-what"><strong>{workflowLabel(r.workflow)}</strong>{r.dryRun && <small> dry run</small>} <span className="muted">{paramsSummary(r)}</span></span>
                <span className={`chip ${r.status}`}>{r.status}</span>
                <span className="muted">{r.owner}</span>
                <span className="muted">{formatWhen(r.createdAt, now)}</span>
                <span className="muted">{durationLabel(r)}</span>
                {r.errorCode && <code>{r.errorCode}</code>}
              </button>
            </li>
          )
        })}
      </ul>
      {hasMore && <div className="form-actions"><button type="button" disabled={loadingMore} onClick={onMore}>{loadingMore ? 'Loading…' : 'Older runs'}</button></div>}
    </section>
  )
}

type CatalogState = { status: 'loading' } | { status: 'ready'; catalog: Catalog } | { status: 'error'; message: string }

/** Starts the standalone tasks and shows how they went, instead of a list of commands to remember. */
export default function WorkflowsPage() {
  const auth = useAuth()
  const admin = auth.status === 'signedIn' && auth.user.role === 'admin'
  const [catalog, setCatalog] = useState<CatalogState>({ status: 'loading' })
  const [selected, setSelected] = useState<WorkflowId>(RUNNABLE[0])
  const [texts, setTexts] = useState<Partial<Record<WorkflowId, FormText>>>({})
  const [runs, setRuns] = useState<Partial<Record<WorkflowId, string>>>({})
  const [filter, setFilter] = useState<WorkflowId | ''>('')
  const [history, setHistory] = useState<HistoryState & { status: 'loading' | 'ready' | 'error'; error?: string }>({ filter: '', rows: [], next: null, status: 'loading' })
  const [loadingMore, setLoadingMore] = useState(false)
  const [spent, setSpent] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({})
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)

  useEffect(() => {
    if (!admin) return
    fetchCatalog().then(
      (c) => setCatalog({ status: 'ready', catalog: c }),
      (e) => setCatalog({ status: 'error', message: e instanceof Error ? e.message : String(e) }),
    )
  }, [admin])

  const defaults = useMemo(() => serverDefaults(catalog.status === 'ready' ? catalog.catalog.bucket : null), [catalog])
  const wf = WORKFLOWS[selected]
  const text = texts[selected] ?? initialText(wf, defaults)
  const errors = { ...fieldErrors(selected, text, defaults), ...serverErrors }
  const available = catalog.status === 'ready' && catalog.catalog.runnable[selected] === true
  const gated = wf.safety === 'dry-run-then-confirm'
  const { run, live } = useRun(runs[selected] ?? null)
  const dry = gated && run?.meta.dryRun ? run : null
  const now = useNow(dry?.status === 'success', 1000)
  const checked = validateForm(selected, text, defaults)
  // The history reloads when the filter changes and whenever the run on screen changes state (it started, it finished).
  const runState = `${run?.id ?? ''}:${run?.status ?? ''}`
  useEffect(() => {
    if (!admin) return
    let current = true
    fetchRuns({ workflow: filter || null }).then(
      (page) => current && setHistory((h) => ({ ...applyNewest(h, page, filter), status: 'ready' })),
      (e) => current && setHistory((h) => ({ ...h, status: 'error', error: e instanceof Error ? e.message : String(e) })),
    )
    return () => { current = false }
  }, [admin, filter, runState])
  const clock = useNow(admin, 30_000)
  const confirm = dry ? confirmState(dry, checked.ok ? checked.params : null, now, spent.has(dry.id)) : null

  function open(row: RunRow) {
    const id = openableWorkflow(row.workflow)
    if (!id) return
    setSelected(id)
    setServerErrors({})
    setMessage(null)
    setRuns((r) => ({ ...r, [id]: row.id }))
    setTexts((t) => ({ ...t, [id]: textFromParams(WORKFLOWS[id], row.params) }))
  }

  async function olderRuns() {
    setLoadingMore(true)
    try {
      const page = await fetchRuns({ before: history.next, workflow: filter || null })
      setHistory((h) => ({ ...h, rows: appendPage(h.rows, page.runs), next: page.next }))
    } catch (e) {
      setHistory((h) => ({ ...h, status: 'error', error: e instanceof Error ? e.message : String(e) }))
    } finally {
      setLoadingMore(false)
    }
  }

  function select(id: WorkflowId) {
    setSelected(id)
    setServerErrors({})
    setMessage(null)
  }

  async function start(confirmId?: string) {
    if (!checked.ok) {
      setServerErrors(checked.errors)
      return
    }
    setBusy(true)
    setMessage(null)
    setServerErrors({})
    try {
      const started = await startRun(selected, confirmId ? { ...checked.params, confirm: confirmId } : checked.params)
      setRuns((r) => ({ ...r, [selected]: started.id }))
      if (confirmId) setSpent((x) => new Set(x).add(confirmId))
    } catch (e) {
      if (!(e instanceof WorkflowError)) throw e
      if (e.kind === 'invalid' && e.errors) setServerErrors(e.errors)
      if (confirmId && e.kind === 'refused' && /already used/.test(e.message)) setSpent((x) => new Set(x).add(confirmId))
      setMessage({ tone: 'bad', text: e.message })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="app upload-page workflows-page">
      <NavBar current="workflows" />
      {!admin ? (
        <main className="wfp-main">
          <section className="card"><h1>Workflows</h1><p className="muted">Only an admin can run workflows.</p></section>
        </main>
      ) : (
        <main className="wfp-main">
          <nav className="wfp-list" aria-label="Workflows">
            <h2>Run from here</h2>
            {RUNNABLE.map((id) => (
              <button key={id} type="button" className="wfp-item" aria-current={selected === id} onClick={() => select(id)}>
                {WORKFLOWS[id].label}
                {catalog.status === 'ready' && catalog.catalog.runnable[id] !== true && <small>not on this server</small>}
              </button>
            ))}
            <h2>Run yourself</h2>
            {GUIDES.map((id) => (
              <button key={id} type="button" className="wfp-item" aria-current={selected === id} onClick={() => select(id)}>
                {WORKFLOWS[id].label}
              </button>
            ))}
          </nav>
          <div className="wfp-body">
            {catalog.status === 'error' && <p className="notice bad">Could not load the workflows: {catalog.message}</p>}
            {wf.kind === 'guide' ? (
              <GuideView wf={wf} />
            ) : (
              <>
                <WorkflowForm
                  wf={wf}
                  text={text}
                  errors={errors}
                  onChange={(key, v) => { setTexts((t) => ({ ...t, [selected]: { ...text, [key]: v } })); setServerErrors({}) }}
                  onSubmit={() => void start()}
                  busy={busy}
                  available={available}
                  startLabel={gated ? 'Dry run' : 'Run'}
                  message={message}
                />
                {run && <RunView key={run.id} run={run} live={live} />}
                {dry && confirm && (
                  <ConfirmPanel
                    state={confirm}
                    summary={dry.stages.find((st) => st.status === 'success')?.summary ?? null}
                    busy={busy}
                    onConfirm={() => void start(dry.id)}
                    label={`Confirm: ${wf.label.toLowerCase()}`}
                  />
                )}
              </>
            )}
            <RunHistory
              rows={history.rows}
              status={history.status}
              error={history.error}
              now={clock}
              filter={filter}
              onFilter={setFilter}
              onOpen={open}
              activeId={run?.id ?? null}
              hasMore={history.next !== null}
              onMore={() => void olderRuns()}
              loadingMore={loadingMore}
            />
          </div>
        </main>
      )}
    </div>
  )
}

