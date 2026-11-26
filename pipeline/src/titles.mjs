// Titles, derived. A Title has no record of its own: it is an id that names origin/<id>/, an upload's output, the parameters of a
// workflow run, and the stream a benchmark played. This module joins those into one view and decides who may see which.
//
// Interface: `createTitles({ origin, work, records, reports, mezzaninePath })`, then `list(user)`, `get(user, id)`,
// `analysis(user, id)`, `keptSource(user, id)` (the uploaded file a Title can be packaged again from), `removeKept(user, id)` and
// `removeLocal(user, id)` (retention.mjs does the disk work; who may do it is decided here); and `titleOfStream`.
// `records` is `{ uploads(), workflowRuns(), benchmarkSessions(), uploadSnapshot(id) }` (db/title-records.mjs, or a stub);
// `reports` is `{ get(runId) }` (run-reports.mjs). It never calls AWS: where a
// Title is in S3 is what a successful upload to S3 (the upload's own stages or the workflow) recorded, nothing is listed live.
import { readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { DASH_MANIFEST, HLS_MASTER } from '../../shared/src/title-layout.ts'
import { createRetention } from './retention.mjs'

/**
 * The Title a stream id belongs to. Streams are `<id>-hls`, `<id>-dash` and `live-<id>`. A Title whose own id looks decorated
 * resolves to itself first; otherwise only a decoration-stripped candidate that is a known Title counts, so an id is never guessed.
 */
export function titleOfStream(streamId, known) {
  const candidates = [streamId, streamId.replace(/^live-/, ''), streamId.replace(/-(hls|dash)$/, ''), streamId.replace(/^live-/, '').replace(/-(hls|dash)$/, '')]
  return candidates.find((c) => known.has(c)) ?? null
}

/** The byte size of the files directly in `dir`, or null when it is not a directory. A Title's folder is flat. */
async function dirSize(dir) {
  let names
  try {
    names = await readdir(dir)
  } catch {
    return null
  }
  const sizes = await Promise.all(names.map((n) => stat(join(dir, n)).then((s) => (s.isFile() ? s.size : 0), () => 0)))
  return { files: names.length, bytes: sizes.reduce((a, b) => a + b, 0), names }
}

/** Folders of `origin` that hold a packaged Title (a master playlist or a DASH manifest), with their sizes. */
async function localTitles(origin) {
  let names
  try {
    names = await readdir(origin)
  } catch {
    return new Map()
  }
  const found = await Promise.all(names.map(async (id) => [id, await dirSize(join(origin, id))]))
  return new Map(found.filter(([, d]) => d && (d.names.includes(HLS_MASTER) || d.names.includes(DASH_MANIFEST))).map(([id, d]) => [id, { files: d.files, bytes: d.bytes }]))
}

const titleOfRun = (run) => run.params?.slug ?? run.params?.id ?? null
const newest = (events) => events.reduce((m, e) => Math.max(m, e.at ?? 0), 0) || null

/** How many uploads and benchmark runs an analysis reads: the latest, since each needs a snapshot or a report. */
const ANALYSED = 20

/** One upload's performance, from its job snapshot: where the time went, and what the stages decided. */
function uploadAnalysis(event, job) {
  const stages = job.stages.map((s) => ({
    id: s.id, label: s.label, status: s.status, summary: s.summary ?? null,
    durationMs: s.startedAt && s.endedAt ? s.endedAt - s.startedAt : null,
  }))
  const result = (id) => job.stages.find((s) => s.id === id)?.result
  const ladder = result('ladder')
  const validate = result('validate')
  const packaged = result('package')
  return {
    id: event.id, at: event.at, status: event.status, durationMs: event.durationMs, owner: event.owner, name: event.name,
    options: event.options, bytes: job.meta?.bytes ?? null,
    stages,
    ladder: ladder ? { fixed: ladder.fixed ?? null, reason: ladder.reason ?? null, class: ladder.class ?? null, rungs: ladder.rungs ?? [] } : null,
    warnings: validate?.warnings ?? [],
    packager: packaged?.packager ?? null,
    packagedBytes: packaged?.bytes ?? null,
  }
}

export function createTitles({ origin, work, records, reports, mezzaninePath }) {
  const retention = createRetention({ origin, work, mezzaninePath })
  /** Every Title any record or folder mentions, with all its events, before anyone's visibility is applied. */
  async function gather() {
    const [local, uploads, runs, sessions] = await Promise.all([localTitles(origin), records.uploads(), records.workflowRuns(), records.benchmarkSessions()])
    const known = new Set([...local.keys(), ...uploads.map((u) => u.outputId), ...runs.map(titleOfRun).filter(Boolean)])
    const titles = new Map()
    const at = (id) => {
      if (!titles.has(id)) titles.set(id, { id, local: local.get(id) ?? null, events: [], uploaders: new Set(), s3At: null, sources: [] })
      return titles.get(id)
    }
    for (const id of local.keys()) at(id)
    for (const u of uploads) {
      const t = at(u.outputId)
      t.uploaders.add(u.userId)
      t.sources.push({ uploadId: u.id, userId: u.userId, at: u.at, status: u.status, name: u.name, bytes: u.bytes, sha256: u.sha256 })
      t.events.push({ type: 'upload', id: u.id, at: u.at, status: u.status, owner: u.owner, userId: u.userId, name: u.name, durationMs: u.durationMs, options: u.options, s3: u.s3 })
      if (u.s3) t.s3At = Math.max(t.s3At ?? 0, u.at)
    }
    for (const r of runs) {
      const id = titleOfRun(r)
      if (!id) continue
      const t = at(id)
      t.events.push({ type: 'run', id: r.id, at: r.at, status: r.status, owner: r.owner, userId: r.userId, workflow: r.workflow, dryRun: r.dryRun, durationMs: r.durationMs })
      if (r.workflow === 'upload-s3' && !r.dryRun && r.status === 'success') t.s3At = Math.max(t.s3At ?? 0, r.at)
    }
    // One benchmark event per run, with the Deliveries it played this Title through.
    const byRun = new Map()
    for (const s of sessions) {
      const id = titleOfStream(s.streamId, known)
      if (!id) continue
      const key = `${id}\0${s.runId}`
      const e = byRun.get(key) ?? { type: 'benchmark', id: s.runId, at: s.at, owner: s.owner, userId: s.userId, deliveries: [], title: id }
      if (!e.deliveries.includes(s.delivery)) e.deliveries.push(s.delivery)
      byRun.set(key, e)
    }
    for (const { title, ...e } of byRun.values()) at(title).events.push(e)
    for (const t of titles.values()) t.events.sort((a, b) => (b.at ?? 0) - (a.at ?? 0))
    return titles
  }

  /** A Title with no upload is a sample (its source came from media/sources.json): anyone may see it. Otherwise: its uploaders and admins. */
  const visible = (user, t) => {
    if (user.role === 'admin') return true
    return t.uploaders.size ? t.uploaders.has(user.id) : t.local !== null
  }
  const scoped = (user, t) => (user.role === 'admin' ? t.events : t.events.filter((e) => e.userId === user.id))

  const summary = (user, t) => {
    const events = scoped(user, t)
    const benchmarks = events.filter((e) => e.type === 'benchmark')
    return {
      id: t.id,
      source: t.uploaders.size ? 'upload' : 'sample',
      local: t.local ? { present: true, ...t.local } : { present: false },
      s3: t.s3At ? { known: true, present: true, at: t.s3At } : { known: false, present: false },
      createdAt: newest(events.filter((e) => e.type === 'upload')),
      uploads: events.filter((e) => e.type === 'upload').length,
      runs: events.filter((e) => e.type === 'run').length,
      benchmarks: benchmarks.length,
      lastBenchmark: newest(benchmarks),
    }
  }

  /** The uploads of a Title whose files `user` may let go of: their own, or all for an admin. */
  const ownSources = (user, t) => t.sources.filter((x) => user.role === 'admin' || x.userId === user.id)

  /** The newest successful upload of the Title that `user` may use whose file is still on disk, with where the file is. */
  async function findKept(user, t) {
    if (!work) return null
    for (const u of t.sources.filter((x) => x.status === 'success' && (user.role === 'admin' || x.userId === user.id)).sort((a, b) => b.at - a.at)) {
      const dir = join(work, 'uploads', u.uploadId)
      const name = (await readdir(dir).catch(() => [])).find((n) => /^source(\.[A-Za-z0-9]{1,5})?$/.test(n))
      if (name) return { ...u, file: join(dir, name) }
    }
    return null
  }

  return {
    /** The Titles `user` may see, most recently active first. */
    async list(user) {
      const titles = await gather()
      const shown = [...titles.values()].filter((t) => visible(user, t))
      const kept = await Promise.all(shown.map((t) => retention.measure(ownSources(user, t))))
      return shown.map((t, i) => ({ ...summary(user, t), keptBytes: kept[i].total, activeAt: newest(scoped(user, t)) })).sort((a, b) => (b.activeAt ?? 0) - (a.activeAt ?? 0) || a.id.localeCompare(b.id))
    },

    /** One Title with its events (the user's own, or all for an admin), or undefined if it is not there or not theirs. */
    async get(user, id) {
      const t = (await gather()).get(id)
      if (!t || !visible(user, t)) return undefined
      const kept = await findKept(user, t)
      const sizes = await retention.measure(ownSources(user, t))
      return {
        ...summary(user, t),
        retention: { local: t.local?.bytes ?? 0, ...sizes },
        events: scoped(user, t).map(({ userId: _id, ...e }) => e),
        kept: kept ? { present: true, name: kept.name, bytes: kept.bytes } : { present: false },
      }
    },

    /**
     * What a Title can be packaged again from: `{ uploadId, name, bytes, sha256, file }`, or undefined when the Title is not
     * visible to `user` or no uploaded file of theirs is kept for it.
     */
    async keptSource(user, id) {
      const t = (await gather()).get(id)
      if (!t || !visible(user, t)) return undefined
      return (await findKept(user, t)) ?? undefined
    },

    /**
     * What the charts need for a Title: its uploads' stage timings and decisions, its benchmark reports, and the browser
     * benchmark's per-quadrant figures. Only what `user` may see. Undefined when the Title is not visible to them.
     */
    async analysis(user, id) {
      const all = await gather()
      const t = all.get(id)
      if (!t || !visible(user, t)) return undefined
      const events = scoped(user, t)
      const uploads = []
      for (const e of events.filter((x) => x.type === 'upload').slice(0, ANALYSED)) {
        const job = await records.uploadSnapshot(e.id)
        if (job) uploads.push(uploadAnalysis(e, job))
      }
      const benchmarks = []
      for (const e of events.filter((x) => x.type === 'run' && x.workflow === 'bench' && !x.dryRun && x.status === 'success').slice(0, ANALYSED)) {
        const kept = reports && (await reports.get(e.id))
        if (kept) benchmarks.push({ runId: e.id, at: e.at, owner: e.owner, schemaVersion: kept.schemaVersion, report: kept.report })
      }
      const known = new Set(all.keys())
      const sessions = (await records.benchmarkSessions())
        .filter((s) => titleOfStream(s.streamId, known) === id && (user.role === 'admin' || s.userId === user.id))
        .map(({ userId: _u, ...s }) => s)
      return { id, uploads, benchmarks, sessions }
    },

    /**
     * Lets go of what is kept to package the Title again (the uploaded files and their intermediates `user` may remove). The Title
     * still plays. Returns `{ freed }`, or undefined when the Title is not visible to `user`.
     */
    async removeKept(user, id) {
      const t = (await gather()).get(id)
      if (!t || !visible(user, t)) return undefined
      return retention.removeKept(ownSources(user, t))
    },

    /**
     * Removes the Title's packaged files from the local origin. Its uploader or an admin may; a sample (nobody uploaded it) is the
     * admin's to remove. Returns `{ freed }`, or undefined when the Title is not visible or has no local files.
     */
    async removeLocal(user, id) {
      const t = (await gather()).get(id)
      if (!t || !visible(user, t) || !t.local) return undefined
      if (user.role !== 'admin' && !t.uploaders.has(user.id)) throw Object.assign(new Error('only an admin can remove a sample Title'), { status: 403 })
      return retention.removeLocal(id)
    },
  }
}
