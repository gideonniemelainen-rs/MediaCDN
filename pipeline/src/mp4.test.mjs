import assert from 'node:assert/strict'
import { mkdtemp, readdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { makeMp4s, moovPosition, mp4Checks, pickRung, remuxArgs, topLevelBoxes } from './mp4.mjs'

const box = (type, payload = 0) => {
  const b = Buffer.alloc(8 + payload)
  b.writeUInt32BE(8 + payload, 0)
  b.write(type, 4, 'latin1')
  return b
}
const file = async (...boxes) => {
  const f = join(await mkdtemp(join(tmpdir(), 'mp4-')), 'x.mp4')
  await writeFile(f, Buffer.concat(boxes))
  return f
}

const MASTER = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="audio_3",URI="media_3.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=640x360,AUDIO="a"
media_0.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2900000,RESOLUTION=1280x720,AUDIO="a"
media_1.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=5000000,RESOLUTION=1920x1080,AUDIO="a"
media_2.m3u8
`

test('the top-level boxes are read from the headers and say where moov is', async () => {
  const fast = await topLevelBoxes(await file(box('ftyp', 24), box('moov', 100), box('mdat', 1000)))
  assert.deepEqual(fast.map((b) => [b.type, b.offset, b.size]), [['ftyp', 0, 32], ['moov', 32, 108], ['mdat', 140, 1008]])
  assert.equal(moovPosition(fast), 'first')
  assert.equal(moovPosition(await topLevelBoxes(await file(box('ftyp'), box('mdat', 10), box('moov', 10)))), 'last')
  assert.equal(moovPosition(await topLevelBoxes(await file(box('ftyp'), box('mdat', 10)))), null)
})

test('a box that runs to the end of the file (size 0) and a 64-bit size are both honoured', async () => {
  const toEnd = Buffer.concat([box('ftyp'), box('mdat', 50)])
  toEnd.writeUInt32BE(0, 8) // the mdat header's size: "to the end"
  assert.equal((await topLevelBoxes(await file(toEnd))).at(-1).size, 58)
  const big = Buffer.alloc(16)
  big.writeUInt32BE(1, 0)
  big.write('mdat', 4, 'latin1')
  big.writeBigUInt64BE(16n, 8)
  assert.equal((await topLevelBoxes(await file(box('ftyp'), big))).at(-1).size, 16)
})

test('a box too small to be one is refused rather than looped on', async () => {
  const bad = box('free')
  bad.writeUInt32BE(3, 0)
  await assert.rejects(topLevelBoxes(await file(bad)), /size 3/)
})

test('the rung is the tallest at or below the limit, with the audio rendition', () => {
  assert.deepEqual(pickRung(MASTER), { video: 'media_1.m3u8', audio: 'media_3.m3u8', height: 720 })
  assert.equal(pickRung(MASTER, 1080).video, 'media_2.m3u8')
  assert.equal(pickRung(MASTER, 240).video, 'media_0.m3u8') // nothing fits: the smallest there is
  assert.throws(() => pickRung('#EXTM3U\n'), /no video rung/)
  assert.throws(() => pickRung(MASTER.replace(/#EXT-X-MEDIA.*\n/, '')), /no audio/)
})

test('the remux copies streams and asks for faststart only for the faststart file', () => {
  const a = remuxArgs({ video: 'v.m3u8', audio: 'a.m3u8', out: 'o.mp4', faststart: true })
  assert.deepEqual(a.slice(a.indexOf('-c'), a.indexOf('-c') + 2), ['-c', 'copy'])
  assert.ok(a.join(' ').includes('-movflags +faststart'))
  assert.ok(!remuxArgs({ video: 'v', audio: 'a', out: 'o', faststart: false }).includes('-movflags'))
})

test('makeMp4s writes both files, renamed into place only once their moov is where it should be', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'title-'))
  await writeFile(join(dir, 'master.m3u8'), MASTER)
  const exec = async (_cmd, args) => {
    const out = args.at(-1)
    await writeFile(out, args.includes('+faststart') ? Buffer.concat([box('ftyp'), box('moov', 8), box('mdat', 8)]) : Buffer.concat([box('ftyp'), box('mdat', 8), box('moov', 8)]))
  }
  const r = await makeMp4s(dir, { exec })
  assert.equal(r.height, 720)
  assert.deepEqual((await readdir(dir)).sort(), ['master.m3u8', 'progressive-faststart.mp4', 'progressive-moovlast.mp4'])
})

test('a wrong moov position fails the run and leaves no half file', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'title-'))
  await writeFile(join(dir, 'master.m3u8'), MASTER)
  const exec = async (_c, args) => writeFile(args.at(-1), Buffer.concat([box('ftyp'), box('mdat', 8), box('moov', 8)])) // never faststart
  await assert.rejects(makeMp4s(dir, { exec }), /moov box is last, expected first/)
  assert.deepEqual((await readdir(dir)).sort(), ['master.m3u8'])
})

test('mp4Checks name each file and its moov', () => {
  assert.deepEqual(mp4Checks({ 'progressive-faststart.mp4': 'first', 'progressive-moovlast.mp4': 'last' }).map((c) => c.ok), [true, true])
  assert.deepEqual(mp4Checks({ 'progressive-faststart.mp4': 'last', 'progressive-moovlast.mp4': null }).map((c) => c.ok), [false, false])
})
