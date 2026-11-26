import { useCallback, useEffect, useState } from 'react'
import { useAuth } from '../auth/useAuth'
import { formatAge } from '../history/format'
import NavBar from '../NavBar'
import { formatBytes } from '../upload/format'
import { TitleActions } from './TitleActions'
import { TitleRetention } from './TitleRetention'
import { DeliveryAnalysisView, UploadAnalysisView } from './AnalysisViews'
import { fetchAnalysis, fetchTitle, fetchTitles, TitleError } from './api'
import { describeEvent, livesLabel, localLabel, playerHref, s3Label, titleHref, titleIdFrom } from './format'
import type { TitleDetail, TitleSummary } from './types'
import './titles.css'

type Load<T> = { state: 'loading' } | { state: 'error'; message: string; kind?: TitleError['kind'] } | { state: 'ready'; value: T }

function useLoad<T>(load: () => Promise<T>): [Load<T>, () => void] {
  const [result, setResult] = useState<Load<T>>({ state: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let current = true
    load().then(
      (value) => current && setResult({ state: 'ready', value }),
      (e) => current && setResult({ state: 'error', message: e instanceof Error ? e.message : String(e), kind: e instanceof TitleError ? e.kind : undefined }),
    )
    return () => {
      current = false
    }
  }, [load, attempt])
  const reload = useCallback(() => {
    setResult({ state: 'loading' })
    setAttempt((n) => n + 1)
  }, [])
  return [result, reload]
}

/** The list: every Title this person may see, with where it lives. */
export function TitleTable({ titles, now, isAdmin }: { titles: TitleSummary[]; now: number; isAdmin: boolean }) {
  if (titles.length === 0) return <p className="muted">No Titles yet. Upload a video, or package a sample, and it will be listed here.</p>
  return (
    <table className="history titles">
      <thead>
        <tr>
          <th>Title</th>
          <th>Made</th>
          <th>Lives in</th>
          <th className="num">Local size</th>
          <th className="num">Kept to repackage</th>
          <th className="num">Uploads</th>
          <th className="num">Benchmarks</th>
          <th>Last benchmark</th>
        </tr>
      </thead>
      <tbody>
        {titles.map((t) => (
          <tr key={t.id}>
            <td className="name">
              <a href={titleHref(t.id)}>{t.id}</a> {t.source === 'sample' && <span className="chip">sample</span>}
            </td>
            <td>{t.createdAt === null ? <span className="muted">{isAdmin ? 'no upload' : 'sample'}</span> : formatAge(t.createdAt, now)}</td>
            <td>{livesLabel(t, now)}</td>
            <td className="num">{t.local.present ? formatBytes(t.local.bytes) : ''}</td>
            <td className="num">{t.keptBytes ? formatBytes(t.keptBytes) : ''}</td>
            <td className="num">{t.uploads}</td>
            <td className="num">{t.benchmarks}</td>
            <td>{t.lastBenchmark === null ? <span className="muted">never</span> : formatAge(t.lastBenchmark, now)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** One Title: where it lives, and what has happened to it, newest first. */
export function TitleOverview({ title, now }: { title: TitleDetail; now: number }) {
  const watch = playerHref(title)
  return (
    <>
      <dl className="facts">
        <div>
          <dt>Local origin</dt>
          <dd>{localLabel(title)}</dd>
        </div>
        <div>
          <dt>S3</dt>
          <dd>{s3Label(title, now)}</dd>
        </div>
        <div>
          <dt>Source</dt>
          <dd>{title.source === 'upload' ? 'uploaded' : 'a sample from the repo'}</dd>
        </div>
      </dl>
      {watch && (
        <p>
          <a className="button-link" href={watch}>Watch in the Player</a>
        </p>
      )}
      <h2>Events</h2>
      {title.events.length === 0 ? (
        <p className="muted">Nothing recorded for this Title yet.</p>
      ) : (
        <ol className="events">
          {title.events.map((e) => (
            <li key={`${e.type}-${e.id}`}>
              <span className="when" title={new Date(e.at).toLocaleString()}>{formatAge(e.at, now)}</span>
              <span className="what">{describeEvent(e)}</span>
              <span className="by muted">{e.owner}</span>
            </li>
          ))}
        </ol>
      )}
    </>
  )
}

export type Tab = 'overview' | 'upload' | 'delivery'
const TABS: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'upload', label: 'Upload analysis' },
  { id: 'delivery', label: 'Delivery analysis' },
]

/** The analysis behind one of the two analysis tabs. It is fetched when the tab is first opened, not with the Title. */
function AnalysisTab({ id, kind, now }: { id: string; kind: 'upload' | 'delivery'; now: number }) {
  const load = useCallback(() => fetchAnalysis(id), [id])
  const [result, reload] = useLoad(load)
  if (result.state === 'loading') return <p className="muted">Loading…</p>
  if (result.state === 'error') {
    return (
      <p className="auth-error" role="alert">
        {result.message} <button type="button" onClick={reload}>Retry</button>
      </p>
    )
  }
  return kind === 'upload' ? <UploadAnalysisView analysis={result.value} now={now} /> : <DeliveryAnalysisView analysis={result.value} now={now} />
}

/** The tab strip. Only the open tab's panel is drawn. */
export function TabStrip({ tab, onChange }: { tab: Tab; onChange: (t: Tab) => void }) {
  return (
    <div className="tabs" role="tablist" aria-label="Title">
      {TABS.map((t) => (
        <button key={t.id} type="button" role="tab" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls="tab-panel" onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  )
}

function TitleView({ id, now, isAdmin }: { id: string; now: number; isAdmin: boolean }) {
  const load = useCallback(() => fetchTitle(id), [id])
  const [result, reload] = useLoad(load)
  const [tab, setTab] = useState<Tab>('overview')
  return (
    <section aria-labelledby="title-h">
      <p><a href="/titles/">All Titles</a></p>
      <h1 id="title-h">{id}</h1>
      {result.state === 'loading' && <p className="muted">Loading…</p>}
      {result.state === 'error' && (
        <p className="auth-error" role="alert">
          {result.message} {result.kind !== 'notFound' && <button type="button" onClick={reload}>Retry</button>}
        </p>
      )}
      {result.state === 'ready' && (
        <>
          <TabStrip tab={tab} onChange={setTab} />
          <div role="tabpanel" id="tab-panel" aria-labelledby={`tab-${tab}`}>
            {tab === 'overview' ? (
              <>
                <TitleOverview title={result.value} now={now} />
                <TitleActions title={result.value} isAdmin={isAdmin} onSeeAnalysis={() => setTab('delivery')} />
                <TitleRetention title={result.value} onChanged={reload} />
              </>
            ) : (
              <AnalysisTab id={id} kind={tab} now={now} />
            )}
          </div>
        </>
      )}
    </section>
  )
}

function TitleList({ now, isAdmin }: { now: number; isAdmin: boolean }) {
  const [result, reload] = useLoad(fetchTitles)
  return (
    <section aria-labelledby="titles-h">
      <h1 id="titles-h">Titles</h1>
      {result.state === 'loading' && <p className="muted">Loading…</p>}
      {result.state === 'error' && (
        <p className="auth-error" role="alert">
          {result.message} <button type="button" onClick={reload}>Retry</button>
        </p>
      )}
      {result.state === 'ready' && <TitleTable titles={result.value} now={now} isAdmin={isAdmin} />}
    </section>
  )
}

export default function TitlesPage() {
  const auth = useAuth()
  const isAdmin = auth.status === 'signedIn' && auth.user.role === 'admin'
  const [now] = useState(() => Date.now())
  const id = titleIdFrom(window.location.search)
  return (
    <div className="app">
      <NavBar current="titles" />
      <main className="analysis titles-page">{id ? <TitleView id={id} now={now} isAdmin={isAdmin} /> : <TitleList now={now} isAdmin={isAdmin} />}</main>
    </div>
  )
}
