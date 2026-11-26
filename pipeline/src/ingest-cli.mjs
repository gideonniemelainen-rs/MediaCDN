// `node pipeline/bin/ingest.mjs <file>` runs the first stages of the upload pipeline (probe, validate, normalise) on a file
// from the command line, through the same runner and the same steps the server uses, so there is one flow and not two. This
// module turns that run into what the CLI has always done: its exit code, the lines it prints, and the job.json record of a
// refusal (the server path never writes one).
import { mkdir } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { hashFile, jobPaths, writeJob } from './ingest.mjs'
import { PIPELINE_VERSION, jobKey } from './job.mjs'
import { runJob } from './run.mjs'
import { STAGES, newJob, subgraph } from './stages.mjs'
import { createUploadPipeline } from './steps.mjs'

export const INGEST_STAGES = ['probe', 'validate', 'normalise']

const stageOf = (job, id) => job.stages.find((s) => s.id === id)

/**
 * What the CLI does with a finished run.
 * @returns {{ exitCode: number, stdout: string[], stderr: string[], record: null | { status: string, errors: object[], warnings: object[], info?: object } }}
 *   `record` is a refusal to write into job.json (the normalise step writes its own records).
 */
export function ingestOutcome(job, { key, id, work }) {
  const out = (exitCode, over = {}) => ({ exitCode, stdout: [], stderr: [], record: null, ...over })
  const probe = stageOf(job, 'probe')
  const validate = stageOf(job, 'validate')
  const normalise = stageOf(job, 'normalise')
  // A failure with no code of ours is a bug or a broken machine, not a verdict about the file.
  const internal = (s) => out(1, { stderr: [`error: ${s.summary}`] })

  if (probe.status === 'failed') {
    const code = probe.result?.code
    if (!code || code === 'E_INTERNAL' || code === 'E_HANDOFF') return internal(probe)
    // The step's message is "CODE: detail"; the CLI prints the two apart.
    const detail = probe.summary?.startsWith(`${code}: `) ? probe.summary.slice(code.length + 2) : probe.summary
    return out(2, { stderr: [`rejected: ${code} ${detail}`], record: { status: 'rejected', errors: [{ code, detail }], warnings: [] } })
  }
  const info = probe.result?.info

  if (validate.status === 'failed') {
    const r = validate.result ?? {}
    if (!Array.isArray(r.errors) || !r.errors.length) return internal(validate)
    return out(2, {
      stderr: r.errors.map((e) => `rejected: ${e.code} ${e.message}${e.detail ? ` (${e.detail})` : ''}`),
      record: { status: 'rejected', errors: r.errors, warnings: r.warnings ?? [], info },
    })
  }

  if (normalise.status === 'failed') {
    if (normalise.result?.code !== 'E_DECODE_FAILED') return internal(normalise)
    return out(3, { stderr: [`failed: E_DECODE_FAILED ${normalise.summary}`] })
  }
  if (normalise.status === 'cached') return out(0, { stdout: [`${key}: already normalised, nothing to do`] })
  if (normalise.status !== 'success') return internal(normalise)
  const codes = (validate.result?.warnings ?? []).map((w) => w.code)
  return out(0, { stdout: [`${key}: normalised ${id} (${codes.join(', ') || 'no warnings'}) -> ${jobPaths(work, key).mezzanine}`] })
}

/** Runs the ingest stages on `file` and returns the outcome (after writing a refusal's record, if there is one). */
export async function runIngest({ file, id, work, profile, now = Date.now }) {
  const sha256 = await hashFile(file)
  const key = jobKey(sha256, profile)
  const { dir, jobFile } = jobPaths(work, key)
  const meta = { uploadId: key, name: basename(file), sha256, outputId: id, source: file }
  // Only the first stages run, so the packaging settings and the origin are not needed: the steps never reach for them.
  const pipeline = createUploadPipeline({ profile, work, origin: join(work, 'origin-unused'), packager: 'ffmpeg' })
  const stages = subgraph(STAGES, INGEST_STAGES)
  const job = await runJob(newJob({ id: key, meta, now: now(), stages }), pipeline.steps, { meta }, { handoff: pipeline.handoff.restrictTo(stages), now })
  const outcome = ingestOutcome(job, { key, id, work })
  if (outcome.record) {
    const { info, ...record } = outcome.record
    await mkdir(dir, { recursive: true })
    await writeJob(jobFile, {
      jobKey: key,
      id,
      pipelineVersion: PIPELINE_VERSION,
      profile: profile.name,
      source: { file: meta.name, sha256, ...(info && { bytes: info.bytes, info }) },
      ...record,
    })
  }
  return outcome
}
