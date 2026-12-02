#!/usr/bin/env node
// Adds the two single-file MP4s (faststart and moov-last) to an already packaged title, by remuxing its 720p rung: no re-encode,
// so it takes seconds. The files are large (a whole title at one bitrate) and live under origin/, which is not committed.
// Usage: node scripts/package-mp4.mjs <slug> [--max-height 720]
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { makeMp4s } from '../pipeline/src/mp4.mjs'
import { isSafeId } from '../shared/src/title-layout.ts'

const root = join(fileURLToPath(import.meta.url), '..', '..')

/** @param {string[]} argv */
export function parseArgs(argv) {
  const i = argv.indexOf('--max-height')
  const maxHeight = i >= 0 ? Number(argv[i + 1]) : 720
  const rest = i >= 0 ? argv.filter((_, j) => j !== i && j !== i + 1) : argv
  if (rest.length !== 1 || rest[0].startsWith('-') || !isSafeId(rest[0]) || !(maxHeight > 0)) throw new Error('usage: node scripts/package-mp4.mjs <slug> [--max-height 720]')
  return { slug: rest[0], maxHeight }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const { slug, maxHeight } = parseArgs(process.argv.slice(2))
    const r = await makeMp4s(join(root, 'origin', slug), { maxHeight })
    console.log(`${slug}: wrote ${r.files.join(' and ')} from the ${r.height}p rung (${r.video} + ${r.audio})`)
    console.log('The local origin lists them as soon as the app reloads its titles (for S3, run tools/s3-index.mjs after uploading the two files).')
  } catch (e) {
    console.error(e.message)
    process.exit(e.message.startsWith('usage') ? 2 : 1)
  }
}
