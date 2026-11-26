import { METRICS } from '../benchmarks.mjs'

// What the database knows that names a Title, as plain rows for `titles.mjs` to join. Not scoped to a user: who may see what is
// the Titles module's rule, so it is one rule in one place. Newest first, capped: the list is for a person to read, not to page.
const CAP = 2000
const ms = (d) => (d ? d.getTime() : null)

export function createTitleRecords(pool) {
  return {
    /** Uploads that reached an output id. `s3` is whether the upload's own S3 upload stage succeeded. */
    async uploads() {
      const { rows } = await pool.query(
        `SELECT u.id, u.user_id, o.username AS owner, u.source_name, u.source_bytes, u.source_sha256, u.status, u.output_id, u.created_at, u.duration_ms,
                u.snapshot -> 'meta' -> 'options' AS options,
                EXISTS (SELECT 1 FROM upload_stages s WHERE s.upload_id = u.id AND s.stage = 's3-upload' AND s.status = 'success') AS s3
           FROM uploads u JOIN users o ON o.id = u.user_id
          WHERE u.output_id IS NOT NULL ORDER BY u.created_at DESC, u.id DESC LIMIT ${CAP}`,
      )
      return rows.map((r) => ({
        id: r.id, userId: r.user_id, owner: r.owner, name: r.source_name, bytes: r.source_bytes === null ? null : Number(r.source_bytes), sha256: r.source_sha256, status: r.status, outputId: r.output_id,
        at: ms(r.created_at), durationMs: r.duration_ms, options: r.options ?? null, s3: r.s3,
      }))
    },

    /** Workflow runs, with their parameters (the Title is `params.slug` or `params.id`). */
    async workflowRuns() {
      const { rows } = await pool.query(
        `SELECT r.id, r.user_id, o.username AS owner, r.workflow, r.params, r.dry_run, r.status, r.created_at, r.duration_ms
           FROM workflow_runs r JOIN users o ON o.id = r.user_id ORDER BY r.created_at DESC, r.id DESC LIMIT ${CAP}`,
      )
      return rows.map((r) => ({
        id: r.id, userId: r.user_id, owner: r.owner, workflow: r.workflow, params: r.params, dryRun: r.dry_run, status: r.status,
        at: ms(r.created_at), durationMs: r.duration_ms,
      }))
    },

    /** Browser benchmark quadrants: which stream each played, through which Delivery, in which run. */
    async benchmarkSessions() {
      const { rows } = await pool.query(
        `SELECT s.run_id, r.user_id, o.username AS owner, r.started_at, s.slot, s.stream_id, s.delivery, ${METRICS.map(([, col]) => `s.${col}`).join(', ')}
           FROM benchmark_sessions s JOIN benchmark_runs r ON r.id = s.run_id JOIN users o ON o.id = r.user_id
          ORDER BY r.started_at DESC, s.slot LIMIT ${CAP}`,
      )
      return rows.map((r) => ({
        runId: r.run_id, userId: r.user_id, owner: r.owner, at: ms(r.started_at), slot: r.slot, streamId: r.stream_id,
        delivery: r.delivery, ...Object.fromEntries(METRICS.map(([key, col]) => [key, r[col]])),
      }))
    },

    /** An upload's job snapshot (its stages with their results), or undefined. */
    async uploadSnapshot(id) {
      const { rows } = await pool.query('SELECT snapshot FROM uploads WHERE id = $1', [id])
      return rows[0]?.snapshot
    },
  }
}
