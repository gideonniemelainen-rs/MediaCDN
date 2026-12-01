#!/usr/bin/env node
// Upload server for the local pipeline: accepts a video, runs it through probe, validate,
// normalise, package, verify and publish, and streams job progress to the /upload/ page.
// usage: node pipeline/bin/serve.mjs [--port 8790] [--work dir] [--origin dir]
// env:   (any of these can instead be set in .env.local at the repository root, which git ignores)
//        PIPELINE_ALLOWED_ORIGINS=http://localhost:5173,...  (browser origins allowed to call it)
//        S3_BUCKET=<bucket>  (the default S3 bucket; Settings → Publishing overrides it; the AWS profile comes from the host)
//        DATABASE_URL=postgres://...  (default: the compose db; start it with docker compose -f pipeline/compose.yaml up -d db)
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkDb, createPool } from '../src/db/pool.mjs'
import { migrate } from '../src/db/migrate.mjs'
import { loadEnvLocal } from '../src/env-file.mjs'
import { createCapabilities } from '../src/capabilities.mjs'
import { createBenchmarks } from '../src/db/benchmarks.mjs'
import { createRuns } from '../src/db/runs.mjs'
import { createSettings } from '../src/db/settings.mjs'
import { createTitleRecords } from '../src/db/title-records.mjs'
import { createUploads } from '../src/db/uploads.mjs'
import { createSessions } from '../src/db/sessions.mjs'
import { createUsers, seedAdmin } from '../src/db/users.mjs'
import { DEFAULT_ORIGINS, createPipelineServer } from '../src/server.mjs'
import { jobPaths } from '../src/ingest.mjs'
import { jobKey } from '../src/job.mjs'
import { createUploadPipeline } from '../src/steps.mjs'
import { createNetwork } from '../src/network.mjs'
import { createPreflight } from '../src/preflight.mjs'
import { createRunReports } from '../src/run-reports.mjs'
import { createTitles } from '../src/titles.mjs'
import { createWorkflows } from '../src/workflows/index.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
// Machine-specific settings (S3_BUCKET and the like) from .env.local at the repository root; the environment still wins.
const fromFile = loadEnvLocal(resolve(root, '..'))
if (fromFile.length) console.log(`read ${fromFile.join(', ')} from .env.local`)
const opts = { port: 8790, work: join(root, 'work'), origin: resolve(root, '../origin') }
const argv = process.argv.slice(2)
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--port') opts.port = Number(argv[++i])
  else if (argv[i] === '--work') opts.work = resolve(argv[++i])
  else if (argv[i] === '--origin') opts.origin = resolve(argv[++i])
}

const profile = JSON.parse(await readFile(join(root, 'profiles/default.json'), 'utf8'))
const allowedOrigins = process.env.PIPELINE_ALLOWED_ORIGINS?.split(',').map((s) => s.trim()) ?? DEFAULT_ORIGINS
const pool = createPool()
const dbError = await checkDb(pool)
if (dbError) {
  console.error(`database not reachable (${dbError}). Start it with: docker compose -f pipeline/compose.yaml up -d db`)
  process.exit(1)
}
await migrate(pool)
const users = createUsers(pool)
const sessions = createSessions(pool)
if (await seedAdmin(users)) console.warn('created the default user admin / admin')
const admin = await users.findByName('admin')
if (admin?.mustChangePassword) console.warn('WARNING: the admin account still has its default password. Sign in and change it.')
await sessions.purgeExpired()

const auth = { users, sessions, dbStatus: () => checkDb(pool) }
// Jobs from before accounts existed have no owner; they belong to admin.
const runsRepo = createRuns(pool)
const reports = createRunReports({ work: opts.work, repo: runsRepo })
const history = {
  benchmarks: createBenchmarks(pool),
  uploads: createUploads(pool, { fallbackUserId: async () => (await users.findByName('admin'))?.id ?? null }),
  runs: reports.recording(runsRepo),
}
const settings = createSettings(pool)
const network = createNetwork()
const upload = createUploadPipeline({ profile, work: opts.work, origin: opts.origin, getPackaging: async () => (await settings.all()).overrides.packaging, getPublishing: async () => (await settings.all()).overrides.publishing, s3: { bucket: process.env.S3_BUCKET } })
const { server } = await createPipelineServer({ work: opts.work, origin: opts.origin, profile, steps: upload.steps, handoff: upload.handoff, handoffFor: upload.handoffFor, context: upload.context, capabilities: createCapabilities({ bucket: async () => (await upload.context({})).s3Bucket, getImage: async () => (await upload.context({})).packaging.image }), titles: createTitles({ origin: opts.origin, work: opts.work, records: createTitleRecords(pool), reports, mezzaninePath: (sha) => jobPaths(opts.work, jobKey(sha, profile)).mezzanine }), auth, history, settings, workflows: createWorkflows(), network, preflight: createPreflight({ network }), s3Bucket: async () => (await upload.context({})).s3Bucket, allowedOrigins })

server.listen(opts.port, '127.0.0.1', () => {
  console.log(`pipeline on http://127.0.0.1:${opts.port}/api/pipeline  (work ${opts.work}, origin ${opts.origin})`)
})
