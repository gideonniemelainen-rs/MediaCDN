# Step 6: stages hand results to each other through a declared interface

Status: planned 2026-11-26, decisions settled (listed at the end). Item 1 done 2026-11-26 (`pipeline/src/handoff.mjs`: `createHandoff({ stages, outputs, reads })` checks the tables against the graph when made and gives `inputsFor` (a read-only `ctx.in` that throws `E_HANDOFF` naming reader and key for an undeclared read, a stage that produced nothing, or any write) and `checkOutput` (exactly the declared keys, each with a value); the mechanism is generic and each graph's tables live next to its steps, not in `handoff.mjs`; 11 tests; reads are all required, since decision 3 left no optional read). Item 2 done 2026-11-26 (`runJob` takes a `handoff`: each step gets its own `ctx.in`, its `out` is held to what it declared and kept by stage id, and the `out` is not part of what is shown or stored; the upload job manager and a workflow's optional `handoff` tables pass it through; without one nothing changes, so the steps move one at a time; 9 new runner and run-manager tests including parallel stages and a cache hit; a workflow whose `steps()` throws now fails its run instead of leaving it queued for ever, which this work turned up; `ctx.shared` still exists until the steps are moved). Item 3 done 2026-11-26 (`results.golden.test.mjs` runs real uploads through the real server, a clean clip, a silent screen recording, the same clip again for the cached normalise, an audio-only file refused at validate and a truncated file refused at probe, and compares every stage's status and the keys and types of its `result` with `golden/result-shapes.json`; regenerate on purpose with `UPDATE_GOLDEN=1`; stable over three runs, and renaming a result key makes it fail; recorded against the code before any step was moved). Item 4 done 2026-11-26 (the upload steps hand on through `UPLOAD_HANDOFF`, the tables in `steps.mjs`: probe hands `info`, validate `verdict`, normalise `mezzanine` and `fps` from one place for the cached and the fresh path, ladder `ladder`; validate, normalise, ladder and package read them from `ctx.in`; `ctx.shared` is gone from the upload path; the packaging settings are resolved when a job starts, by `createUploadPipeline`'s `context`, and read as `ctx.packaging`, so the memo is gone; `createUploadPipeline` returns `{ steps, handoff, context }` and `bin/serve.mjs`, the e2e tests and the golden test use it; the even source height is computed once; the dead `?? selectRungs` fallback in package and the silent "frame rate unknown" fallback in ladder are removed (decision 3); `steps.ladder.test.mjs` gives each stage exactly the outputs `UPLOAD_HANDOFF` says it reads; the golden result test and the real-ffmpeg e2e pass unchanged with the hand-off checks on, which is what proves the tables match the steps; node suites 373 pass, 1 skipped). Not verified: `bin/serve.mjs` starting (a smoke start was declined, so a restart of the dev server is the check) and the Shaka path (Docker). Item 5 done 2026-11-26 (every runnable workflow declares `handoff` tables next to its steps: package-a-title hands the rungs from probe to package and the staging directory from package to verify, the benchmark hands its report from run to report, and the rest declare that they hand nothing on, so an unexpected `out` is refused; `ctx.shared` is gone from the run manager; a test checks every workflow's tables against its stage list, the dry-run list of a gated one included; the real-ffmpeg package-a-title run passes with the checks on; node suites 374 pass, 1 skipped). Items 6-7 not started. Sixth and last of the original six steps (1-5 are `shared-ladder.md`, `title-layout.md`, `settings-and-deliveries.md`, `workflows.md`, `gui-pages.md`, all built). A seventh, per-Title analysis, is proposed in `title-analysis.md` and is meant to come after this one. Terms are in `CONTEXT.md`.

## Why

The upload pipeline's stages (`probe, validate, normalise, ladder, package, verify, publish`, in `pipeline/src/steps.mjs`) pass what they learn to each other through `ctx.shared`, one mutable object per job that any stage can read or write under any name. The workflow runs (`pipeline/src/workflows/index.mjs`) copied the pattern. What that costs, from reading the code:

| Hazard | Where |
| --- | --- |
| **The interface between stages is not written down anywhere.** `probe` sets `info`, `validate` sets `verdict`, `normalise` sets `mezzanine` and `fps`, `ladder` sets `ladder`, `package` reads `info`, `mezzanine` and `ladder`. Nothing says so but the code. | `steps.mjs:75,85,100,104,124,138,163,182` |
| **Every fact is kept twice, in two shapes.** A stage returns a `result` for the UI and the history, and also writes the same data into `shared` for the next stage: `result.info` and `shared.info`; `result.decisions.fps`, `shared.fps` and `prior.normalise.fps` (on a cache hit); `result.rungs` and `shared.ladder.rungs`. | `normalise` (cached and fresh paths), `ladder` |
| **A read of something nobody wrote is just `undefined`.** A typo, or a stage reordered in the graph, gives no error at the read. | every `ctx.shared.x` |
| **Failures turn into silent fallbacks.** If `fps` is missing the ladder quietly uses the fixed table ("frame rate unknown"); `package` falls back to `selectRungs(...)` if no ladder was set, which can only hide an ordering mistake because `ladder` always sets one. | `ladder`, `package` |
| **The same value is derived twice.** The even source height (`Math.floor(displayHeight / 2) * 2`) is computed in both `ladder` and `package`. | `steps.mjs:135,181` |
| **Parallel-unsafe.** The runner runs stages that become ready together in parallel (`runner.test.mjs` tests a diamond), and they would share one bag. The current graph is linear, so it has not bitten. | `run.mjs` |
| **Tests assemble the bag by hand.** `steps.ladder.test.mjs` builds `shared` with `info`, `fps` and `mezzanine` to call one stage, so a stage's real inputs are whatever the test remembered to set. | `steps.ladder.test.mjs:8` |
| **A cross-cutting fact is stored in the same bag.** The packaging settings are resolved on first use by whichever stage asks (`packagingFor`) and memoised in `shared.packaging`, so "read once per job" is true only because of that memo. | `steps.mjs:58-68` |
| **The flow exists twice.** `pipeline/bin/ingest.mjs` repeats probe, validate and normalise outside the stage graph, with its own hand-off in local variables. | `bin/ingest.mjs` |

None of this is broken today; the e2e tests pass. The reason to do it now is that the next features read this data (step 7's per-upload analysis reads each stage's `result`) and add stages (a content-aware ladder per packager, more workflows), and each of those leans on an interface that is currently a convention.

## Constraints

- **Stage `result` payloads do not change.** The Upload page, the history database (`uploads`, `upload_stages`, the job snapshots) and step 7 read them. A golden test pins the shape of every stage's `result` (see work item 3).
- **No behaviour change.** The same stages produce the same files and the same results; the cached-normalise path still reports `cached`.
- **The pipeline stays plain `.mjs`** (no TypeScript build for it). The contract is runtime-checked plus JSDoc, not a type system.
- Job files on disk hold snapshots only, not `ctx`; a restart already marks half-done jobs failed rather than resuming, so there is no stored hand-off state to migrate.
- Same working rules as before: small items, tests green at each, commits to `main`.

## Target shape

A stage returns its **output** next to its `result`, and reads the outputs of the stages it depends on; nothing is shared by name.

```
pipeline/src/handoff.mjs          the interface, one module
  OUTPUTS   probe: [info]  validate: [verdict]  normalise: [mezzanine, fps]  ladder: [ladder]  package: [stage]  ...
  READS     validate: probe.info   normalise: probe.info, validate.verdict   ladder: probe.info, normalise.{fps,mezzanine}  package: ...
  buildContext(stageDefs, outputsSoFar, stageId)   -> ctx.in: a read-only view of the outputs of the stages that stage depends on
runJob      keeps each stage's `out` by stage id; hands the next stages `ctx.in`; checks `out` keys against OUTPUTS
steps       return { summary, result, out }; read `ctx.in.normalise.mezzanine`; no `ctx.shared`
```

- **Reads are limited to the stage's own ancestry.** `ctx.in` exposes only the outputs of stages in the transitive closure of its `needs`. Reading another stage's output, or one that has not finished, throws a coded error (`E_HANDOFF`) that names the reader, the key and why, at the read, instead of `undefined` later.
- **Writes are the stage's own.** Outputs are stored under the stage id, so two stages that run in parallel cannot overwrite each other's.
- **The interface is a table you can read.** `OUTPUTS` and `READS` are the documented contract; the runner enforces them in production (cheap checks), and a test that runs the whole pipeline proves the tables match the code.
- **The cross-cutting fact leaves the bag.** The packaging settings are resolved once when the job starts (in the manager, before the first stage) and given to the steps as `ctx.packaging`, so "once per job" no longer depends on a memo.
- **Derived values are derived once.** The even source height becomes a helper next to `probeFile`'s result (or an output of `probe`), used by `ladder` and `package`.
- **Workflow runs use the same mechanism**: `package-title`'s `probe` outputs the rungs and `package` the staging directory; `bench`'s `run` outputs the report.

## Work, in order

1. **`handoff.mjs` and its tests.** `OUTPUTS`, `READS`, the ancestry rule (from the stage definitions' `needs`), `buildContext`, and the error for each way a read can be wrong (not upstream, not finished, not declared, undeclared output key). Pure. Tests: the closure over a linear graph and the diamond, the parallel stages' outputs staying apart, every error with its message.
2. **Runner integration.** `runJob` stores `out` per stage and builds `ctx.in`; `jobs.mjs` and `runs.mjs` stop creating `shared`; the packaging settings are resolved before the first stage. Update the existing runner tests (the one that shares state through `ctx`). Steps that return no `out` keep working until they are moved (items 4 and 5), so each can land separately.
3. **Pin the results first, then prove the contract end to end.** Before any step is moved (item 4), add a golden test that runs the real pipeline on the fixture clip (as `server.e2e.test.mjs` does) and records each stage's `result` keys and types; it must stay green through items 4 to 6. The same run, with the runner's checks on, proves `OUTPUTS` and `READS` match what the steps do.
4. **Move the upload steps.** One stage at a time: `probe`, `validate`, `normalise` (both the cached and the fresh path, from one place), `ladder`, `package`; remove the dead `?? selectRungs` fallback in `package` and the duplicated height; `ladder` stops falling back silently when `fps` is missing (it fails with the hand-off error, or reads the frame rate from the mezzanine; see **Decide** 3). `steps.ladder.test.mjs` is rewritten to hand each stage the outputs it declares, so a stage's inputs are exactly its `READS`.
5. **Move the workflow steps** (`package-title`, `bench`) the same way; their tests keep passing and gain one for a wrong read.
6. **Move `bin/ingest.mjs` onto the stage steps.** The CLI hashes the file, builds the job's `meta` (name, sha256, `outputId` from `--id` or the slug, the source path) and runs `runJob` over the graph up to `normalise` with the real `createSteps` (the stage definitions with `upload` and everything after `normalise` removed, and `needs` filtered to match; a small helper in `stages.mjs`). Its result is read back from the final snapshot: a failed `probe` or `validate` is exit 2 with the same `rejected: CODE message (detail)` lines and the `rejected` record in `job.json`; a failed `normalise` is exit 3 with `failed: E_DECODE_FAILED detail`; a `cached` normalise prints `already normalised, nothing to do` and exits 0; success prints the same `<key>: normalised <id> (<warning codes>) -> <mezzanine>` line. `--work`, `--profile` and `--id` keep working. One difference to accept and document: a re-ingest now probes and validates the file again before reaching the cache hit (it used to return before probing). Tests: `ingest.integration.test.mjs` is the gate and must pass unchanged; add unit tests for the exit-code and message mapping with stub steps.
7. **Docs.** `docs/architecture.md` and `pipeline/README.md` (the stage interface is now a table), `CONTEXT.md` (**Stage output**: what a stage hands on, as distinct from its `result`, which is what is shown and stored), and a comment in `steps.mjs` pointing at `handoff.mjs`.

## Verification

- `node --test shared/ scripts/ pipeline/ tools/` (the e2e needs ffmpeg; the Shaka e2e needs Docker and is skipped without it, which means the Shaka path through `package` is the one part this step cannot prove by itself; read it carefully and run that e2e once if Docker is available).
- The golden `result` test (item 3) unchanged from before item 4 to after.
- Manual: upload a clip through the Upload page before and after and compare each stage's panel: same values, same ladder, same files.

## Risks and open questions

- **The Shaka path is not exercised by the default test run.** `ladder` and `package` behave differently there (measured ladder, container). The golden and the hand-off checks cover the ffmpeg path; the Shaka one needs a Docker run.
- **A stage that legitimately reads something optional.** Today `ladder` copes with `fps` being absent. The interface should say which reads are required and which optional rather than make everything required; the cached-normalise path is the case to get right.
- **`bin/ingest.mjs`** repeats probe, validate and normalise and is a standalone CLI with exit codes 0/2/3 that people and `ingest.integration.test.mjs` (real ffmpeg, fixtures) use. Moving it onto the stage steps is in scope (decision 2), so its observable behaviour is the thing to keep: exit codes, the stderr lines, the stdout line, and the `job.json` records (including `rejected`, which the server path never writes). See work item 6.
- **Overlap with step 7.** If step 7 adds stages (an analysis or measurement stage), they declare their reads and outputs in the same table, so doing this first keeps that addition small.
- **Size.** Seven stages and two workflows, moved one at a time behind the golden test; the risk is not the amount of code but a silent change of behaviour, which is what the golden test and the item order are for.

## Decisions (2026-11-26)

1. **Mechanism: outputs by stage id, read through `ctx.in`**, limited to the stage's ancestry, with declared `OUTPUTS` and `READS` (as in Target shape). The alternatives (a shared bag with declared keys; fixing only the concrete hazards) were declined.
2. **`bin/ingest.mjs` moves onto the real stage steps** (work item 6), keeping its exit codes, messages and `job.json` records, and accepting that a re-ingest re-probes before it hits the cache.
3. **A missing frame rate in `ladder` fails with the hand-off error** instead of silently using the fixed table. The cached-normalise path must record `fps` for this to hold, so work item 3 makes both normalise paths produce the same output from one place.
