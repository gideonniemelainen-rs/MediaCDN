# Architecture

## Target

Browser (React SPA) -> 4x Shaka players -> Media CDN (EdgeCacheService) -> EdgeCacheOrigin(s) -> external public test streams.
Ads: client calls `GET /api/ad` (Cloud Run) and plays the returned clip, served via the `/ads/*` Media CDN route, in a non-focused quadrant.

Decisions: React + Vite + TS, Shaka Player (HLS + DASH), external origins, own ad clips + simple ad API, Terraform.

Status: the Media CDN, Terraform (`infra/` is empty) and the ad service (`ad-service/` is empty) are not built. What exists today is the player, a local origin, S3 buckets as origins, the upload pipeline and a database for history. The local stack below is what runs.

## Local stack

`bash scripts/dev.sh` starts everything (`PIPELINE_PACKAGER=shaka` switches packaging to Shaka Packager).

| Service | Port | Role |
| --- | --- | --- |
| Postgres (`pipeline/compose.yaml`, container `db`) | 5432, loopback | accounts, sessions, upload history, saved benchmark runs |
| Origin (`tools/serve-origin.mjs`) | 8788 | serves `origin/<id>/` (HLS, DASH, ranges, CORS), builds `/index.json`, simulates live HLS at `/live/<id>/` |
| Pipeline API (`pipeline/bin/serve.mjs`) | 8790, loopback | sign-in, uploads and the transcoding job graph, upload history, benchmark runs. Reached through Vite's `/api/pipeline` proxy, so cookies are same-origin |
| Web (`web/`, Vite) | 5173 | the app |

```
browser --/api/pipeline--> pipeline API --> Postgres
   |                           |--> ffmpeg / Shaka Packager --> origin/<id>/ <--- origin server :8788
   '--- 4 players, one delivery each ---> origin :8788 | S3 near | S3 far | Media CDN | direct URLs
```

## Pages

- **Player** (`/`): four quadrants, focus-based audio, and a telemetry panel. Open without signing in.
- **Upload** (`/upload/`): sign-in required. Choosing a file shows the upload options first (packager: the setting, ffmpeg, or Shaka with a content-aware ladder, each with the reason when unavailable from `GET /capabilities`; and, for admins, publishing to S3), then a GitHub-Actions-style graph of the pipeline stages for each upload. The options travel in an `X-Upload-Options` header validated before the file is accepted (`shared/src/upload-options.ts`), are recorded on the job, and decide its graph: an upload that asks for S3 gets `s3-review`, `s3-upload` and `s3-index` after `publish`. The review is a **gate**: it runs the S3 dry run, the job becomes `awaiting` and leaves the queue (so uploads and runs proceed), and `POST /jobs/:id/confirm` or `/decline` answers it; the job's state while it waits is in memory only, so a restart fails a waiting job (the local Title stays). The S3 work is `pipeline/src/s3.mjs`, shared with the S3 workflows. The bucket is the Publishing setting's `s3Bucket`, else `S3_BUCKET`, resolved when a job starts (so a job uses one bucket throughout) and by the capabilities and the workflows' default each time they are asked. Machine-specific settings such as `S3_BUCKET` are read from `.env.local` at the repository root when the pipeline server starts (`pipeline/src/env-file.mjs`; the environment wins over the file).
- **Workflows** (`/workflows/`): admin only. A list of the standalone tasks, a form for each drawn from its parameters, the same stage graph and live log as an upload for every run, the dry-run then Confirm flow for the S3 tasks, copy-paste cards for the tasks the API never runs, and the history of past runs. A finished benchmark run links to its Title's page, where its report is drawn.
- **Titles** (`/titles/`, and `/titles/?id=<id>` for one): sign-in required. The list and the page of each Title, see Titles below.
- **Settings** (`/settings/`): sign-in required, read-only for a non-admin. A card per settings group with where each value comes from (default or override), Reset, and Save checked against the group's revision, so a change someone else made is a conflict and not an overwrite.
- **Analysis** (`/analysis/`): sign-in required. Upload history and saved benchmark runs. Opening a run rebuilds its comparison table and three time-series charts (bitrate, buffer, segment time) from the stored telemetry.

There is no router; pages are pathnames (`web/src/routes.ts`) and the navbar links reload the page.

## Deliveries

Each quadrant picks its own delivery, so one title can be compared across sources live. A delivery is a base URL and, for most, an `index.json` listing its titles.

| Delivery | Source | Variable |
| --- | --- | --- |
| `direct` | public third-party URLs | none |
| `local` | the origin on this machine | `VITE_LOCAL_BASE` |
| `s3-near`, `s3-far` | two S3 buckets, no CDN | `VITE_S3_NEAR_BASE` (or `VITE_S3_BASE`), `VITE_S3_FAR_BASE` |
| `cdn-public`, `cdn-s3` | Media CDN in front of a public origin or S3 | `VITE_CDN_BASE` |

The variables are defaults. **Settings** (groups `deliveries`, `packaging`, `publishing`, `player`, `origin`; schema in `shared/src/settings.ts`) are stored as sparse overrides in the `app_settings` table, one row per group, and served publicly by `GET /api/pipeline/settings`; only an admin can `PUT /settings/<group>` or `DELETE /settings/<group>/<field>`, with an `If-Match` revision check per group. Each client merges the overrides over its own defaults and keeps working on them if the API is unreachable: the web app refetches on tab focus (`web/src/settings/store.ts`), the pipeline reads the packaging group for each job (`createSteps`), and the origin reads the origin group with a 5 s cache (`tools/origin-settings.mjs`). Settings never hold secrets, and boot-time values (ports, `DATABASE_URL`) stay in env.

The telemetry table marks the best value per metric when quadrants play the same stream. Unfocused quadrants are capped at 360p, so bitrate compares unfairly between a focused and an unfocused quadrant. A saved run records each quadrant's cap, and its charts say when the caps differed. Both the live table and a reopened run leave the average bitrate unmarked, with a note, when quadrants playing the same stream had different caps. The "uncapped" switch in the header lifts the cap on every quadrant, and the "compare" presets turn it on, so those comparisons are at equal quality. Segment times still depend on the rung chosen, so they are marked either way.

## Ingest

Uploads go through `pipeline/`: probe, validate, normalise (to a constant-frame-rate, SDR, stereo mezzanine), ladder (a CRF probe picks per-title rungs and rates, so screen recordings cost a fraction of film; Shaka path only), package, verify, publish into `origin/ugc-<name>/`. Two packagers write the same layout: `scripts/package.sh` (ffmpeg, the default) and `pipeline/scripts/package-shaka.sh` in the worker image (Shaka Packager, CMAF). Both take their ladder from `shared/src/ladder.ts` through `RUNGS`, and the file names of a Title from `shared/src/title-layout.ts`, and hold neither a table nor a layout name of their own; `node scripts/package-title.mjs <id>` packages a title by hand. Each job and stage is recorded in the database. See `plans/transcoding-pipeline.md` and `plans/upload-page.md`.

## Workflows

The standalone scripts are Workflows (`shared/src/workflows.ts` holds each one's parameters and stages; `pipeline/src/workflows/` holds what it does). A Run is a Job on the same runner as an upload, so it has the same stage graph, live log and history, and both take turns on one queue (`pipeline/src/queue.mjs`). Most Workflows run the existing script as a child process, with arguments passed as data and an environment of `PATH` plus what the Workflow hands it (`workflows/spawn.mjs`); the benchmark is a function call (`tools/bench-run.mjs`) whose report is saved with the Run, never over `bench/report.json`. Package-a-title packages beside the Title and swaps it in only once it verifies. The two S3 Workflows are gated: a real run needs the id of a successful Dry run (`checkConfirm` in `runs.mjs`), and the AWS CLI gets the bucket and the host's profile location, never keys or server secrets. API: `GET /workflows`, `POST /workflows/:id/runs`, `GET /runs`, `/runs/:id`, `/runs/:id/events`, `/runs/:id/files/<name>.json`, all admin only. See `plans/workflows.md`.

Stages pass results to each other through a declared interface, not a shared object (`pipeline/src/handoff.mjs`): a stage returns an `out` next to its `result`, and reads the `out` of the stages it depends on from `ctx.in`, limited to its own upstream stages and to what it declared. The tables are `UPLOAD_HANDOFF` in `steps.mjs` and each workflow's `handoff`; a read of anything undeclared, or an `out` that differs from the declaration, fails the stage with `E_HANDOFF`. A golden test (`results.golden.test.mjs`) pins the shape of every stage's `result`, since the Upload page, the history and any per-upload analysis read them. `bin/ingest.mjs` runs probe, validate and normalise through the same runner and steps.

## Titles

A Title has no record of its own. It is an id that names `origin/<id>/`, an upload's `output_id`, the `slug` or `id` parameter of a workflow run, and the stream a browser benchmark played (`<id>-hls`, `<id>-dash`, `live-<id>`). `pipeline/src/titles.mjs` joins them on request: the Titles module takes the folders of the origin, rows from the database (`db/title-records.mjs`: uploads, workflow runs, benchmark sessions) and the stored benchmark reports, and answers `list`, `get`, `analysis`, `keptSource`, `removeKept` and `removeLocal`. The records are a seam with two adapters, the database's and, in the end-to-end test, one read from the jobs themselves. Who sees what is decided in that one place: an admin sees every Title; anyone else sees the samples (a Title nobody uploaded) and the Titles they uploaded, and on each only their own events; another user's Title is reported as missing. A stream id is matched to a Title only against the Titles that are known (`titleOfStream`), never by stripping a suffix on its own. Where a Title is in S3 is only what a successful upload to S3 recorded; a page load never calls AWS.

API (signed in): `GET /titles`, `/titles/:id`, `/titles/:id/analysis`; `POST /titles/:id/repackage` (a new upload job on the kept file with the chosen options; the whole pipeline runs again and the Title is replaced when it publishes, `normalise` being cached by the source's hash so the intermediate is reused when it is still there); `DELETE /titles/:id/kept` (the uploaded files and intermediates the caller may remove) and `DELETE /titles/:id` (the packaged files on the local origin; the uploader or an admin, a sample being the admin's). Removals and re-packaging are refused (409) while an upload job for the Title runs or waits at a gate. Publish and Benchmark are not Title endpoints: the page starts the existing workflows (`upload-s3`, `bench`) with the Title's parameters, since the dry-run rule and the admin rule live there, and builds the benchmark's targets from the Deliveries in Settings that list the Title in their index.

Benchmark reports are kept in the database (`artifacts`, owner kind `workflow_run`, written when a real benchmark run succeeds, or the first time an older run's file is read: `run-reports.mjs`), so they outlive `work/runs/<id>/`. Retention (`retention.mjs`) distinguishes what plays (the packaged files) from what packaging again starts from (the uploaded file, the normalised intermediate); nothing is removed by default and nothing expires. S3 is never deleted from: the uploader profile has no DeleteObject by design. See `plans/titles.md` and `plans/titles-phase-b.md`.

## Accounts and history

Local users with cookie or bearer sessions; a seeded `admin` / `admin` account, flagged with a banner until its password is changed (not enforced; a prototype default, safe only because everything binds to loopback). Everyone sees their own uploads and runs; an admin sees all. See `plans/history-storage.md`.

## Plans

`docs/plans/` holds the plans, each with a status line. `plans/audit-2026-11-23.md` is the most recent check of all of them against the code.
