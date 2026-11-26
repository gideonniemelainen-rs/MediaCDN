import type { Params } from '@shared/workflows.ts'
import { useEffect, useState } from 'react'
import { INDEXED_DELIVERIES, deliveryBase, isEnabled } from '../deliveries'
import { loadIndex, streamsFor } from '../indexStore'
import type { Run } from '../upload/types'
import { activeStageId, describeStage, statusWord } from '../upload/format'
import { startRun, WorkflowError } from '../workflows/api'
import { confirmMessage, confirmState, type ConfirmState } from '../workflows/confirm'
import { RunResult } from '../workflows/RunResult'
import { useRun } from '../workflows/useRun'
import { benchProblem, benchTargets, publishProblem, type BenchTargets, type DeliveryOffer } from './actions'
import type { TitleDetail } from './types'

type Message = { tone: 'ok' | 'bad'; text: string } | null

/** A run's progress in a few lines: its status, each stage, and the result of the one that matters now. */
export function RunStatus({ run, live, now }: { run: Run; live: boolean; now: number }) {
  const shown = run.stages.find((s) => s.id === activeStageId(run.stages))
  return (
    <div className="run-status">
      <p>
        <span className={`pill ${run.status}`}>{run.status}</span> <code>{run.id}</code>
        {run.meta.dryRun && <> dry run</>}
        {!live && <span className="muted"> reconnecting…</span>}
      </p>
      <ol className="run-stages">
        {run.stages.map((s) => (
          <li key={s.id} aria-label={describeStage(s, now)}>
            <span className="muted">{statusWord(s.status)}</span> {s.label}
            {s.summary && <span className="muted"> · {s.summary}</span>}
          </li>
        ))}
      </ol>
      {shown && <RunResult stage={shown} runId={run.id} />}
    </div>
  )
}

interface CardProps {
  title: string
  summary: string
  /** Why it cannot be started, or null. */
  problem: string | null
  children?: React.ReactNode
}
function ActionCard({ title, summary, problem, children }: CardProps) {
  return (
    <section className="card action" aria-label={title}>
      <h3>{title}</h3>
      <p className="muted">{summary}</p>
      {problem ? <p className="notice">{problem}</p> : children}
    </section>
  )
}

/** Publish to S3: a dry run first, then a Confirm of that dry run, as the workflow insists. */
export function PublishCard({ problem, run, live, now, busy, message, confirm, onDryRun, onConfirm }: {
  problem: string | null
  run: Run | null
  live: boolean
  now: number
  busy: boolean
  message: Message
  confirm: ConfirmState | null
  onDryRun: () => void
  onConfirm: () => void
}) {
  return (
    <ActionCard title="Publish to S3" summary="Uploads this Title's local files to the bucket in Settings, segments first and manifests last, then rebuilds the title index. It always shows a dry run first." problem={problem}>
      <div className="form-actions">
        <button type="button" disabled={busy} onClick={onDryRun}>{run?.meta.dryRun ? 'Dry run again' : 'Dry run'}</button>
        {confirm?.kind === 'ready' && <button type="button" disabled={busy} onClick={onConfirm}>Confirm and upload</button>}
        {message && <span className={message.tone === 'bad' ? 'error' : 'muted'} role="status">{message.text}</span>}
      </div>
      {confirm && <p className="muted">{confirmMessage(confirm)}</p>}
      {run && <RunStatus run={run} live={live} now={now} />}
    </ActionCard>
  )
}

/** Benchmark across the Deliveries that serve the Title. */
export function BenchmarkCard({ problem, targets, run, live, now, busy, message, onRun, onSeeAnalysis }: {
  problem: string | null
  targets: BenchTargets | null
  run: Run | null
  live: boolean
  now: number
  busy: boolean
  message: Message
  onRun: () => void
  onSeeAnalysis: () => void
}) {
  return (
    <ActionCard title="Benchmark" summary="Fetches this Title through every Delivery that serves it, alternating rounds, and compares latency, throughput and cache behaviour. The report is kept with the Title." problem={problem}>
      {targets && (
        <ul className="targets">
          {targets.targets.map((t) => <li key={t}><code>{t}</code></li>)}
          {targets.skipped.map((s) => <li key={s.delivery} className="muted">{s.reason}</li>)}
        </ul>
      )}
      <div className="form-actions">
        <button type="button" disabled={busy || !targets} onClick={onRun}>Run the benchmark</button>
        {run?.status === 'success' && <button type="button" onClick={onSeeAnalysis}>See it in Delivery analysis</button>}
        {message && <span className={message.tone === 'bad' ? 'error' : 'muted'} role="status">{message.text}</span>}
      </div>
      {run && <RunStatus run={run} live={live} now={now} />}
    </ActionCard>
  )
}

/** What each Delivery offers of this Title: the indexes are loaded (once each) and read. */
async function gatherOffers(titleId: string): Promise<DeliveryOffer[]> {
  await Promise.all(INDEXED_DELIVERIES.filter(isEnabled).map((d) => loadIndex(d).catch(() => {})))
  return INDEXED_DELIVERIES.map((delivery) => ({
    delivery,
    enabled: isEnabled(delivery),
    base: deliveryBase(delivery),
    offers: streamsFor(delivery).some((s) => s.id === `${titleId}-hls`),
  }))
}

const failure = (e: unknown): { tone: 'bad'; text: string } => ({ tone: 'bad', text: e instanceof WorkflowError ? e.message : e instanceof Error ? e.message : String(e) })

/** The actions on a Title, for an admin (the workflows behind them are admin only). */
export function TitleActions({ title, onSeeAnalysis }: { title: TitleDetail; onSeeAnalysis: () => void }) {
  const [offers, setOffers] = useState<DeliveryOffer[] | null>(null)
  const [pubId, setPubId] = useState<string | null>(null)
  const [benchId, setBenchId] = useState<string | null>(null)
  const [spent, setSpent] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [pubMessage, setPubMessage] = useState<Message>(null)
  const [benchMessage, setBenchMessage] = useState<Message>(null)
  const [now, setNow] = useState(() => Date.now())
  const pub = useRun(pubId)
  const bench = useRun(benchId)
  const active = pub.run?.status === 'running' || pub.run?.status === 'queued' || bench.run?.status === 'running' || bench.run?.status === 'queued'

  useEffect(() => {
    let current = true
    gatherOffers(title.id).then((o) => current && setOffers(o))
    return () => {
      current = false
    }
  }, [title.id])
  // A countdown on a dry run's validity needs a clock; nothing else does.
  useEffect(() => {
    if (pub.run?.status !== 'success') return
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [pub.run?.status])

  const targets = offers ? benchTargets(offers) : null
  const dry = pub.run?.meta.dryRun ? pub.run : null
  // The parameters are the dry run's own (the server filled in the bucket), so a confirm names exactly what was shown.
  const confirm = dry ? confirmState(dry, dry.meta.params as Params, now, spent.has(dry.id)) : null

  async function start(workflow: 'upload-s3' | 'bench', p: Params, set: (id: string) => void, say: (m: Message) => void, spend?: string) {
    setBusy(true)
    say(null)
    try {
      const run = await startRun(workflow, p)
      set(run.id)
      if (spend) setSpent((s) => new Set(s).add(spend))
    } catch (e) {
      say(failure(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <h2>Actions</h2>
      {active && <p className="muted">Uploads and runs go one at a time, so a run may wait for the one before it.</p>}
      <PublishCard
        problem={publishProblem(title.local.present)}
        run={pub.run}
        live={pub.live}
        now={now}
        busy={busy}
        message={pubMessage}
        confirm={confirm}
        onDryRun={() => void start('upload-s3', { slug: title.id }, setPubId, setPubMessage)}
        onConfirm={() => dry && void start('upload-s3', { ...(dry.meta.params as Params), confirm: dry.id }, setPubId, setPubMessage, dry.id)}
      />
      <BenchmarkCard
        problem={targets ? benchProblem(title.local.present, targets) : title.local.present ? null : benchProblem(false, { targets: [], skipped: [] })}
        targets={targets}
        run={bench.run}
        live={bench.live}
        now={now}
        busy={busy}
        message={benchMessage}
        onRun={() => targets && void start('bench', { slug: title.id, targets: targets.targets }, setBenchId, setBenchMessage)}
        onSeeAnalysis={onSeeAnalysis}
      />
    </>
  )
}
