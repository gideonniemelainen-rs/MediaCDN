import type { ReactNode } from 'react'
import { formatBytes, formatDuration, stageElapsed, statusWord } from './format'
import type {
  LadderResult, NormaliseResult, PackageResult, ProbeResult, PublishResult, S3IndexResult, S3ReviewResult, S3UploadResult, Stage, UploadResult, ValidateResult, VerifyResult,
} from './types'

export function Rows({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="kv">
      {rows.map(([k, v]) => (
        <div key={k} className="kv-row">
          <dt>{k}</dt>
          <dd>{v}</dd>
        </div>
      ))}
    </dl>
  )
}

const fps = (n: number) => `${Number(n.toFixed(2))} fps`

function Upload({ r }: { r: UploadResult }) {
  return <Rows rows={[['File', r.name], ['Size', formatBytes(r.bytes)], ['Rate', `${r.mbPerSecond} MB/s`], ['sha256', <code key="h">{r.sha256.slice(0, 16)}…</code>]]} />
}

function Probe({ r }: { r: ProbeResult }) {
  const { info } = r
  const v = info.video
  return (
    <Rows
      rows={[
        ['Container', info.container],
        ['Duration', `${info.duration.toFixed(1)} s`],
        ...(v
          ? ([
              ['Video', `${v.codec}, ${v.displayWidth}×${v.displayHeight}${v.rotation ? ` (rotated ${v.rotation}°)` : ''}`],
              ['Frame rate', v.vfr ? `variable, averaging ${fps(v.avgFps)}` : fps(v.rFps)],
              ['Pixel format', `${v.pixFmt}, ${v.bitDepth}-bit${v.hdr ? ', HDR' : ''}${v.interlaced ? ', interlaced' : ''}`],
            ] as [string, ReactNode][])
          : []),
        ['Audio', info.audio.length ? info.audio.map((a) => `${a.codec} ${a.channels}ch ${a.sampleRate} Hz`).join('; ') : 'none'],
      ]}
    />
  )
}

function Validate({ r }: { r: ValidateResult }) {
  return (
    <>
      {r.errors.map((e) => (
        <p key={e.code} className="note bad">
          <code>{e.code}</code> {e.message}
          {e.detail ? ` (${e.detail})` : ''}
        </p>
      ))}
      {r.warnings.length === 0 && r.errors.length === 0 && <p className="note">No warnings.</p>}
      {r.warnings.map((w) => (
        <p key={w.code} className="note warn">
          <code>{w.code}</code> {w.detail ?? ''}
        </p>
      ))}
    </>
  )
}

function Normalise({ r }: { r: NormaliseResult }) {
  const d = r.decisions
  return (
    <Rows
      rows={[
        ['Frame rate', `${fps(d.sourceFps)} → ${d.fps} fps constant`],
        ['Audio', d.audio.synthesised ? 'none in source, silence added' : `track ${d.audio.track} of ${d.audio.tracks}, stereo`],
        ['Colour', d.tonemapped ? 'HDR tonemapped to SDR BT.709' : '8-bit SDR BT.709'],
        ['Orientation', d.rotated ? `rotated ${d.rotated}°` : 'as recorded'],
        ['Loudness', d.loudnorm],
        ['Mezzanine', formatBytes(r.mezzanineBytes)],
        ['Job', <code key="k">{r.key}</code>],
      ]}
    />
  )
}

function Ladder({ r }: { r: LadderResult }) {
  if (r.fixed) return <Rows rows={[['Ladder', 'fixed table'], ...(r.reason ? ([['Why', r.reason]] as [string, ReactNode][]) : [])]} />
  const measured = new Map((r.measured ?? []).map((m) => [m.height, m.kbps]))
  return (
    <>
      <table className="rungs">
        <thead>
          <tr><th>Rung</th><th>Measured</th><th>Ladder</th></tr>
        </thead>
        <tbody>
          {r.rungs.map((g) => (
            <tr key={g.height}><td>{g.height}p</td><td>{measured.has(g.height) ? `${measured.get(g.height)} kbps` : '–'}</td><td>{g.kbps} kbps</td></tr>
          ))}
        </tbody>
      </table>
      <Rows
        rows={[
          ['Content', r.class === 'screen' ? 'screen-like: flat areas, little motion' : 'film-like: continuous motion and detail'],
          ...(r.bpp !== undefined ? ([['Complexity', `${r.bpp} bits per pixel per frame at 720p`]] as [string, ReactNode][]) : []),
          ...(r.crf !== undefined ? ([['Quality', `CRF ${r.crf}, peaks capped at 1.5× the rung rate`]] as [string, ReactNode][]) : []),
          ...(r.sampledSeconds !== undefined ? ([['Sampled', `${r.sampledSeconds} s of the title`]] as [string, ReactNode][]) : []),
          ...(r.dropped?.length ? ([['Left out', r.dropped.map((d) => `${d.height}p: ${d.reason}`).join('; ')]] as [string, ReactNode][]) : []),
        ]}
      />
    </>
  )
}

function Package({ r }: { r: PackageResult }) {
  return (
    <>
      <table className="rungs">
        <thead>
          <tr><th>Rung</th><th>Video bitrate</th></tr>
        </thead>
        <tbody>
          {r.rungs.map((g) => (
            <tr key={g.height}><td>{g.height}p</td><td>{g.kbps} kbps</td></tr>
          ))}
        </tbody>
      </table>
      <Rows rows={[['Packager', r.packager === 'shaka' ? 'Shaka Packager (CMAF)' : 'ffmpeg'], ['Output size', formatBytes(r.bytes)]]} />
    </>
  )
}

export function Verify({ r }: { r: VerifyResult }) {
  return (
    <ul className="checks">
      {r.checks.map((c) => (
        <li key={c.name} className={c.ok ? 'ok' : 'bad'}>
          <span aria-hidden="true">{c.ok ? '✓' : '✗'}</span> {c.name}
          {c.detail && <small> {c.detail}</small>}
          <span className="sr-only">{c.ok ? ' passed' : ' failed'}</span>
        </li>
      ))}
    </ul>
  )
}

function Publish({ r }: { r: PublishResult }) {
  return <Rows rows={[['Title id', <code key="i">{r.id}</code>], ['Directory', r.path], ['HLS', r.urls.hls], ['DASH', r.urls.dash]]} />
}

function S3Review({ r }: { r: S3ReviewResult }) {
  return (
    <Rows
      rows={[
        ['Destination', <code key="d">{r.destination}</code>],
        ['Files', String(r.files)],
        ...(r.size ? ([['Size', r.size]] as [string, ReactNode][]) : []),
        ['Already in the bucket', r.exists === null ? 'unknown' : r.exists ? 'yes: files that differ are replaced' : 'no'],
        ...(r.decision ? ([['Decision', r.decision === 'confirmed' ? `confirmed${r.by ? ` by ${r.by}` : ''}` : `declined${r.by ? ` by ${r.by}` : ''}`]] as [string, ReactNode][]) : []),
      ]}
    />
  )
}

function S3Upload({ r }: { r: S3UploadResult }) {
  return <Rows rows={[['Destination', <code key="d">{r.destination}</code>], ['Files', String(r.files)]]} />
}

function S3Index({ r }: { r: S3IndexResult }) {
  return <Rows rows={[['Titles in the index', String(r.titles)]]} />
}

// The field each stage's result must carry to be shown. A failed stage's result may be just
// `{ code }` (a probe that could not read the file, say), which these components cannot render.
const REQUIRES: Record<string, string> = {
  upload: 'bytes', probe: 'info', validate: 'warnings', normalise: 'decisions', ladder: 'rungs', package: 'rungs', verify: 'checks', publish: 'urls',
  's3-review': 'destination', 's3-upload': 'destination', 's3-index': 'titles',
}

function Result({ stage }: { stage: Stage }) {
  const r = stage.result
  if (!r) return null
  const need = REQUIRES[stage.id]
  if (need && !(need in r)) return null
  switch (stage.id) {
    case 'upload': return <Upload r={r as unknown as UploadResult} />
    case 'probe': return <Probe r={r as unknown as ProbeResult} />
    case 'validate': return <Validate r={r as unknown as ValidateResult} />
    case 'normalise': return <Normalise r={r as unknown as NormaliseResult} />
    case 'ladder': return <Ladder r={r as unknown as LadderResult} />
    case 'package': return <Package r={r as unknown as PackageResult} />
    case 'verify': return <Verify r={r as unknown as VerifyResult} />
    case 'publish': return <Publish r={r as unknown as PublishResult} />
    case 's3-review': return <S3Review r={r as unknown as S3ReviewResult} />
    case 's3-upload': return <S3Upload r={r as unknown as S3UploadResult} />
    case 's3-index': return <S3Index r={r as unknown as S3IndexResult} />
    default: return <pre className="log">{JSON.stringify(r, null, 2)}</pre>
  }
}

/**
 * The selected stage's outcome: what it decided, what it found, and the tail of its log. The result panel is the upload
 * pipeline's (keyed by its stage ids) unless `result` is given: a workflow run's stages reuse names like `probe` and
 * `package` for other things, so a run passes its own.
 */
export function StageDetails({ stage, now, result }: { stage: Stage; now: number; result?: ReactNode }) {
  const t = stageElapsed(stage, now)
  const failure = stage.status === 'failed' ? (stage.result as { code?: string } | null)?.code : undefined
  // A failed validate lists its errors below, so repeating the first one as the summary says it twice.
  const errorsListed = stage.id === 'validate' && ((stage.result as { errors?: unknown[] } | null)?.errors?.length ?? 0) > 0
  return (
    <section className="detail" aria-label={`${stage.label} details`}>
      <header className="detail-head">
        <h2>{stage.label}</h2>
        <span className={`chip ${stage.status}`}>{statusWord(stage.status)}</span>
        {t !== null && <span className="muted">{formatDuration(t)}</span>}
        {stage.status === 'running' && stage.progress !== null && <span className="muted">{Math.round(stage.progress * 100)}%</span>}
      </header>
      {stage.summary && !errorsListed && <p className={stage.status === 'failed' ? 'note bad' : 'summary'}>{failure && <code>{failure}</code>} {stage.summary}</p>}
      {stage.status === 'queued' && <p className="muted">Waiting for earlier stages.</p>}
      {stage.status === 'skipped' && <p className="muted">Skipped because an earlier stage failed.</p>}
      {result === undefined ? <Result stage={stage} /> : result}
      {stage.log.length > 0 && <pre className="log" aria-label="Log">{stage.log.join('\n')}</pre>}
    </section>
  )
}
