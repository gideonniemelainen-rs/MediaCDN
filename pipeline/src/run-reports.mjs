// Benchmark reports outlive their run directory. The report stage writes work/runs/<id>/report.json; this keeps a copy in the
// database when the run succeeds, and finds one for a run that finished before that existed (read from the file, kept from then on).
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const RUN_ID = /^[0-9a-f]{8}$/
const BENCH = 'bench'

export function createRunReports({ work, repo }) {
  async function fromFile(runId) {
    if (!RUN_ID.test(runId)) return null
    try {
      const report = JSON.parse(await readFile(join(work, 'runs', runId, 'report.json'), 'utf8'))
      return report && typeof report === 'object' ? report : null
    } catch {
      return null
    }
  }

  return {
    /** Called on every change of a run; keeps the report of a benchmark that has just succeeded. Never throws into the run. */
    async keep(job) {
      if (job.meta.workflow !== BENCH || job.status !== 'success' || job.meta.dryRun) return
      const report = await fromFile(job.id)
      if (report) await repo.saveReport(job.id, report)
    },

    /** `{ schemaVersion, report }` for a benchmark run, or null when the run has none (still running, failed, or the file is gone). */
    async get(runId) {
      const stored = await repo.getReport(runId)
      if (stored) return stored
      const report = await fromFile(runId)
      if (!report) return null
      await repo.saveReport(runId, report)
      return { schemaVersion: 1, report }
    },

    /** The runs repository, with a benchmark's report kept as the run ends. A failure to keep it is logged, never the run's. */
    recording(runsRepo) {
      return {
        ...runsRepo,
        upsert: async (job) => {
          const recorded = await runsRepo.upsert(job)
          await this.keep(job).catch((e) => console.error(`history: could not keep the report of run ${job.id}: ${e.message}`))
          return recorded
        },
      }
    },
  }
}
