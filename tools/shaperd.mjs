// The root helper for network shaping. Start it once, by hand, with sudo (no sudoers entry is needed, and none should be added):
//
//   sudo node tools/shaperd.mjs
//
// It shapes the transport lab's ports on loopback (8441-8443) and nothing else, and it can be driven by the pipeline server, which
// is how the app changes the conditions of a run while it is going. macOS only (dummynet and pf).
//
// Why it is safe to leave running as root:
//   - it binds 127.0.0.1 and checks the Host header, so a page cannot reach it by DNS rebinding;
//   - a request carrying an Origin or Sec-Fetch-Site header (a browser always sends one of them) is refused: only programs talk to it
//     (Node's fetch sends neither; it does send Sec-Fetch-Mode, so that one is not a test);
//   - every call needs the token, which is made at start, never printed, and written to a file only the invoking user can read;
//   - it accepts numbers from a validated profile or conditions (shared/src/net-profiles.ts) and builds every command itself from
//     fixed ports and numbers: nothing a caller sends is ever part of a command line or a shell string;
//   - shaping cannot be left on: a dead-man timer (renewed by every call) turns it off, and so do SIGINT, SIGTERM, exit and the next
//     start (see shaper.mjs).
//
// API (JSON; `Authorization: Bearer <token>`): GET /status; PUT /conditions {profile} or {conditions}; DELETE /conditions;
// POST /schedule {steps}; DELETE /schedule. Every change is acknowledged with when it was applied.
import { spawn, execFileSync } from 'node:child_process'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmod, chown, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import { expandSchedule, resolveConditions, validateSchedule } from '../shared/src/net-profiles.ts'
import { ShaperError, createShaper } from './shaper.mjs'

export const DEFAULT_PORT = 8791
const BODY_MAX = 16_384

const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(body))
}

/** Whether `a` and `b` are equal strings, in time that does not depend on where they differ. */
export function sameToken(a, b) {
  const x = Buffer.from(String(a))
  const y = Buffer.from(String(b))
  return x.length === y.length && timingSafeEqual(x, y)
}

async function readJson(req) {
  let body = ''
  req.setEncoding('utf8')
  for await (const chunk of req) {
    body += chunk
    if (body.length > BODY_MAX) throw Object.assign(new Error('body too large'), { status: 413 })
  }
  try {
    return JSON.parse(body || '{}')
  } catch {
    throw Object.assign(new Error('expected JSON'), { status: 400 })
  }
}

/** The HTTP server around a shaper. `token` is what a caller must present. */
export function createShaperd({ shaper, token, port = DEFAULT_PORT }) {
  const hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`])
  return createServer(async (req, res) => {
    try {
      // A browser's request is never one of ours: refuse it before looking at anything else.
      if (req.headers.origin !== undefined || req.headers['sec-fetch-site'] !== undefined) return json(res, 403, { error: 'not for browsers' })
      if (!hosts.has(String(req.headers.host))) return json(res, 403, { error: 'unexpected Host' })
      const m = /^Bearer (.+)$/.exec(String(req.headers.authorization ?? ''))
      if (!m || !sameToken(m[1], token)) return json(res, 401, { error: 'token required' })
      shaper.touch()
      const path = new URL(req.url, 'http://x').pathname

      if (path === '/status' && req.method === 'GET') return json(res, 200, await shaper.status())
      if (path === '/conditions' && req.method === 'PUT') {
        const asked = resolveConditions(await readJson(req))
        if (!asked.ok) return json(res, 400, { error: 'invalid conditions', errors: asked.errors })
        return json(res, 200, await shaper.apply(asked.value.conditions, { profile: asked.value.profile, link: asked.value.link ?? undefined }))
      }
      if (path === '/conditions' && req.method === 'DELETE') return json(res, 200, await shaper.off())
      if (path === '/schedule' && req.method === 'POST') {
        const checked = validateSchedule(await readJson(req))
        if (!checked.ok) return json(res, 400, { error: 'invalid schedule', errors: checked.errors })
        const points = expandSchedule(checked.value)
        if (!points.ok) return json(res, 400, { error: 'invalid schedule', errors: points.errors })
        return json(res, 202, await shaper.startSchedule(points.value))
      }
      if (path === '/schedule' && req.method === 'DELETE') return json(res, 200, { cancelled: shaper.cancelSchedule() })
      if (['/status', '/conditions', '/schedule'].includes(path)) return json(res, 405, { error: 'method not allowed' })
      return json(res, 404, { error: 'not found' })
    } catch (e) {
      if (res.headersSent) return res.end()
      if (e instanceof ShaperError) return json(res, e.status, { error: e.message, failures: e.failures })
      return json(res, e.status ?? 500, { error: e.message })
    }
  })
}

/** Runs one step as a child process: argv and stdin only, no shell. */
export function runStep({ cmd, args, input }) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'pipe'] })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => child.kill('SIGKILL'), 30_000)
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stderr += d))
    child.on('error', (e) => {
      clearTimeout(timer)
      resolve({ code: -1, stdout, stderr: e.message })
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code: code ?? -1, stdout, stderr })
    })
    child.stdin.on('error', () => {})
    child.stdin.end(input ?? '')
  })
}

/** Where the invoking user finds the port and token: next to their home, owned by them, readable only by them. */
export function connectionFile(env = process.env) {
  if (env.SHAPERD_FILE) return env.SHAPERD_FILE
  const user = env.SUDO_USER
  return user && /^[A-Za-z0-9._-]+$/.test(user) ? `/Users/${user}/.mediacdn-shaperd.json` : null
}

async function main() {
  if (process.platform !== 'darwin') throw new Error('the network helper uses dummynet and pf, which are macOS only')
  if (process.getuid?.() !== 0) throw new Error('run with sudo: sudo node tools/shaperd.mjs')
  const file = connectionFile()
  if (!file) throw new Error('cannot tell which user to give the token to: start it with sudo (SUDO_USER is not set), or set SHAPERD_FILE')
  const port = Number(process.env.SHAPERD_PORT ?? DEFAULT_PORT)
  const token = randomBytes(32).toString('hex')
  const deadManMs = Number(process.env.SHAPERD_DEADMAN_MS) >= 5_000 ? Number(process.env.SHAPERD_DEADMAN_MS) : undefined
  const shaper = createShaper({ run: runStep, deadManMs, log: (m) => console.log(`shaperd: ${m}`) })

  const left = await shaper.cleanup()
  console.log(left.failures.length ? `shaperd: cleaning up what a crashed run left failed: ${JSON.stringify(left.failures)}` : 'shaperd: cleaned up anything a crashed run left')

  const server = createShaperd({ shaper, token, port })
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve))
  await writeFile(file, JSON.stringify({ port, token, pid: process.pid }), { mode: 0o600 })
  if (process.env.SUDO_UID) await chown(file, Number(process.env.SUDO_UID), Number(process.env.SUDO_GID ?? process.env.SUDO_UID))
  await chmod(file, 0o600)
  console.log(`shaperd: listening on 127.0.0.1:${port}; token in ${file}; shaping turns itself off after ${(deadManMs ?? 900_000) / 60_000} minutes without a call`)

  let closing = false
  const stop = async (why) => {
    if (closing) return
    closing = true
    console.log(`shaperd: ${why}: turning shaping off`)
    server.close()
    await shaper.close().catch((e) => console.error(`shaperd: ${e.message}`))
    await rm(file, { force: true })
    process.exit(0)
  }
  process.on('SIGINT', () => void stop('SIGINT'))
  process.on('SIGTERM', () => void stop('SIGTERM'))
  // Whatever ends the process without the handlers above running, a last synchronous attempt.
  process.on('exit', () => {
    for (const step of shaper.exitSteps()) {
      try {
        execFileSync(step.cmd, step.args, { stdio: 'ignore', input: step.input })
      } catch {}
    }
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`shaperd: ${e.message}`)
    process.exit(1)
  })
}
