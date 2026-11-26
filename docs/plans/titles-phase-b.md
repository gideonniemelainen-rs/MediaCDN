# Step 7, phase B: Titles and analysis

Status: planned 2026-11-26, after phase A was used (upload options, Shaka, S3 with the gate, the bucket setting: all checked by the owner). Replaces items 7-12 of `titles.md`, which stays the record of phase A and of decisions 1-8. Terms are in `CONTEXT.md`. Decisions 1-5 confirmed by the owner 2026-11-26. Item 7 done 2026-11-26 (`pipeline/src/titles.mjs`, `db/title-records.mjs`, `GET /titles` and `/titles/:id`, wired in `bin/serve.mjs`; 21 new tests, node suites 469 pass, 1 skipped). Item 8 done 2026-11-26 (migration 004 lets a workflow run own artifacts; `run-reports.mjs` keeps a successful, real benchmark's report in the database as the run ends and, for an older run, finds it in its file and keeps it from then on; `GET /titles/:id/analysis` returns the Title's uploads (stage timings, the ladder and validation warnings, options), its stored benchmark reports and the browser benchmark's quadrants, scoped as the Title is; 11 new tests, node suites 481 pass, 1 skipped; the report is not yet rendered anywhere, that is item 10). Item 9 done 2026-11-26 (a Titles page in the nav: the list with where each Title lives, its local size and benchmarks, and `/titles/?id=<id>` with where it lives, a Watch in the Player link and its events newest first; the tabs wait for item 10, which adds the analysis they hold; 22 new web tests, web 365 pass, `tsc -b`, `vite build` and `oxlint` clean; not seen in a browser). Item 10 done 2026-11-26 (the Title page has Overview, Upload analysis and Delivery analysis tabs, the analysis fetched when its tab is first opened: per upload a stacked bar of time by stage, a stage table with shares and the slowest, the ladder against the fixed table rung by rung, validation warnings, and a comparison with the median of the Title's other uploads; per Title the per-round first-segment and TTFB lines of a chosen benchmark run, the report's tables and cost note, the runs over time, and the Player's quadrants as a table; a stored report of an unknown version is said to be unreadable rather than drawn; `LineChart` gained `formatX`, `xLabel` and `slotName`, defaulting to what it did; `?bench=`, `BenchPanel`'s `runId`, `loadRunReport` and the Workflows page's Open in Player are gone, the Workflows run showing a link to the Title page instead, and an upload's row on the Analysis page links to its Title; 28 new web tests, web 382 pass, node 481 pass, `tsc -b` and `vite build` clean; not seen in a browser). Item 11 in two parts; part a done 2026-11-26 (an Actions section on the Overview tab for an admin: Publish to S3 starts the `upload-s3` workflow as a dry run, shows its listing, and offers Confirm only while that dry run is good, naming the dry run's own parameters; Benchmark starts the `bench` workflow with a target for each enabled Delivery that has a base URL and lists the Title in its index, saying why any other was left out, and leads to the Delivery analysis when it has succeeded; both say why they are not offered when there are no local files; 16 new tests, web 398 pass; not seen in a browser). A deviation from the plan: there are no `POST /titles/:id/actions/*` endpoints, because the page already knows the Deliveries, their indexes and the dry-run rule, and the existing `POST /workflows/:id/runs` is where the rules live; the actions call it with the Title's parameters filled in. Part b done 2026-11-26 (re-package, as "Package again": `POST /titles/:id/repackage {options}` finds the newest successful upload of the Title, visible to the caller, whose file is still in `work/uploads/`, links it into a new upload job (a hard link, falling back to a copy) with the Title's own id and the chosen options, and returns the job's id; the whole pipeline runs again, so the Title is replaced when it publishes, and because `normalise` is cached by the source's hash the intermediate is reused when it is still there, which is decision 5's "mezzanine if present, else source" without a second code path; the options are validated as an upload's are (S3 admin-only, capability checks now one function shared with `POST /uploads`), a Title with a job still running or waiting at a gate is refused with 409, someone else's Title and a sample are 404; the Title's detail says whether a file is kept (`kept`); the card reuses the Upload page's options panel and follows the job, pointing to the Upload page when it waits at the S3 gate; it is for whoever may see the Title, while Publish and Benchmark stay admin-only; tests across the module, the server, the web, and a real-ffmpeg end-to-end that uploads, packages again and sees the same Title replaced with the normalise stage cached; node suites 487 pass, 1 skipped, web 405 pass; not seen in a browser). One deviation: a sample Title cannot be packaged again here, because it has no upload; it is re-packaged by the Package a title workflow. Item 13 done 2026-11-26 (README, `docs/architecture.md`, `CONTEXT.md` and the manual checklist below; the old Open in Player item in `gui-pages.md` is marked superseded). **Phase B complete; step 7 is done.** Not verified by me: every page in a browser, a real S3 bucket, Shaka. Item 12 done 2026-11-26 (retention: `retention.mjs` holds the disk work, the Titles module decides who may; the list shows what each Title keeps to package again, and the detail what it keeps in three parts (packaged files, the uploaded file, the normalised intermediate, found from the source's hash); `DELETE /titles/:id/kept` frees the uploaded files and intermediates the caller may remove (their own, or all for an admin) and the Title keeps playing, `DELETE /titles/:id` removes the packaged files from the local origin (the uploader or an admin; a sample is the admin's, 403 otherwise), both refused with 409 while a job for the Title runs or waits at a gate, both 404 for a Title that is not the caller's, ids checked before any path is built; the page shows a Kept on disk card whose two removals each ask first and say what they cost, including that nothing in S3 changes; nothing is removed by default and nothing expires; 40 new tests, node suites 502 pass, 1 skipped, web 414 pass; not seen in a browser). Two deviations: removal is not recorded as an event, because events are derived from records and there is no store for it (the card simply shows less kept), and only the intermediate file is removed, not its job record, which is what lets the pipeline see it is missing and make it again. Where the plan and the records disagree: bytes per rung are not recorded by the upload (only the packaged total), so the ladder table shows rates against the fixed table, and the comparison is with this Title's other uploads, not the user's median across Titles. A benchmark run's row on the Analysis page is not linked to a Title (its streams resolve to one only against the known Titles, which the page does not have). Two points the plan did not spell out in item 7: the workflows are admin-only, so Title actions (item 11) are admin-only too; and a Title that exists only in S3 is visible to admins only.

## Why

Phase A gave an upload its choices and its S3 gate. What is still missing is the review the owner asked for: after an upload, "deeply analyze the uploading workflow performance for future reference", and benchmark the delivery of that same Title once it is in S3, each run tied to it. Today a Title is only a folder name; its uploads, runs and benchmarks are three unrelated lists (Analysis page), and the interim "Open in Player" shows a benchmark's numbers without loading the video.

## What the records already say about a Title

| Place | How it names the Title | Notes |
|---|---|---|
| `origin/<id>/` | directory name | what is playable locally; sample titles and uploads alike |
| `uploads.output_id` | column | set when the pipeline has chosen the id; the upload's snapshot holds its options, stage timings and results |
| `workflow_runs.params` | `slug` or `id` | package, upload-s3, rebuild index, benchmark; the snapshot holds the run's stages |
| `benchmark_sessions.stream_id` | the Title id with `-hls`, `-dash`, `live-` decoration | the browser benchmark; one row per quadrant |
| `work/runs/<id>/report.json` | by run | the CLI-style benchmark report; a file only |
| S3 bucket | prefix `<id>/` and the index | cannot be listed without the aws CLI; the review stage already asks if a Title is there |
| `work/uploads/<id>/`, `work/<jobKey>/mezzanine.mkv` | by upload | kept source and mezzanine, never deleted |

Decision 6 stands: derive Titles by joining these, no `titles` table.

## Target shape

**`pipeline/src/titles.mjs`** (one module, deep: a small interface over all the joining). `createTitles({ origin, work, db, s3Index })` returns:
- `list({ user })` -> `[{ id, local: {present, bytes}, s3: {known, present}, createdAt, source: 'upload' | 'sample', uploads: n, runs: n, lastBenchmark }]`
- `get(id, { user })` -> the same, plus `events` (uploads, workflow runs, benchmark sessions, newest first, each with a type, time, status and a link to its snapshot) and `retention` (what is kept and sizes).
- Stream-id matching is one function, `titleOfStream(streamId, knownIds)`: strip the known decorations, then require an exact id match against the known Titles, so an id that happens to end in `-hls` is resolved by the known list and never by the suffix alone.
- The seam is the dependencies: the origin and work directories, the db handles, the S3 lookup. Tests use temp directories and the real Postgres test schema, as the other db tests do.
- S3 presence is only ever what the last review or index run recorded (an event), not a live listing: a page load never calls AWS.

**API** (signed in; a non-admin sees their own uploads' Titles and the samples, an admin sees all):
- `GET /titles`, `GET /titles/:id`
- `GET /titles/:id/analysis` -> the numbers the charts need, already shaped (see Analysis)
- `POST /titles/:id/actions/{publish|benchmark|repackage}` -> starts the matching Workflow run with the parameters filled in and returns the run id; the run's rules (dry-run, confirm, admin-only S3) are the Workflow's own, not re-implemented
- `DELETE /titles/:id/kept` (source and mezzanine) and `DELETE /titles/:id` (the local Title), both admin or owner, both refused while a job or run for the Title is active

**Pages.**
- `/titles/` the list, `/titles/?id=<id>` one Title (no router, as for the other pages): header with where it lives and sizes; tabs Overview (events), Upload analysis, Delivery analysis; the actions as buttons that open a short confirm panel, not a form of raw fields.
- The Player's `?bench=` path and "Open in Player" go; the Analysis page keeps the run list but each row links to its Title.

**Analysis.**
- *Upload*: per-stage time (a stacked bar), the ladder chosen vs. the fixed table with bytes per rung, validation warnings, the packager and options used, and this upload compared with the Title's earlier uploads and with the median of the user's. Everything is already in the upload snapshot, so no new capture.
- *Delivery*: per Delivery, first-segment and TTFB by round, percentiles, throughput, cache hit ratio, the cost projection; the same Title's runs over time. The benchmark report becomes durable: stored as an `artifacts` row (a migration extends `owner_kind` with `workflow_run`), written when the run ends, so deleting the work directory does not lose it.
- Two chart additions beside `LineChart`: a per-round series and a grouped/stacked bar; the maths stays in `chart-math.ts`, pure and tested.

**Retention.** The Titles page shows what each Title keeps and its size (source, mezzanine, packaged files, run reports). "Remove source and mezzanine" frees it and records an event; re-package is then off for that Title with the reason. "Delete local Title" removes `origin/<id>/` and says S3 is untouched (no DeleteObject by design). No automatic expiry in this step: a default rule is proposed below, not enforced.

## Work, in order

Each item ends green (`node --test shared/ scripts/ pipeline/ tools/`, `cd web && npx tsc -b && npx vitest run && npm run build`), one commit each.

7. **Titles module and API (read side).** `titles.mjs`, `titleOfStream`, `GET /titles`, `GET /titles/:id`, scoping by user. Tests: joining across all record kinds, the suffix edge case, a Title only in S3 events, scoping, no AWS call.
8. **Durable benchmark reports.** Migration 004, an artifact written at the end of a benchmark run (and backfilled lazily from `report.json` on first read), `GET /titles/:id/analysis`. Tests with the real schema.
9. **Titles pages.** Route, list, Title page with Overview, pure view-logic modules tested, components by static rendering as before.
10. **Analysis views and charts.** Upload and Delivery tabs, the two chart variants; remove Open in Player and `?bench=`; Analysis rows link to the Title.
11. **Title actions.** The three action endpoints over the existing Workflows; buttons and confirm panels; benchmark across the Deliveries enabled in Settings (targets from `deliveries.ts`, none typed); the result appears on the Title when the run ends.
12. **Retention.** Sizes, remove kept files, delete local Title, the active-job guard; re-package disabled with a reason when the source is gone.
13. **Docs.** README (flows, not scripts), `docs/architecture.md`, `CONTEXT.md` (Title, Event, Retention), the manual-check list in `docs/plans/gui-pages.md`.

## Decisions proposed (to confirm)

1. **Samples count as Titles** (source `sample`), listed with the uploads, so the benchmark flow works on them too. Recommended: yes.
2. **Visibility:** non-admins see their own uploads' Titles plus samples; admins see everything. Recommended, matching how uploads are scoped today.
3. **Benchmark action** runs the existing browser-less benchmark Workflow against the enabled Deliveries and records it on the Title; the browser benchmark (the Player's quadrants) stays as is and its sessions also appear as events when the stream id resolves to a Title. Recommended.
4. **Retention default:** keep everything (as now), show sizes, and offer removal by hand. No expiry job in this step. Recommended; an expiry setting can follow once sizes are visible.
5. **Re-package** reuses the mezzanine if present, else the source, with a chosen packager, and replaces the local files; S3 is not touched until a publish is confirmed again. Recommended.

## Verification

- Automated per item as above; item 7 and 8 against the Postgres test schema, item 12 against temp directories.
- Manual (owner), the checklist for the whole step: open `/titles/`, check a sample Title and an upload's Title, read the Upload analysis against the Upload page's stage timings, run a benchmark from the Title and see it appear in Delivery analysis, remove a kept source and see re-package turn off, delete a throwaway local Title. S3 listing checks remain the owner's (a real bucket).

## Risks

- **Join cost:** the list joins four stores per request; fine at this size (tens of Titles), to be cached or indexed if it grows. Measured in item 7, not assumed.
- **Old records:** uploads made before `output_id` was reliably set, and runs whose params use other names, may not join. Shown as "unattributed" in the Analysis list rather than dropped.
- **Report shape drift:** the stored benchmark report carries `schema_version`; the analysis reads it defensively and shows "report format not supported" instead of failing.
- **Deleting while in use:** a delete or removal racing a running job; the guard in item 12 refuses it, tested with a stub job.

## Manual check (the only test of the pages in a browser)

Restart the dev server first. None of this has been seen in a browser.

1. `/titles/` as admin: the samples and your uploads are listed, each with where it lives and its sizes; a sample is marked. As a non-admin: only the samples and your own uploads.
2. Open a Title you uploaded: Overview shows where it lives, a Watch in the Player link that plays it, and its events newest first.
3. Upload analysis: the stage bar and table match what the Upload page showed for that upload; the ladder table compares with the fixed table; a second upload of the same file is compared with the first.
4. Overview, **Benchmark** (admin): it lists the Deliveries it will use and why it left others out; run it; when it succeeds, "See it in Delivery analysis" shows the per-round charts and tables. Run it again and the runs-over-time chart appears.
5. Overview, **Publish to S3** (admin): Dry run lists the files and writes nothing; Confirm appears only while the dry run is good; confirm only against a bucket you mean to write to.
6. Overview, **Package again**: choose the other packager; Start; follow the job (it should show the normalise stage as reused) and see the Title replaced. With S3 chosen it waits at the review: answer it on the Upload page.
7. **Kept on disk**: sizes add up to what you expect. "Let go of the uploaded file" asks first; after it, the Title still plays and Package again says nothing is kept. "Remove the local Title" asks first and says S3 is untouched; after it, the Title stops playing and its history remains.
8. Both removals and Package again refuse while an upload of that Title is still running.
9. The Player's benchmark panel still takes a report file (`bench/report.json`); `/?bench=<id>` no longer does anything.
