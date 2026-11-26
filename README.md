# mediaCDN

PoC: a 4-quadrant video streamer on Google Cloud Media CDN. Each quadrant plays a user-selected VOD or live stream; only the focused quadrant has audio, and video ads can play in an unfocused quadrant.

See `docs/` for architecture and decisions.

## Layout
- `infra/` Terraform for Media CDN origins, routes, keyset, and Cloud Run; empty, not written yet
- `web/` React + Vite + TypeScript client (Shaka Player)
- `ad-service/` ad-decision API (Cloud Run); empty, planned in `docs/plans/ad-injection-plan.md`
- `catalog/` selectable stream list; empty, the catalog is built from `web/src/catalog.ts` and each delivery's `index.json`
- `shared/` TypeScript used by the web app, the pipeline and the tools, with no build step (Node runs it, Vite bundles it); the ABR ladder and the Title layout (file names, URLs, the title index), see `docs/plans/shared-ladder.md` and `docs/plans/title-layout.md`
- `pipeline/` UGC transcoding pipeline (ffmpeg + Shaka Packager) and its local upload server; see `docs/plans/transcoding-pipeline.md` and `docs/plans/upload-page.md`

## Local workflow
Everything at once: `bash scripts/dev.sh` starts the database, origin, upload/auth server and Vite, reuses anything already running, and stops what it started on Ctrl-C (`--stop-db` also stops Postgres, `--no-origin` skips the origin). `PIPELINE_PACKAGER=shaka bash scripts/dev.sh` packages uploads with Shaka Packager in the worker image (needs Docker; see `pipeline/README.md`). Most of what is below is done from the browser once that is running (sign in as `admin`):
- **Upload** (`/upload/`): choose a video and, before anything is sent, how to process it: the Packaging setting, ffmpeg with the fixed ladder, or Shaka Packager with content-aware encoding (each switched off with the reason when this machine cannot do it: no Docker, no worker image), and, for an admin, whether to upload the result to S3. With S3 on, the job packages and publishes locally, then stops at a review that lists what would be uploaded and waits for your Confirm (or Decline, which keeps the local Title); nothing is written to the bucket before that. The bucket is **Settings → Publishing → S3 bucket** (an admin sets it in the browser, no restart); without a value there it falls back to `S3_BUCKET`, which you can put in a `.env.local` file at the repository root (git ignores it; the pipeline server reads it at start, and a variable already set in your shell wins). `AWS_PROFILE`, `PIPELINE_PACKAGER`, `PIPELINE_IMAGE` and `DATABASE_URL` can go there too. It never holds a secret: the AWS credentials come from the host's profile.
- **Titles** (`/titles/`): every Title you may see (the samples, and the ones you uploaded; an admin sees all), with where it lives (the local origin; S3, as far as an upload to it recorded), its size and what is kept to package it again. A Title's page has three tabs. *Overview*: where it lives, a link to watch it in the Player, its events (uploads, workflow runs, browser benchmarks) newest first, and its actions: **Package again** from the file that was uploaded, with an upload's choices (packager, and S3 for an admin), which runs the pipeline again and replaces the Title; and, for an admin, **Publish to S3** (a dry run, then Confirm) and **Benchmark** across every Delivery that serves it (the Deliveries come from Settings, nothing is typed). *Upload analysis*: where each upload's time went, the ladder against the fixed table, validation warnings, and how it compares with the Title's other uploads. *Delivery analysis*: the benchmark runs of the Title (per-round first-segment and first-byte lines, the tables and the cost note, and the runs over time) and what the Player's quadrants measured. A card on the Overview shows what the Title keeps on disk and offers, after a confirm, to let go of the uploaded file and its intermediate (the Title keeps playing) or to remove the local Title (S3 is never touched). Nothing is removed by itself.
- **Settings** (`/settings/`): the delivery base URLs and on/off, the packager and its image, the S3 bucket uploads are published to, the player's ads and cap defaults, and the simulated live window. A value you set overrides the build or server default (the `VITE_*` and `PIPELINE_*` values below); Reset puts the default back. Only an admin can change them.
- **Workflows** (`/workflows/`): probe and fetch sources, package a title, make the ad clips, smoke-test the origin, run the delivery benchmark, and upload to S3 or rebuild its index (both always a dry run first, then Confirm). Each run shows its stage graph and live log and is kept in the history below the form. The transport-lab steps (`shape.sh`, certificates, Chrome) need root or a browser, so the page shows their commands to copy. A finished benchmark run links to its Title's page, where the report is drawn.

The same tasks by hand (each `scripts/` and `tools/` task is also a Workflow that an admin can start through `POST /api/pipeline/workflows/<id>/runs`; `S3_BUCKET=<bucket>` sets the default bucket of the S3 ones):
```
brew install ffmpeg                                  # once
node scripts/probe-sources.mjs                       # check the public sources
node scripts/fetch-sources.mjs [id ...]              # download titles into media/src/ (git-ignored)
node scripts/package-title.mjs <id> [--quick]        # ABR ladder -> origin/<id>/ (HLS + DASH, CMAF); the rungs come from shared/
node tools/serve-origin.mjs                          # origin on :8788 (CORS, ranges, /live/<id>/ simulated live)
node tools/smoke-origin.mjs <id>                     # smoke-test the origin
node --test shared/ scripts/ tools/                  # ladder, packaging entry and live-simulation tests
node pipeline/bin/ingest.mjs <file> [--id slug]      # validate + normalise an upload -> pipeline/work/<key>/
node --test pipeline/                                # pipeline unit + end-to-end tests (needs ffmpeg)
docker compose -f pipeline/compose.yaml up -d db     # Postgres for accounts and history (once per boot)
(cd pipeline && npm install)                         # once: the pg driver
node pipeline/bin/serve.mjs                          # upload + auth API on :8790; sign in as admin / admin (first start), then open /upload/
cd web && npm run dev                                # player; each quadrant picks its own delivery
```
- Each quadrant has its own Delivery picker, so one title can be compared across sources side by side (the "compare deliveries" preset loads Big Buck Bunny from the local origin, both S3 buckets and Media CDN). The telemetry table marks the best value per metric when the same stream plays in several quadrants.
- Deliveries and the `web/.env.local` variable each one reads. These are the **defaults**: an admin can override a delivery's base URL or switch it off in the settings (stored in Postgres, served by the pipeline API at `GET /api/pipeline/settings`), and an override wins over the variable. With the API down the player runs on the variables alone:

| Delivery | Meaning | Variable |
| --- | --- | --- |
| `direct` | public third-party URL | none |
| `local` | packaged origin on this machine | `VITE_LOCAL_BASE` (default `http://localhost:8788`) |
| `s3-near` | S3 bucket close to you, no CDN | `VITE_S3_NEAR_BASE` (falls back to the older `VITE_S3_BASE`) |
| `s3-far` | the same content in a distant bucket | `VITE_S3_FAR_BASE` |
| `cdn-public` | Media CDN in front of a public origin | `VITE_CDN_BASE` |
| `cdn-s3` | Media CDN in front of S3 | `VITE_CDN_BASE` |

- Delivery `local` offers `<id>-hls`, `<id>-dash` and `live-<id>` (looped HLS live) for each packaged title. The S3 deliveries and `cdn-s3` offer the HLS and DASH copies listed in their `index.json`. A quadrant whose source is not configured says which variable to set.
- Simulated live is HLS only: DASH would need a new Period per loop because the media timestamps restart.
- Content is CC BY; see `docs/sources.md` for attribution.
