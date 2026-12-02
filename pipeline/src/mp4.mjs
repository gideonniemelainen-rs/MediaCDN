// The single-file MP4s of a Title: remuxed (never re-encoded) from one packaged rung into two files that differ only in where the
// `moov` box is. See shared/src/title-layout.ts (MP4_FASTSTART, MP4_MOOVLAST) for why there are two.
import { execFile } from 'node:child_process'
import { open, readFile, rename, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { HLS_MASTER, MP4_FASTSTART, MP4_MOOVLAST, MP4_FILES } from '../../shared/src/title-layout.ts'

const run = promisify(execFile)

/** The top-level boxes of an MP4 as `{ type, offset, size }`, read from the headers only (a 64-bit size is honoured). */
export async function topLevelBoxes(file) {
  const fh = await open(file, 'r')
  try {
    const { size: total } = await fh.stat()
    const boxes = []
    const head = Buffer.alloc(16)
    for (let offset = 0; offset + 8 <= total; ) {
      await fh.read(head, 0, 16, offset)
      let size = head.readUInt32BE(0)
      const type = head.toString('latin1', 4, 8)
      if (size === 1) size = Number(head.readBigUInt64BE(8))
      else if (size === 0) size = total - offset // runs to the end of the file
      if (size < 8) throw new Error(`${file}: a box of size ${size} at ${offset}`)
      boxes.push({ type, offset, size })
      offset += size
    }
    return boxes
  } finally {
    await fh.close()
  }
}

/** Where the moov box is relative to the media data: 'first', 'last', or null when either is missing. */
export function moovPosition(boxes) {
  const moov = boxes.findIndex((b) => b.type === 'moov')
  const mdat = boxes.findIndex((b) => b.type === 'mdat')
  if (moov < 0 || mdat < 0) return null
  return moov < mdat ? 'first' : 'last'
}

const heightOf = (line) => Number(/RESOLUTION=\d+x(\d+)/.exec(line)?.[1] ?? 0)

/**
 * Which playlists to remux from a master: the tallest video rung at or below `maxHeight` (720 by default, a rung every player in
 * the lab can sustain) and the audio rendition. Throws when the master has no video rung or no audio.
 */
export function pickRung(master, maxHeight = 720) {
  const lines = master.split(/\r?\n/)
  const rungs = lines.flatMap((l, i) => (l.startsWith('#EXT-X-STREAM-INF:') ? [{ height: heightOf(l), uri: lines.slice(i + 1).find((n) => n && !n.startsWith('#')) }] : []))
  const eligible = rungs.filter((r) => r.uri && r.height > 0 && r.height <= maxHeight)
  const best = eligible.sort((a, b) => b.height - a.height)[0] ?? rungs.filter((r) => r.uri).sort((a, b) => a.height - b.height)[0]
  if (!best) throw new Error('the master playlist has no video rung')
  const audio = lines.map((l) => (/^#EXT-X-MEDIA:.*TYPE=AUDIO/.test(l) ? /URI="([^"]+)"/.exec(l)?.[1] : undefined)).find(Boolean)
  if (!audio) throw new Error('the master playlist has no audio rendition')
  return { video: best.uri, audio, height: best.height }
}

/** The ffmpeg arguments for one remux: stream copy of the video playlist and the audio playlist into `out`. */
export function remuxArgs({ video, audio, out, faststart }) {
  return ['-v', 'error', '-y', '-allowed_extensions', 'ALL', '-i', video, '-i', audio, '-map', '0:v', '-map', '1:a', '-c', 'copy', ...(faststart ? ['-movflags', '+faststart'] : []), out]
}

/**
 * Writes both MP4s into a packaged Title's directory and checks the moov of each is where it should be. Each is written beside its
 * name and renamed into place, so a failed run leaves no half file for the origin to serve.
 */
export async function makeMp4s(dir, { maxHeight = 720, ffmpeg = 'ffmpeg', exec = run } = {}) {
  const rung = pickRung(await readFile(join(dir, HLS_MASTER), 'utf8'), maxHeight)
  for (const [file, faststart, want] of [[MP4_FASTSTART, true, 'first'], [MP4_MOOVLAST, false, 'last']]) {
    const tmp = join(dir, `.${file}.part.mp4`)
    try {
      await exec(ffmpeg, remuxArgs({ video: join(dir, rung.video), audio: join(dir, rung.audio), out: tmp, faststart }), { cwd: dir })
      const got = moovPosition(await topLevelBoxes(tmp))
      if (got !== want) throw new Error(`${file}: the moov box is ${got ?? 'missing'}, expected ${want}`)
      await rename(tmp, join(dir, file))
    } catch (e) {
      await rm(tmp, { force: true })
      throw e
    }
  }
  return { ...rung, files: [...MP4_FILES] }
}

/** The check `verifyPackage` makes of a title that has the MP4s: the moov of each in its place. `positions` maps file name to 'first'/'last'/null. */
export function mp4Checks(positions) {
  return [
    { name: 'MP4 faststart has moov first', ok: positions[MP4_FASTSTART] === 'first', detail: `moov ${positions[MP4_FASTSTART] ?? 'missing'}` },
    { name: 'MP4 control has moov last', ok: positions[MP4_MOOVLAST] === 'last', detail: `moov ${positions[MP4_MOOVLAST] ?? 'missing'}` },
  ]
}
