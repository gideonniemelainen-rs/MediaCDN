// Settings that belong to this machine, not the repository (the S3 bucket, the packager, the database URL), can live in
// `.env.local` at the repository root, which git ignores. The server reads it at start. A variable that is already set in the
// environment wins, so `S3_BUCKET=other node pipeline/bin/serve.mjs` still overrides the file. Never put a secret in it: the AWS
// credentials come from the host's profile, and nothing in this project stores one.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

/**
 * Loads `<dir>/.env.local` into `process.env` without overwriting what is already there. A missing file is fine.
 * @returns {string[]} the variables the file set (not the ones it only mentioned)
 */
export function loadEnvLocal(dir, env = process.env) {
  const file = join(dir, '.env.local')
  let parsed
  try {
    parsed = parseEnv(readFileSync(file, 'utf8'))
  } catch (e) {
    if (e.code === 'ENOENT') return []
    throw new Error(`could not read ${file}: ${e.message}`)
  }
  const set = []
  for (const [key, value] of Object.entries(parsed)) {
    if (env[key] !== undefined) continue
    env[key] = value
    set.push(key)
  }
  return set
}
