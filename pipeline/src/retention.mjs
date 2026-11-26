// What a Title keeps on disk and how to let go of it. Three things are kept and they are not the same: the packaged files
// (origin/<id>/, what plays), the uploaded file (work/uploads/<upload id>/source.*) and the normalised intermediate
// (work/<job key>/mezzanine.mkv, found from the source's hash). Only the packaged files are needed to play the Title; the other
// two are what packaging it again starts from. Letting go of those loses nothing that plays; letting go of the packaged files
// loses the Title locally. Nothing here touches S3: the uploader profile cannot delete, by design.
//
// Interface: `createRetention({ origin, work, mezzaninePath })`, then `measure(sources)`, `removeKept(sources)`, `removeLocal(id)`.
// A source is `{ uploadId, sha256 }`. `mezzaninePath(sha256)` is where that intermediate would be.
import { readdir, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'

const SAFE_UPLOAD_ID = /^[0-9a-f]{8}$/
const SAFE_TITLE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/

/** The bytes of the files directly in `dir` (0 when it is not there). Neither a Title's folder nor an upload's has subfolders. */
async function folderBytes(dir) {
  const names = await readdir(dir).catch(() => [])
  const sizes = await Promise.all(names.map((n) => stat(join(dir, n)).then((s) => (s.isFile() ? s.size : 0), () => 0)))
  return sizes.reduce((a, b) => a + b, 0)
}

export function createRetention({ origin, work, mezzaninePath = () => null }) {
  const uploadDir = (id) => (work && SAFE_UPLOAD_ID.test(id) ? join(work, 'uploads', id) : null)

  /** The distinct intermediates of these sources (several uploads of one file share one). */
  const mezzanines = (sources) => [...new Set(sources.map((s) => s.sha256 && mezzaninePath(s.sha256)).filter(Boolean))]

  return {
    /** What these uploads keep: `{ source: bytes, mezzanine: bytes, total }`. Bytes, not "present": 0 means nothing is kept. */
    async measure(sources) {
      const source = (await Promise.all(sources.map((s) => (uploadDir(s.uploadId) ? folderBytes(uploadDir(s.uploadId)) : 0)))).reduce((a, b) => a + b, 0)
      const mezzanine = (await Promise.all(mezzanines(sources).map((p) => stat(p).then((s) => s.size, () => 0)))).reduce((a, b) => a + b, 0)
      return { source, mezzanine, total: source + mezzanine }
    },

    /** Removes these uploads' files and their intermediates; returns the bytes freed. The packaged Title is not touched. */
    async removeKept(sources) {
      const before = await this.measure(sources)
      for (const s of sources) {
        const dir = uploadDir(s.uploadId)
        if (dir) await rm(dir, { recursive: true, force: true })
      }
      for (const p of mezzanines(sources)) await rm(p, { force: true })
      return { freed: before.total }
    },

    /** Removes the packaged files of a Title from the local origin; returns the bytes freed. Not a folder of this origin: refused. */
    async removeLocal(id) {
      if (!SAFE_TITLE_ID.test(id)) throw Object.assign(new Error('not a Title id'), { status: 400 })
      const dir = join(origin, id)
      const bytes = await folderBytes(dir)
      await rm(dir, { recursive: true, force: true })
      return { freed: bytes }
    },
  }
}
