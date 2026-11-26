// Publishing a packaged Title to S3, as one module the S3 workflows and the upload pipeline's S3 stages both use. It runs the
// existing scripts (scripts/upload-s3.sh, tools/s3-index.mjs) with arguments passed as data, handing the AWS CLI the bucket and
// where the host's profile lives (HOME and the config file locations, so the profile in ~/.aws resolves) and never an access
// key: credentials come from the profile, not from here. A `review` is the dry run; nothing here writes unless it is `upload`
// or `index` with `go`, and the callers decide when that is allowed (a Confirm).
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { spawnStage } from './workflows/spawn.mjs'

const REPO = fileURLToPath(new URL('../../', import.meta.url))
const PROFILE_VARS = ['HOME', 'AWS_PROFILE', 'AWS_CONFIG_FILE', 'AWS_SHARED_CREDENTIALS_FILE', 'AWS_REGION', 'AWS_DEFAULT_REGION']

const counted = (lines) => lines.filter((l) => /^(\(dryrun\) )?upload:/.test(l)).length
const lastLine = (lines, fallback) => [...lines].reverse().find((l) => l.trim())?.trim() ?? fallback

/**
 * @param {object} [o]
 * @param {string} [o.root]        the repository root (the scripts and origin/ are found under it)
 * @param {Record<string, string>} [o.env]   extra environment for the child processes (tests put a fake `aws` on PATH here)
 * @param {Record<string, string|undefined>} [o.hostEnv]
 */
export function createS3({ root = REPO, env = {}, hostEnv = process.env } = {}) {
  const script = (...parts) => join(root, ...parts)
  // The uploader profile is the default, as it is in the scripts, so a direct `aws` call here uses the same one.
  const awsEnv = (bucket) => ({ ...Object.fromEntries(PROFILE_VARS.filter((k) => hostEnv[k]).map((k) => [k, hostEnv[k]])), AWS_PROFILE: hostEnv.AWS_PROFILE || 'mediacdn-uploader', S3_BUCKET: bucket })
  const bash = (file, args, h, bucket) => spawnStage({ cmd: 'bash', args: [script(file), ...args], cwd: root, env: { ...env, ...awsEnv(bucket) }, h })
  const node = (file, args, h, bucket) => spawnStage({ cmd: process.execPath, args: [script(file), ...args], cwd: root, env: { ...env, ...awsEnv(bucket) }, h })

  return {
    /** What would be uploaded for this Title, and whether it is already in the bucket. Writes nothing. */
    async review(slug, bucket, h) {
      const { lines } = await bash('scripts/upload-s3.sh', [slug], h, bucket)
      const size = lines.find((l) => l.startsWith('size:'))?.slice(5).trim() ?? null
      const files = counted(lines)
      // Whether anything is under the prefix already: a dry run of a sync lists only what differs, so it cannot say. A failed
      // look is "unknown", not a failed review.
      let exists = null
      try {
        const found = await spawnStage({ cmd: 'aws', args: ['s3api', 'list-objects-v2', '--bucket', bucket, '--prefix', `media/${slug}/`, '--max-items', '1', '--output', 'json'], cwd: root, env: { ...env, ...awsEnv(bucket) }, h: { log() {} } })
        exists = Boolean(JSON.parse(found.lines.join('\n') || 'null')?.Contents?.length)
      } catch {}
      return { files, size, exists, destination: `s3://${bucket}/media/${slug}/` }
    },

    /** Uploads the Title's files: segments first, manifests last, without rebuilding the index (that is its own step). */
    async upload(slug, bucket, h) {
      const { lines } = await bash('scripts/upload-s3.sh', [slug, '--go', '--no-index'], h, bucket)
      return { files: counted(lines), destination: `s3://${bucket}/media/${slug}/` }
    },

    /** Rebuilds the title index from what is in the bucket; with `go` it writes it, without it only lists. */
    async index(bucket, h, { go }) {
      const { lines } = await node('tools/s3-index.mjs', go ? ['--go'] : [], h, bucket)
      return { titles: lines.filter((l) => /^\s+"id":/.test(l)).length, last: lastLine(lines, 'index uploaded') }
    },
  }
}
