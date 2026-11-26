#!/usr/bin/env node
// Ingest: probe, validate and normalise one upload into work/<jobKey>/mezzanine.mkv.
// It runs the first stages of the upload pipeline through the same runner and steps as the server (src/ingest-cli.mjs).
// usage: node pipeline/bin/ingest.mjs <file> [--id slug] [--work dir] [--profile file]
// exit codes: 0 ok, 1 usage/internal error, 2 rejected by validation, 3 normalise failed
import { readFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { runIngest } from '../src/ingest-cli.mjs'
import { slugify } from '../src/job.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))

function parseArgs(argv) {
  const opts = { work: join(root, 'work'), profile: join(root, 'profiles/default.json') }
  const rest = []
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--id') opts.id = argv[++i]
    else if (argv[i] === '--work') opts.work = resolve(argv[++i])
    else if (argv[i] === '--profile') opts.profile = resolve(argv[++i])
    else rest.push(argv[i])
  }
  opts.file = rest[0]
  return opts
}

const opts = parseArgs(process.argv.slice(2))
if (!opts.file) {
  console.error('usage: ingest.mjs <file> [--id slug] [--work dir] [--profile file]')
  process.exit(1)
}

const profile = JSON.parse(await readFile(opts.profile, 'utf8'))
const outcome = await runIngest({ file: opts.file, id: opts.id ?? slugify(basename(opts.file)), work: opts.work, profile })
for (const line of outcome.stdout) console.log(line)
for (const line of outcome.stderr) console.error(line)
process.exit(outcome.exitCode)
