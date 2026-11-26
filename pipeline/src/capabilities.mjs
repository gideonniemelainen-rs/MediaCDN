// What this machine can do for an upload, so the Upload page can offer a choice with its reason when it is off instead of
// offering something that fails later: whether ffmpeg is there, whether the Shaka packager can run (Docker, and the worker
// image), whether S3 publishing is set up (the aws CLI and a bucket). It looks at the machine, never at the network: whether the
// AWS profile's credentials work is found out by the S3 stages, not guessed here. Answers are kept briefly, because
// `docker image inspect` is not free and the page asks whenever it opens.
import { execFile } from 'node:child_process'
import { DEFAULT_IMAGE } from './packagers.mjs'

/** Runs a command and says how it ended; never throws. */
export function runCommand(cmd, args, { timeoutMs = 4000 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: timeoutMs, windowsHide: true }, (error, stdout, stderr) => {
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : 1) : 0, errno: error?.code, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), timedOut: Boolean(error?.killed) })
    })
  })
}

const REASON = {
  ffmpeg: 'ffmpeg or ffprobe was not found: install ffmpeg (brew install ffmpeg)',
  noDocker: 'Docker was not found: the Shaka packager runs in a container, so Docker must be installed',
  dockerDown: 'Docker did not answer: is it running?',
  noBucket: 'no bucket is configured on the server (set S3_BUCKET)',
  noAws: 'the aws CLI was not found: install it and set up the uploader profile',
}

/**
 * @param {object} o
 * @param {() => Promise<string>} [o.getImage]  the worker image the Packaging setting names, looked up when asked
 * @param {string} [o.bucket]                   the server's S3 bucket (S3_BUCKET)
 * @param {Record<string, string|undefined>} [o.hostEnv]
 * @param {typeof runCommand} [o.run]
 * @param {() => number} [o.now]
 */
export function createCapabilities({ getImage = async () => DEFAULT_IMAGE, bucket, hostEnv = process.env, run = runCommand, now = Date.now, ttlMs = 30_000 } = {}) {
  let cached
  let at = -Infinity
  let inflight

  const works = async (cmd) => (await run(cmd, ['-version'])).code === 0

  async function look() {
    const [ffmpeg, ffprobe] = await Promise.all([works('ffmpeg'), works('ffprobe')])
    const ffmpegOk = ffmpeg && ffprobe

    let shaka
    const image = await getImage().catch(() => DEFAULT_IMAGE)
    const inspect = await run('docker', ['image', 'inspect', '--format', '{{.Id}}', image])
    if (inspect.code === 0) shaka = { available: true }
    else if (inspect.errno === 'ENOENT') shaka = { available: false, reason: REASON.noDocker }
    else if (/No such image|not found|no such object/i.test(inspect.stderr)) shaka = { available: false, reason: `the worker image is missing: docker build -t ${image} pipeline/` }
    else shaka = { available: false, reason: REASON.dockerDown }
    // Shaka encodes with ffmpeg inside the image, but the ladder measurement and the normalise stage run it on the host.
    if (shaka.available && !ffmpegOk) shaka = { available: false, reason: REASON.ffmpeg }

    let s3
    if (!bucket) s3 = { available: false, reason: REASON.noBucket, bucket: null }
    else if ((await run('aws', ['--version'])).code !== 0) s3 = { available: false, reason: REASON.noAws, bucket }
    else s3 = { available: true, bucket }
    s3.profile = hostEnv.AWS_PROFILE ?? 'mediacdn-uploader'

    return {
      packagers: { ffmpeg: ffmpegOk ? { available: true } : { available: false, reason: REASON.ffmpeg }, shaka },
      s3,
    }
  }

  return {
    /** The capabilities, from the last look if it is recent. Overlapping callers share one look; a failed look is an unavailable machine, not an error. */
    async probe() {
      if (cached && now() - at < ttlMs) return cached
      inflight ??= look()
        .catch(() => ({
          packagers: { ffmpeg: { available: false, reason: 'could not check' }, shaka: { available: false, reason: 'could not check' } },
          s3: { available: false, reason: 'could not check', bucket: bucket ?? null, profile: hostEnv.AWS_PROFILE ?? 'mediacdn-uploader' },
        }))
        .then((result) => {
          cached = result
          at = now()
          inflight = undefined
          return result
        })
      return inflight
    },
  }
}
