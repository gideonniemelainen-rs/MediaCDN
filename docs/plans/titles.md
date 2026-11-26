# Step 7: Titles, with upload options, S3 publishing and analysis in the app

Status: planned 2026-11-26, decisions settled (listed at the end). Phase A item 1 done 2026-11-26 (`shared/src/upload-options.ts`: `{ packager: default | ffmpeg | shaka, publishToS3 }`, `validateUploadOptions` with the admin-only S3 rule (refused, not ignored) and unknown keys refused, the header encoding and parsing, `effectivePackager`, and `uploadStages(options)` with the three S3 stages after `publish`, the review being a `gate`; the upload graph's stage definitions moved from `stages.mjs` into `shared/` so the page and the server share one; `PACKAGERS` defined once in `settings.ts`; 12 tests, node suites 393 pass, 1 skipped; the bucket is the server's and not an option, a change from the sketch in Target shape). Item 2 done 2026-11-26 (`pipeline/src/capabilities.mjs` looks at the machine, never the network: ffmpeg and ffprobe, Docker and the worker image the Packaging setting names, the aws CLI and the server's `S3_BUCKET`, each with the reason and what to do when off; answers are kept 30 s and overlapping callers share one look; Shaka is also off without ffmpeg on the host; `GET /capabilities` for any signed-in user, with S3 reported to a non-admin only as not for them and the bucket never revealed; 12 tests; run for real on this machine it found ffmpeg and Shaka available and S3 off because `S3_BUCKET` is not set in the shell, so the dev server needs `S3_BUCKET=<bucket>` for the S3 option to appear; node suites 405 pass, 1 skipped). Item 3 done 2026-11-26 (`X-Upload-Options` on `POST /uploads` is parsed and validated before the file is accepted, with the admin-only S3 rule and, when the server has capabilities, a refusal that carries the reason when the chosen packager or S3 is not available; the options are stored on the job's meta, so they are in its snapshot and history; a job's graph is `uploadStages(meta.options)` and its hand-off tables `uploadHandoff(stages)`, the base tables fitting a graph with the S3 stages since those declare nothing; the upload's own packager is laid over the Packaging setting in `context(meta)` while the image and quality stay the setting's, `default` meaning the setting; no options behaves exactly as before and the golden result test and both e2e suites pass unchanged; 8 new tests; one flaky test of mine fixed, a run id that is all digits made its own upper-case form a valid id; node suites 413 pass, 1 skipped). Until item 6 the real steps have no S3 stages, so a real upload that asks for S3 would fail at its review stage with a missing-step error; the page does not offer it until then. Item 4 done 2026-11-26 (the Upload page: choosing or dropping a file only picks it, and an options panel shows before anything is sent: three packaging choices (the Packaging setting, ffmpeg with the fixed ladder, Shaka Packager with content-aware encoding), each switched off with the server's reason when it is not available, and, for an admin, Upload to S3 with the bucket and the promise of a confirm, hidden from anyone else and shown off with the reason when the server is not set up for it; a one-sentence plan of what will happen; Start is off, with the reason, while the choice cannot work; the draft graph is `uploadStages(options)` from `shared/`, so the S3 stages appear in it; an older server that cannot answer `/capabilities` still works, every choice offered and the server having the last word; `options.ts` is pure; 28 new tests, web 334 pass, `tsc -b`, `vite build` and `oxlint` on the new files clean). Not verified: the page in a browser. Item 5 done 2026-11-26 (the gate: a step that returns `status: 'awaiting'` stops the job there, the stage is `awaiting` and the job is `awaiting` (neither done nor failed, so what needs it stays queued), and `runJob` returns; the job manager keeps the job's context and the stages' outputs in memory and frees the queue, so an upload or a run proceeds while it waits; `resolveGate(id, { confirm, by })` confirms (the gate becomes `success` with who confirmed on its result, and the rest is queued like any other work, reading what the earlier stages handed on) or declines (the gate becomes `declined`, what needs it is skipped, and the job is a success: the local Title is published); each job can be answered once (409 after, 404 for a job that is not there); `POST /jobs/:id/confirm` and `/decline` answer for the job's owner or an admin, someone else's job reported as missing, signed out 401; a restart fails a waiting job as interrupted while the local publish stays; a job whose context or hand-off tables cannot be made now fails at its first stage instead of staying queued for ever; 26 new tests including over real HTTP and the event stream; node suites 433 pass, 1 skipped). The page does not show the new statuses yet (item 6). Item 6 done 2026-11-26 (the S3 work is one module, `pipeline/src/s3.mjs`, which the S3 workflows and the upload's stages share, with the uploader profile as the default and no access key ever passed; the upload pipeline's `s3-review` runs the dry run and also asks whether the Title is already in the bucket, then waits at the gate with the destination, file count, size and whether files that differ will be replaced, `s3-upload` and `s3-index` run only after a Confirm, and a server with no bucket fails the stage with `E_S3_NOT_CONFIGURED`; the Upload page shows the new statuses, draws a waiting job's graph with its stage selected and a gate panel with Confirm and Don't upload, and shows each S3 stage's result; a real-ffmpeg end-to-end test with a stand-in `aws` that records every call shows the job reaching the review with the local Title published and nothing written to the bucket, then confirming writing segments, manifests and the index in that order, declining writing nothing, and an upload without the option never touching the CLI; the fake `aws` moved to `testing/fake-aws.mjs` for reuse; the DB tests that start servers now close them before the schema, which fixed two test processes that would not exit; 31 new tests; node suites and web 345 pass). **Phase A complete.** Not verified: the Upload page and the gate panel in a browser, and a real bucket (a real S3 upload needs `S3_BUCKET` on the server and your uploader profile; the dev server needs a restart for any of this). Items 7-12 (phase B) were re-planned after phase A was used: see `titles-phase-b.md`, which is also where their status is. Seventh step. It replaces the proposal in `title-analysis.md` (kept for its question list) and builds on steps 1-6 (`shared-ladder.md` ... `stage-handoff.md`). Terms are in `CONTEXT.md`.

## Why

Steps 4 and 5 turned the standalone scripts into Workflows with a page, which is useful as a diagnostic surface: a form per script, a run, a log. The owner's review of it: that is still "toy scripts with a GUI". The product flows should live in the app itself, with the choices a person actually makes shown up front:

- When uploading a video, choose how it is processed *before* the pipeline runs: use the Shaka Packager (content-aware encoding) or ffmpeg's fixed ladder, and whether to upload the result to S3.
- Once a Title exists, everything about it is in one place: where it lives (local origin, S3), how its upload performed, how its delivery benchmarks compare, and the actions on it (re-package, publish to S3, benchmark).

The Workflows page stays, for what it is good at: running one task by hand and reading its log.

## What exists to build on

- **The Upload page has no options.** Choosing a file starts the upload at once (`UploadPage.tsx`), as a raw body with an `X-Filename` header (`handleUpload` in `server.mjs`). The graph is fixed (`STAGES`), the page draws it from `/stages` before a job exists.
- **The packager is a global setting**, read once per job at its start (`createUploadPipeline`'s `context`, step 6). Nothing per upload.
- **Content-aware encoding is tied to Shaka.** The ladder stage measures only on the Shaka path, because `package.sh` encodes at target rates and a constant-quality measurement would describe a different encode (comment in `steps.mjs`). So "Shaka Packager (content-aware)" is one honest choice. Shaka needs Docker and the worker image; nothing tells the page whether they are there.
- **S3 publishing exists only as the two gated Workflows** (`upload-s3`, `rebuild-s3-index`), with the dry-run id rule (`checkConfirm` in `runs.mjs`) and the AWS profile from the host. A job has no place to wait for a person: the runner goes through the graph to the end, and the queue is one heavy job at a time.
- **Titles are implicit.** A Title id names `origin/<id>/`, the S3 prefix and the stream ids; uploads record `output_id`, workflow runs record `slug` or `id` in their parameters, browser benchmark runs record stream ids. There is no list of Titles and no page for one.
- **Results are kept, but not all durably.** Upload snapshots and per-stage results are in Postgres (`uploads`, `upload_stages`). A benchmark run's `report.json` is a file under `work/runs/<id>/`. The database already has an `artifacts` table with `owner_kind` limited to `benchmark_run` and `upload`, for blobs that are only rendered.
- **Upload sources are kept** (`work/uploads/<id>/source.<ext>` is never deleted by the stages) and so are mezzanines (`work/<jobKey>/mezzanine.mkv`), so a Title made from an upload can be re-packaged without uploading again. Sample titles have their sources in `media/src/`. There is no retention policy, so the disk grows.
- **Deliveries know their layout.** `shared/src/deliveries.ts` and the effective settings give each enabled Delivery's base URL and index prefix, so "benchmark this Title across the Deliveries" needs no typed URLs.

## Decisions already made

From the owner, 2026-11-26:
1. **One Title-centred step**, not an upload-options step followed by a separate analysis step.
2. **S3 gate inside an upload: pause after publish for a Confirm.** The job packages and publishes locally, then waits at a gate that shows what would upload (files, size, bucket, destination, whether it overwrites); Confirm continues. This needs a new "awaiting" state in the runner and keeps the dry-run-then-confirm rule chosen in step 4.
3. **The packager default comes from Settings and can be overridden per upload**; the job records what it used.
4. **The Workflows page stays** as the diagnostic surface.

Carried from earlier steps: credentials come from the host AWS profile and are never stored; settings never hold secrets; stage `result` shapes are pinned by the golden test and do not change without updating it on purpose; one commit per work item, tests green at each.

## Target shape

**Upload options.** After a file is chosen, the page shows an options panel and a Start button; nothing is uploaded until Start.
```
shared/src/upload-options.ts   { packager: 'default' | 'ffmpeg' | 'shaka', publishToS3: boolean }   (the bucket is the server's, not an option)
                               validateUploadOptions, effective(options, settings), uploadStages(options) -> the graph
GET  /capabilities             { packagers: { ffmpeg: {available}, shaka: {available, reason?} },
                                 s3: { bucket, available, reason? } }   (Docker and image present; aws CLI and a bucket configured)
POST /uploads                  options in a header (the body is the raw file), validated before the body is accepted;
                               stored on the job's meta, and so in its snapshot and in the history
```
- Shaka is offered with its reason when unavailable ("Docker not found", "worker image missing: docker build -t …"), not hidden.
- "Upload to S3" shows the bucket it would write to (the server's default, shown, not typed by default) and why it is off when unavailable.
- The graph a job has depends on its options: the base stages, plus `s3-review`, `s3-upload`, `s3-index` after `publish` when S3 is on. The page draws the same graph from the shared module before the job exists; the hand-off tables are built per job from its graph.

**The gate.** A stage can be *awaiting*: it has done its part and needs a person. `s3-review` runs the S3 dry run (the same code as the Workflow) and returns `awaiting` with the listing as its result. The runner stops at it without failing; the job manager keeps the job's outputs in memory, frees the queue (a job waiting for a human must not block every upload and run), and resumes it when `POST /jobs/:id/confirm` arrives, queued like any other work. Declining marks the gate and what follows as skipped. Only the person who started the job (or an admin) can confirm; a confirmation is single use; a restart fails a waiting job as interrupted, as it already does for a running one. The local publish has already happened, so declining still leaves a playable local Title.

**Titles.** A Titles area in the app (`/titles/`, and one page per Title):
- the list: every Title with where it lives (local, S3), when it was made and by what (upload, or sample), and its latest benchmark;
- one Title: its events (uploads, packaging runs, S3 publishes, benchmark runs, in order), per-location state, the analysis below, and the actions.
- The first cut derives Titles by joining what is already recorded (decision 6) rather than adding a store.

**Actions on a Title**, each a workflow run underneath with its parameters filled in, launched from the Title page instead of a form of raw fields:
- **Publish to S3**: the same gate as above (a dry run listing, then Confirm).
- **Benchmark**: choose among the Deliveries that serve this Title (from Settings, no typed URLs), run, and the result lands on the Title.
- **Re-package**: with a chosen packager, from the kept source or mezzanine; replaces the local files and records an event.

**Analysis**, on the Title page and replacing the interim "Open in Player" (the `?bench=` path is removed, and the Player's panel goes back to its file picker):
- *Upload performance*: where the time went per stage, the ladder chosen and why against the fixed table, bytes per rung, validation warnings, the packager used; compared with the owner's other uploads.
- *Delivery benchmarks*: per-round first-segment and TTFB lines per target, percentiles, throughput, cache hit ratio, the cost projection; and the same Title's runs over time. Reports are stored durably (the `artifacts` table, with `owner_kind` extended to workflow runs), not only as a file under `work/`.
- Charts need a chart that is not seconds-on-x: the existing `LineChart` takes time series per quadrant; a per-round and a grouped-bars variant are small additions to `web/src/history/`.

## Work, in order

Two phases, each ending in something usable; phase B is re-planned after phase A has been used (it is listed here to show the whole shape, not as a commitment to build it from this text).

**Phase A: upload options and S3 publishing (the owner's immediate ask)**
1. **Options schema and graph in `shared/`.** `upload-options.ts` with validation, the effective packaging, and `uploadStages(options)`. Pure, tested like `workflows.ts`.
2. **Capabilities.** `GET /capabilities` with probes for Docker, the worker image, the `aws` CLI and a configured bucket (cached briefly, injectable for tests); the settings schema gains nothing.
3. **Options through the server.** The header, validated before the body; stored in `meta`; `context` merges them over the Settings default; the graph and hand-off tables built per job; `/stages` takes the options. Existing behaviour with no options is unchanged and the golden test still passes; it gains a Shaka-option case that checks shapes only when Docker is present.
4. **The Upload page.** Choose a file, review options (defaults from Settings, availability and reasons, the S3 destination), Start; the draft graph follows the options. Pure logic tested, components by static rendering, as in step 5.
5. **The gate in the runner and the job manager.** The *awaiting* status; suspending and resuming a job with its outputs kept in memory; releasing the queue while waiting; `confirm` and `decline` endpoints with the ownership and single-use rules; restart behaviour. Tests with stub steps, including that an upload and a run proceed while a job waits.
6. **S3 stages in the upload.** Extract the S3 code from `workflows/index.mjs` into one module both use; `s3-review` (dry run, awaiting), `s3-upload`, `s3-index`; the gate panel on the Upload page (files, size, bucket, destination, overwrite) with Confirm and Decline. Tests with the fake `aws` from step 4, covering every refusal.

**Phase B: Titles and analysis**
7. **Titles API.** `GET /titles`, `GET /titles/:id` joining uploads, workflow runs, benchmark runs and what is on disk; reports stored as artifacts.
8. **The Titles page and a Title page** with events and locations.
9. **Analysis** on the Title page: upload performance, delivery benchmark charts; remove "Open in Player" and `?bench=`.
10. **Title actions**: publish, benchmark across Deliveries, re-package.
11. **Retention**: sizes per Title on the Titles page, removal of the kept source and mezzanine (re-packaging then needs a new upload), an explicit delete of the local Title, and a rule for what is kept by default; the details are settled when phase B is planned (see decision 7).
12. **Docs**: README (the flows, not the scripts), `docs/architecture.md`, `CONTEXT.md` (Title becomes a thing with a page; Upload options; Gate), the manual-check list.

## Verification

- `node --test shared/ scripts/ pipeline/ tools/` and `cd web && npx tsc -b && npx vitest run && npm run build && npx oxlint` at each item; the golden result test unchanged unless an item says otherwise.
- Phase A manual: upload a clip with defaults (same as before); with Shaka on (needs Docker and the image) and see the ladder stage measure; with Shaka unavailable and see why; with S3 on, reach the gate, read the listing, Decline (the Title is still playable locally), then again and Confirm (only against a bucket you mean to write to).
- The Shaka path and real S3 cannot be exercised by the automated suites without Docker and AWS; those are the owner's checks.

## Risks and open questions

- **A job that waits.** The gate is the first place a job outlives its queue turn and holds state in memory only. A restart loses the wait (the job fails as interrupted, the local publish stays). The in-memory outputs and the runner's re-entry are the careful part of item 5.
- **Disk growth.** Kept sources and mezzanines make re-packaging possible and fill the disk. Retention is not designed; the Titles page is the natural place to show sizes and offer removal, but that is not in this step unless added.
- **Who may do what.** Uploading is open to any signed-in user; Shaka runs the user's file in a container with no network, and S3 publishing writes to a shared bucket. See decision 5.
- **Joined Titles are only as good as their ids.** Stream ids carry the Title id with a `-hls`, `-dash` or `live-` decoration; a join by prefix is fragile if a Title id ever ends like one. See decision 6.
- **Size.** Twelve items; phase A is six and is the first usable result. If phase B's design changes after phase A is used, it is re-planned rather than built from this text.

## Decisions (2026-11-26, later)

5. **Access:** publishing to S3 is admin-only (the option is shown only to admins and refused by the server for anyone else); the packager choice, Shaka included, is for every signed-in user.
6. **Titles are derived** by joining the existing records for the first cut; no `titles` table.
7. **Retention is designed in this step**, in phase B (work item 11 below), not left as is. The rule and what "remove" covers are settled when phase B is re-planned: the Titles page shows what each Title keeps on disk (source, mezzanine, packaged files, run reports) and its size, and offers removal of what is not needed to play it (the source and mezzanine), with a Title deleted from the local origin as a separate, explicit action. Deleting from S3 is out: the uploader profile has no DeleteObject by design.

## Update (2026-11-26, after phase A)

8. **The S3 bucket is a Setting** (group `publishing`, field `s3Bucket`, validated as a bucket name), added at the owner's request after phase A: it overrides `S3_BUCKET` from the environment or `.env.local`, which stays as the default. The upload's stages use the bucket resolved when the job started; the capabilities and the S3 workflows' default ask each time, so a change takes effect without a restart. This supersedes step 4's decision that the bucket is not a Setting (`workflows.md`). It is a name, not a secret; credentials still come from the host profile.
