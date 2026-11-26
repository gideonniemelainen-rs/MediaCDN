// The stage implementations the upload server runs (the `upload` stage is completed by the
// server itself as the file arrives). Each step gets `ctx` = { meta, in, packaging } and the runner's
// progress/log helpers, and returns { status?, summary, result, out? } or throws a coded error. `result` is what is
// shown and stored; `out` is what later stages read through `ctx.in`, as declared in UPLOAD_HANDOFF below (see handoff.mjs).
import { spawn } from 'node:child_process'
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { IngestError, isProgressNoise, jobPaths, normaliseFile, parseProgressLine, probeFile, readJob, writeJob } from './ingest.mjs'
import { effectivePackager } from '../../shared/src/upload-options.ts'
import { createHandoff, HandoffError } from './handoff.mjs'
import { createS3 } from './s3.mjs'
import { PIPELINE_VERSION, jobKey } from './job.mjs'
import { gopFrames, measureComplexity } from './complexity.mjs'
import { LADDER_CRF, candidateHeights, planLadder, selectRungs } from '../../shared/src/ladder.ts'
import { resolve } from '../../shared/src/settings.ts'
import { titleLocation } from '../../shared/src/title-layout.ts'
import { chooseOutputId } from './package.mjs'
import { DEFAULT_IMAGE, explainPackagerFailure, packageCommand, packagerKind } from './packagers.mjs'
import { StageError } from './run.mjs'
import { STAGES } from './stages.mjs'
import { validate } from './validate.mjs'
import { verifyTitleDir } from './verify-dir.mjs'

const PACKAGE_SCRIPT = fileURLToPath(new URL('../../scripts/package.sh', import.meta.url))
const SCRIPTS_DIR = fileURLToPath(new URL('../scripts', import.meta.url))
const exists = (p) => stat(p).then(() => true, () => false)

async function dirBytes(dir) {
  let total = 0
  for (const f of await readdir(dir)) total += (await stat(join(dir, f))).size
  return total
}

const mb = (n) => `${(n / 1e6).toFixed(n >= 1e8 ? 0 : 1)} MB`

/** Directories already in origin/, mapped to the source sha an upload recorded in them (or null). */
export async function readOriginOwners(origin) {
  const owners = new Map()
  let entries = []
  try {
    entries = await readdir(origin, { withFileTypes: true })
  } catch {}
  for (const e of entries) {
    if (!e.isDirectory() || e.name.startsWith('.')) continue
    const rec = await readFile(join(origin, e.name, 'source.json'), 'utf8').then(JSON.parse, () => null)
    owners.set(e.name, rec?.sha256 ?? null)
  }
  return owners
}

export const outputIdFor = async (origin, slug, sha) => chooseOutputId(slug, sha, await readOriginOwners(origin))

/**
 * What the upload stages hand to each other (see handoff.mjs): `out` of a stage, and which stage's outputs each one reads.
 * Stages added by options (the S3 ones) declare nothing, so the same tables fit every graph (`uploadHandoff(stages)`).
 * The Upload page shows each stage's `result`; this is what the next stage needs.
 */
export const uploadHandoff = (stages) => createHandoff({
  stages,
  outputs: {
    probe: ['info'], //                     what ffprobe found in the source
    validate: ['verdict'], //               the validation facts, warnings and errors
    normalise: ['mezzanine', 'fps'], //     where the normalised intermediate is, and its constant frame rate
    ladder: ['ladder'], //                  { rungs, crf }: what to encode and at what constant quality, if measured
  },
  reads: {
    validate: { probe: ['info'] },
    normalise: { probe: ['info'], validate: ['verdict'] },
    ladder: { probe: ['info'], normalise: ['mezzanine', 'fps'] },
    package: { probe: ['info'], normalise: ['mezzanine'], ladder: ['ladder'] },
  },
})

/** The tables for the upload graph with no options; a job with options has its own graph and `uploadHandoff(graph)`. */
export const UPLOAD_HANDOFF = uploadHandoff(STAGES)

/** Even, because the mezzanine's dimensions are (normalise rounds them down). */
const evenHeight = (info) => Math.floor(info.video.displayHeight / 2) * 2

/** The packaging settings of this job (set on the job's context when it starts; see createUploadPipeline). */
function packagingOf(ctx) {
  if (!ctx.packaging) throw new HandoffError('the job has no packaging settings: the manager must be given the pipeline\'s `context`')
  return ctx.packaging
}

/**
 * The upload pipeline: its steps, the hand-off tables that hold them to what they declare, and `context(meta)`, which the job
 * manager awaits when a job starts to give it its packaging settings (so a job reads them once, and its ladder and package
 * stages agree), with the upload's own packager choice (`meta.options`) laid over the setting.
 *
 * `packager` is 'ffmpeg' (scripts/package.sh on the host, the default) or 'shaka' (Shaka Packager in the worker `image`, run
 * with docker); it defaults to PIPELINE_PACKAGER. `getPackaging()` returns the stored overrides of the `packaging` settings
 * group, laid over those defaults, so a change applies to the next job with no restart. `measure` is the complexity probe,
 * injectable for tests; `warn` hears about settings that could not be read (the defaults are used). `getPublishing()` is the stored
 * overrides of the `publishing` settings group; `s3` is `{ bucket, ...createS3's options }` where `bucket` is the default the setting
 * overrides (S3_BUCKET). With no bucket the S3 stages fail with a clear error (the server refuses such an upload earlier, from its capabilities).
 */
export function createUploadPipeline({ profile, work, origin, packageScript, packager = process.env.PIPELINE_PACKAGER, image = process.env.PIPELINE_IMAGE, getPackaging = async () => ({}), getPublishing = async () => ({}), measure, s3 = {}, warn = (m) => console.warn(m) }) {
  const defaults = { packager: packagerKind(packager), image: image || DEFAULT_IMAGE, ladderCrf: LADDER_CRF }
  return {
    steps: createSteps({ profile, work, origin, packageScript, measure, s3: createS3(s3) }),
    handoff: UPLOAD_HANDOFF,
    handoffFor: uploadHandoff,
    async context(meta) {
      let overrides = {}
      let publishing = {}
      try {
        overrides = (await getPackaging()) ?? {}
        publishing = (await getPublishing()) ?? {}
      } catch (e) {
        warn(`settings unavailable (${e.message}); using the defaults`)
      }
      const packaging = resolve('packaging', defaults, overrides)
      // The bucket: the setting if there is one, else the server's environment; none means S3 is off.
      const s3Bucket = resolve('publishing', { s3Bucket: s3.bucket ?? '' }, publishing).s3Bucket || null
      // The upload's own choice of packager wins over the setting; `default` means the setting.
      return { packaging: meta?.options ? { ...packaging, packager: effectivePackager(meta.options, packaging.packager) } : packaging, s3Bucket }
    },
  }
}

/**
 * The stage implementations. Each returns its `result` (shown and stored) and, where later stages need something, an `out`
 * (UPLOAD_HANDOFF); it reads what earlier stages handed on from `ctx.in` and the job's packaging settings from `ctx.packaging`.
 * `measure` is the complexity probe, injectable for tests.
 */
export function createSteps({ profile, work, origin, packageScript = PACKAGE_SCRIPT, measure = measureComplexity, s3 = createS3() }) {
  // The bucket is the job's (Settings → Publishing, else S3_BUCKET), resolved when it started and set on its context.
  const needS3 = (ctx) => {
    if (!ctx.s3Bucket) throw new StageError('E_S3_NOT_CONFIGURED', 'S3 publishing is not set up on this server (set a bucket in Settings → Publishing, or S3_BUCKET)')
    return { bucket: ctx.s3Bucket, publisher: s3 }
  }
  const staging = (ctx) => join(origin, `.tmp-${ctx.meta.uploadId}`)

  return {
    async probe(ctx) {
      const info = await probeFile(ctx.meta.source)
      const v = info.video
      const text = v
        ? `${v.displayWidth}x${v.displayHeight} ${v.codec}, ${(v.vfr ? v.avgFps : v.rFps).toFixed(1)} fps${v.vfr ? ' (variable)' : ''}, ${info.duration.toFixed(1)} s, ${info.audio.length ? `${info.audio.length} audio` : 'no audio'}`
        : 'no video stream'
      return { summary: text, result: { info }, out: { info } }
    },

    async validate(ctx) {
      const verdict = validate(ctx.in.probe.info, profile.limits)
      const result = { facts: verdict.facts, warnings: verdict.warnings, errors: verdict.errors }
      if (!verdict.ok) {
        const e = verdict.errors[0]
        throw new StageError(e.code, `${e.message}${e.detail ? ` (${e.detail})` : ''}`, { result })
      }
      const n = verdict.warnings.length
      return { summary: n ? `accepted with ${n} warning${n > 1 ? 's' : ''}` : 'accepted', result, out: { verdict } }
    },

    async normalise(ctx, h) {
      const { info } = ctx.in.probe
      const { verdict } = ctx.in.validate
      const key = jobKey(ctx.meta.sha256, profile)
      const { dir, jobFile, mezzanine } = jobPaths(work, key)
      await mkdir(dir, { recursive: true })

      const prior = await readJob(jobFile)
      if (prior?.status === 'normalised' && (await exists(mezzanine))) {
        const bytes = (await stat(mezzanine)).size
        return { status: 'cached', summary: `already normalised (${key}), ${mb(bytes)}`, result: { key, decisions: prior.normalise, mezzanineBytes: bytes }, out: { mezzanine, fps: prior.normalise?.fps } }
      }

      const record = { jobKey: key, id: ctx.meta.outputId, pipelineVersion: PIPELINE_VERSION, profile: profile.name, source: { file: ctx.meta.name, sha256: ctx.meta.sha256, bytes: info.bytes, info } }
      const tmp = `${mezzanine}.part`
      let plan
      try {
        plan = await normaliseFile({ file: ctx.meta.source, info, profile, output: tmp, onProgress: h.progress })
        await rename(tmp, mezzanine)
      } catch (e) {
        await rm(tmp, { force: true })
        const detail = e instanceof IngestError ? e.detail : e.message
        await writeJob(jobFile, { ...record, status: 'failed', errors: [{ code: 'E_DECODE_FAILED', detail }], warnings: verdict.warnings })
        throw new StageError('E_DECODE_FAILED', detail)
      }
      await writeJob(jobFile, { ...record, status: 'normalised', errors: [], warnings: verdict.warnings, normalise: plan.decisions, mezzanine: 'mezzanine.mkv' })
      const bytes = (await stat(mezzanine)).size
      const d = plan.decisions
      const bits = [`${d.fps} fps constant`, d.audio.synthesised ? 'silent audio added' : 'audio kept']
      if (d.tonemapped) bits.push('HDR tonemapped')
      if (d.rotated) bits.push(`rotated ${d.rotated}°`)
      return { summary: `${bits.join(', ')}, ${mb(bytes)}`, result: { key, decisions: d, mezzanineBytes: bytes }, out: { mezzanine, fps: d.fps } }
    },

    async ladder(ctx, h) {
      const { info } = ctx.in.probe
      const { mezzanine, fps } = ctx.in.normalise
      const { packager: kind, ladderCrf } = packagingOf(ctx)
      const sourceHeight = evenHeight(info)
      const fixed = selectRungs(sourceHeight)
      const fallback = (why) => ({
        summary: `${fixed.map((r) => `${r.height}p`).join(', ')} · fixed ladder${why ? ` (${why})` : ''}`,
        result: { rungs: fixed, fixed: true, reason: why ?? null },
        out: { ladder: { rungs: fixed, crf: null } },
      })
      // package.sh encodes each rung at its target rate, not at constant quality, so rates measured at a constant quality
      // would be a claim about a different encode.
      if (kind !== 'shaka') return fallback('the ffmpeg packager uses a fixed table')
      let probe
      try {
        probe = await measure({
          mezzanine,
          duration: info.duration,
          heights: candidateHeights(sourceHeight),
          crf: ladderCrf,
          gop: gopFrames(fps),
          tmp: join(work, `.ladder-${ctx.meta.uploadId}`),
          onProgress: h.progress,
        })
      } catch (e) {
        // A failed measurement must not fail the upload: the fixed ladder is always a valid answer.
        h.log(`complexity probe failed: ${e.message}`)
        return fallback('complexity probe failed')
      }
      const plan = planLadder(probe.measured, { aspect: info.video.displayWidth / info.video.displayHeight, fps })
      const lo = plan.rungs[0].kbps
      const hi = plan.rungs[plan.rungs.length - 1].kbps
      return {
        summary: `${plan.rungs.length} rungs, ${lo}–${hi} kbps · ${plan.class} content`,
        result: {
          rungs: plan.rungs, class: plan.class, bpp: Number(plan.bpp.toFixed(4)), crf: ladderCrf,
          measured: probe.measured, dropped: plan.dropped, sampledSeconds: Number(probe.seconds.toFixed(1)), fixed: false,
        },
        out: { ladder: { rungs: plan.rungs, crf: ladderCrf } },
      }
    },

    async package(ctx, h) {
      const stage = staging(ctx)
      const { info } = ctx.in.probe
      const { mezzanine } = ctx.in.normalise
      const { ladder } = ctx.in.ladder
      const { packager: kind, image } = packagingOf(ctx)
      await rm(stage, { recursive: true, force: true })
      await mkdir(stage, { recursive: true }) // the container needs it to exist to mount it
      const sourceHeight = evenHeight(info)
      const { cmd, args, env } = packageCommand({
        kind,
        mezzanine,
        stage,
        outputId: ctx.meta.outputId,
        rungs: ladder.rungs,
        crf: ladder.crf,
        sourceHeight,
        scriptsDir: SCRIPTS_DIR,
        packageScript,
        image,
        uid: process.getuid?.(),
        gid: process.getgid?.(),
      })
      const { rungs } = ladder
      const tail = []
      await new Promise((resolve, reject) => {
        const child = spawn(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] })
        createInterface({ input: child.stdout }).on('line', (line) => {
          const p = parseProgressLine(line, info.duration)
          if (p !== null) return h.progress(p)
          if (isProgressNoise(line)) return
          h.log(line)
        })
        createInterface({ input: child.stderr }).on('line', (line) => {
          tail.push(line)
          if (tail.length > 20) tail.shift()
          h.log(line)
        })
        child.on('error', (spawnError) => reject(new Error(explainPackagerFailure(kind, { spawnError }))))
        child.on('close', (code) => (code === 0 ? resolve() : reject(new Error(explainPackagerFailure(kind, { code, stderrTail: tail })))))
      }).catch(async (e) => {
        await rm(stage, { recursive: true, force: true })
        throw new StageError('E_PACKAGE_FAILED', e.message)
      })
      const bytes = await dirBytes(stage)
      return { summary: `${rungs.map((r) => `${r.height}p`).join(', ')} · ${mb(bytes)} · ${kind === 'shaka' ? 'Shaka Packager' : 'ffmpeg'}`, result: { rungs, bytes, packager: kind } }
    },

    async verify(ctx) {
      const stage = staging(ctx)
      const result = await verifyTitleDir(stage, ctx.meta.outputId)
      if (!result.ok) {
        const failed = result.checks.filter((c) => !c.ok).map((c) => c.name)
        await rm(stage, { recursive: true, force: true })
        throw new StageError('E_VERIFY_FAILED', `failed: ${failed.join(', ')}`, { result })
      }
      return { summary: `${result.checks.length}/${result.checks.length} checks passed`, result }
    },

    async publish(ctx) {
      const stage = staging(ctx)
      const id = ctx.meta.outputId
      const target = join(origin, id)
      // Re-check ownership: the id was chosen when the upload arrived.
      const owner = await readFile(join(target, 'source.json'), 'utf8').then((t) => JSON.parse(t).sha256, () => null)
      if ((await exists(target)) && owner !== ctx.meta.sha256) throw new StageError('E_PUBLISH_CONFLICT', `origin/${id} belongs to something else`)
      await writeFile(join(stage, 'source.json'), JSON.stringify({ sha256: ctx.meta.sha256, name: ctx.meta.name, uploadId: ctx.meta.uploadId }, null, 2) + '\n')
      await rm(target, { recursive: true, force: true })
      await rename(stage, target)
      return { summary: `origin/${id}/`, result: { id, path: `origin/${id}`, urls: { hls: titleLocation('', id, 'hls'), dash: titleLocation('', id, 'dash') } } }
    },

    // The three stages an upload gets when it asks for S3. The review only looks and then waits for a Confirm (a gate); the
    // upload and the index run only after one. They share s3.mjs with the S3 workflows.
    async 's3-review'(ctx, h) {
      const { bucket, publisher } = needS3(ctx)
      const r = await publisher.review(ctx.meta.outputId, bucket, h)
      const replacing = r.exists ? ' It is already in the bucket: files that differ will be replaced.' : ''
      return {
        status: 'awaiting',
        summary: `would upload ${r.files} files${r.size ? ` (${r.size})` : ''} to ${r.destination}.${replacing}`,
        result: { bucket, destination: r.destination, files: r.files, size: r.size, exists: r.exists },
      }
    },

    async 's3-upload'(ctx, h) {
      const { bucket, publisher } = needS3(ctx)
      const r = await publisher.upload(ctx.meta.outputId, bucket, h)
      return { summary: `uploaded ${r.files} files to ${r.destination}`, result: { files: r.files, destination: r.destination } }
    },

    async 's3-index'(ctx, h) {
      const { bucket, publisher } = needS3(ctx)
      const r = await publisher.index(bucket, h, { go: true })
      return { summary: r.last, result: { titles: r.titles } }
    },
  }
}
