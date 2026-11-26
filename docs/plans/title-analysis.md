# Step 7 (proposed): analysis per Title

Status: superseded 2026-11-26 by `titles.md`, which folds this into a Title-centred step with upload options and S3 publishing; kept for its question list. Was: proposed, not planned or built. Raised while reviewing step 5's "Open in Player", which shows a benchmark report in the Player's panel even though the report has nothing to play. This file records the idea and what to settle before planning; it is to be grilled with the owner first (see the grilling skill), not built from this text.

## The idea (from the owner)

A person should be able to upload a video asset and analyse how *that upload* performed, in depth, for future reference: each upload gets a detailed analysis report. Likewise, once the Title is in S3 or similar storage, each delivery benchmark run is tied to that Title and is easy to evaluate from an analysis panel. The Analysis page is where this lives, not the Player.

## What already ties the pieces together

- A **Title** has an id (`<slug>`, `ugc-<name>` for uploads) that names its directory, its S3 prefix and its stream ids.
- An **upload** records every stage with its timing, summary and result (probe facts, validation, normalise decisions, the ladder and why, package size, verify checks), in `uploads` / `upload_stages` and the job snapshot, and its `outputId` is the Title id.
- A **workflow run** records its parameters; `package-title`, `upload-s3` and `bench` take the Title id as `id` or `slug`, so a run can be joined to a Title without a new key.
- A **bench report** is saved with its run (`work/runs/<id>/report.json`) and names the slug it measured.
- A **benchmark run** (browser telemetry) records the stream ids it played, which carry the Title id.

So a Title-centred view is a join over data that is already kept, not a new store, for a first cut.

## Things to settle before planning (open questions)

1. **What is an "asset" here: only uploads, or any Title?** Sample titles packaged by the `package-title` workflow have no upload record, so their packaging is only a workflow run. Treating the Title as the unit (an upload or a workflow run is an event on it) covers both.
2. **What "deeply analyse the upload" means:** stage timings and where time went; the ladder chosen and why against the fixed table; bytes per rung and per second; validation warnings; compared with other uploads (trends need the per-stage timings in queryable columns, which `upload_stages` already has). Which of these first?
3. **What a bench report shows:** the report has per-round first-segment and TTFB series per target, percentiles, throughput, cache hit ratio and a cost projection by volume. A chart per metric, a comparison across runs of the same Title over time, or both?
4. **Where it sits on the page:** a Title page reached from the Analysis list (one Title, all of its events and runs), or sections by kind (uploads, benchmark runs, delivery benchmarks) with a Title filter.
5. **What happens to "Open in Player" and the `?bench=` path** from step 5: they are interim and would be removed when reports move to Analysis, with the Player's panel going back to its file picker.
6. **Access:** the run routes are admin only; the Analysis page is for any signed-in user. A Title's bench runs would be admin-only unless that changes.
7. **Order against step 6** (the stage hand-off cleanup): it changes how stages pass results to each other, which is the data an upload analysis reads, so doing it first may save reshaping the analysis.

## Where this goes

Plan it in its own step after step 6 or before it (question 7), with the same shape as the earlier steps: a plan in this directory, decisions recorded, built in small items with tests.
