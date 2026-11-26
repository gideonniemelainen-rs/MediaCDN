// A stand-in for the AWS CLI and a repository root to run the S3 scripts against, for tests: no AWS, no network. The fake
// `aws` records every call (arguments, the profile and environment it was given) to a log the test reads back, lists the files a
// sync would copy, and answers the index and existence queries from fixed data. Put its directory first on PATH.
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const REPO_ROOT = join(import.meta.dirname, '../../..')

export const FAKE_AWS = `#!/usr/bin/env node
const { appendFileSync, readdirSync } = require('node:fs')
const a = process.argv.slice(2)
appendFileSync(process.env.AWS_LOG, JSON.stringify({ args: a, profile: process.env.AWS_PROFILE ?? null, home: process.env.HOME ?? null, config: process.env.AWS_CONFIG_FILE ?? null, hasKey: 'AWS_ACCESS_KEY_ID' in process.env || 'AWS_SECRET_ACCESS_KEY' in process.env, hasDb: 'DATABASE_URL' in process.env }) + '\\n')
if (process.env.AWS_FAIL) { console.error('An error occurred (AccessDenied): not allowed'); process.exit(255) }
if (a[0] === 's3' && a[1] === 'sync') {
  const [src, dest] = [a[2], a[3]]
  const inc = a[a.indexOf('--include') + 1].replace('*', '')
  for (const f of readdirSync(src).filter((n) => n.endsWith(inc))) console.log((a.includes('--dryrun') ? '(dryrun) ' : '') + 'upload: ' + src + '/' + f + ' to ' + dest + '/' + f)
} else if (a[0] === 's3api') {
  const prefix = a[a.indexOf('--prefix') + 1]
  console.log(JSON.stringify(prefix === 'media/' ? { CommonPrefixes: [{ Prefix: 'media/bbb/' }] } : process.env.AWS_EMPTY ? {} : { Contents: [{ Key: prefix }] }))
} else if (a[0] === 's3' && a[1] === 'cp') console.log('upload: ' + a[2] + ' to ' + a[3])
`

/** A directory with the fake `aws` in it and the log it writes to; `calls()` reads the log back. */
export function installFakeAws(parent = tmpdir()) {
  const bin = mkdtempSync(join(parent, 'fake-aws-'))
  writeFileSync(join(bin, 'aws'), FAKE_AWS)
  chmodSync(join(bin, 'aws'), 0o755)
  const log = join(bin, 'calls.jsonl')
  const calls = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [])
  return { bin, log, calls, env: { PATH: `${bin}:${process.env.PATH}`, AWS_LOG: log } }
}

/** A repository root for the S3 scripts: copies of them and a link to `shared/`, so they find the layout module, and an origin/. */
export function s3Root(parent = tmpdir()) {
  const root = mkdtempSync(join(parent, 's3root-'))
  for (const f of ['scripts/upload-s3.sh', 'tools/s3-index.mjs']) {
    mkdirSync(join(root, f, '..'), { recursive: true })
    copyFileSync(join(REPO_ROOT, f), join(root, f))
  }
  symlinkSync(join(REPO_ROOT, 'shared'), join(root, 'shared'))
  mkdirSync(join(root, 'origin'), { recursive: true })
  return root
}
