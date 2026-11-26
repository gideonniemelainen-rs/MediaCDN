# Step 5: the Settings and Workflows pages

Status: planned 2026-11-25, decisions settled (listed at the end). Item 1 done 2026-11-25 (`web/src/forms/`: `fieldText.ts` turns typed text into the values the schemas check and back, blank meaning no value, with a test that every field type in `GROUPS` and `WORKFLOWS` has a control; `FieldControl.tsx` is one labelled input for every type with its help and inline error; `validateParamValue` was exported from `shared/src/workflows.ts` so a form can check one value as it is typed; 16 web tests including static-markup rendering, `tsc -b` clean, web 198 pass, shared 60 pass). The route ids and NavBar links were left out of this item and go in with the pages they point at (items 2 and 4), so no commit has a link to a page that is not there. Item 2 done 2026-11-25 (the Settings page at `/settings/`: `settings/api.ts` writes with `If-Match` and classifies conflict, invalid, forbidden, unauthorized and unreachable; `settings/form.ts` is the draft logic (dirty, canSave, reconcile when the server's copy moves, reset); the store gained `getOverrides`, `getRevisions` and `recordWrite`, and a read that began before a write of this tab is discarded; a card per group with Default/Overridden badges, Reset, Save and Discard, read-only for a non-admin; `useAuth` and `useSettings` got a server snapshot so components render under `react-dom/server`; 31 new tests, web 229 pass, `tsc -b`, `vite build` and `oxlint` on the new files clean). Not verified: typing, saving and resetting in a browser. Item 3 done 2026-11-26 (`Job` is generic over what it carries, with `RunMeta` for a run; `watchSnapshots` and `useSnapshot` follow any snapshot stream and the upload ones are thin over them; `StageDetails` takes an optional `result` panel, so a run passes its own instead of the upload one keyed by stage ids; `workflows/RunResult.tsx` shows a run's results by their shape: benchmark comparison, verify checks, package probe rungs, dry-run files, report file link; the report link is only ever a plain `name.json` of a valid run id; 11 new tests including that an upload's package panel is unchanged and a run's stage named `package` is not drawn as one, web 240 pass, `tsc -b` and `vite build` clean; the pre-existing `oxlint` warnings in `UploadPage` and `ResultPlayer` are untouched). Not verified: the Upload page in a browser after the hook change. Item 4 done 2026-11-26 (the Workflows page at `/workflows/`: `workflows/api.ts` (catalog, `startRun`, `watchRun`, errors classified), `form.ts` (prefilled defaults including the server's bucket, typed input, validation by the shared `validateParams`, errors only for fields with text), `useRun.ts`, `WorkflowsPage.tsx` with the list, a form drawn from each workflow's parameters, the live run view on the Upload page's graph and a `RunResult` panel, and guides shown as commands; each workflow remembers its last run; the logic of `RunResult` moved to `result-shape.ts` for the lint rule; 25 new tests, web 265 pass, `tsc -b`, `vite build` and `oxlint` on the new files clean). The Start button is labelled Dry run for the gated workflows but the confirm step, countdown and copy buttons are item 5. Not verified: starting a run from the page in a browser. Item 5 done 2026-11-26 (`workflows/confirm.ts`: `confirmState` is a pure function of the dry run's snapshot, the form's validated parameters, the clock and whether it was spent, giving running, failed, edited, expired, spent or ready with the time left, using the server's rules (same parameters, 15 minutes from when the dry run ended); the server stays the gate; `ConfirmPanel` shows what the dry run found, why the button is off or the countdown, and sends the dry run's id; editing any field turns it off; a 409 `already used` marks it spent; guides got Copy buttons that say when the browser refused; 18 new tests with fixed clocks, web 283 pass, `tsc -b`, `vite build` and `oxlint` clean). Not verified: a dry run and confirm against a real bucket from the page. Item 6 done 2026-11-26 (a Recent runs list under the Workflows page: `fetchRuns` pages by cursor with an optional workflow filter; `history.ts` is pure (labels, a parameters glance without confirm and cut to length, relative time with the clock passed in, `appendPage`, `refreshPage`, `applyNewest`); rows show what ran, with what, by whom, status, when and how long, with the failure code; opening a row shows that run through the same event stream (a finished run sends its snapshot and closes) and refills the form with the run's own values via `textFromParams`, so it can be looked at or run again; runs of a workflow no longer in the registry are listed but not openable; the list reloads when the filter changes and when the run on screen starts or finishes; Older runs loads the next page without repeating rows; 22 new tests, web 305 pass, `tsc -b`, `vite build` and `oxlint` clean). Not verified: the history against a real database in a browser. Item 7 done 2026-11-26 (a finished benchmark run shows Open in Player, which goes to `/?bench=<run id>` (`open-in-player.ts`, only for a finished benchmark with a server-made id); `readLaunch` reads `bench` and accepts only an 8-hex run id; the Player opens with the benchmark panel shown and `BenchPanel runId` loads that run's `report.json` through `loadRunReport` (in the new `benchReport.ts`, which also holds the report type and `isReport` moved out of the panel), saying in words when it needs an admin session, the run has no report, the server is unreachable or the body is not a report; the panel labels where the report came from and keeps its file picker; 12 new tests, web 317 pass, `tsc -b`, `vite build` and `oxlint` clean). Not verified: the whole path in a browser (run a benchmark, open it in the Player). Item 8 done 2026-11-26 (README: the Settings and Workflows pages first, the by-hand commands demoted below them; `docs/architecture.md` Pages; no new `CONTEXT.md` term was needed). **Step 5 complete**, with one decision reopened: the owner pointed out that "Open in Player" shows a report that has nothing to play, and that bench reports and upload analysis belong together on the Analysis page, tied to the Title. Item 7 stays as built, as an interim, and the larger change is proposed as its own step in `title-analysis.md` rather than reshaping this one. The manual check below is the only verification of the pages' interaction. Fifth of six steps toward a GUI-driven tool; steps 1-4 are `shared-ladder.md`, `title-layout.md`, `settings-and-deliveries.md` and `workflows.md` (all built). Terms are in `CONTEXT.md`. Step 6 is the stage hand-off cleanup.

## Why

The two APIs exist and are tested, but nothing uses them except tests and the browser console: settings are changed with a `fetch(...)` pasted into the console, and workflows with `curl`. This step is the part the whole refactor was for: the runbook becomes two pages.

## What exists to build on

- **Pages are pathnames, no router** (`web/src/routes.ts`, `main.tsx`): add two ids and two entries. Links are plain anchors.
- **Auth**: `RequireAuth` gates a page on a session; `useAuth()` gives `user.role`. Workflows are admin-only on the server (403 otherwise); `GET /settings` is public and writes are admin-only.
- **The schemas are already shared**: `GROUPS`, `validateField`, `validateGroup`, `resolve` (`shared/src/settings.ts`) and `WORKFLOWS`, `validateParams`, `stagesFor`, `isDryRun` (`shared/src/workflows.ts`), importable as `@shared/...`. The pages draw forms from them, so a form and the server can never disagree about what is valid.
- **The Upload page's parts are mostly reusable**: `WorkflowGraph` takes only `stages`; `StageDetails` is keyed to the *upload* stage ids (`probe`, `package`, `verify` mean something else in a workflow run), `watchJob`/`useJob` are tied to `/jobs`, and the `Job` type has upload `meta`. They need one small generalisation, not a copy.
- **The settings store** (`web/src/settings/store.ts`) already holds the effective overrides and the revision, and refetches on focus. Writing needs `PUT /settings/<group>` with `If-Match` and `DELETE /settings/<group>/<field>`.
- **Tests run in plain Node** (vitest, no DOM, no new dependencies). Logic goes in pure modules that are tested; components are checked with `react-dom/server` rendering (static markup, no DOM needed) and by hand in the browser.

## Decisions already made

- Settings are sparse overrides merged over each client's defaults; nothing here changes that (step 3).
- A run is a job (step 4), so the graph and live log are the Upload page's.
- A real S3 run needs a dry run's id; the page makes that the natural flow but the API is the gate (step 4).
- `shape.sh`, `lab-certs.sh` and `chrome-lab.sh` are guides: the page shows commands to paste and never runs them.
- Every page works the same under the plain-Node test setup; no new runtime dependencies.

## Target shape

```
web/src/forms/                     one control per field type, shared by both pages
  fieldText.ts                       pure: value <-> the text a person types, per FieldType / ParamType (lists are one per line)
  FieldControl.tsx                   toggle | text | url | number | select | list, with the inline error from validateField
web/src/settings/
  api.ts                             putGroup(group, values, ifRevision), resetField(group, field): errors keep the server's per-field messages
  form.ts                            pure: draft from overrides, dirty, toOverrides, validate (validateGroup), conflict handling
  SettingsPage.tsx                   a card per group; each field: control, help, "Default" or "Overridden", Reset
web/src/workflows/
  types.ts, api.ts                   catalog, start, runs list, a run snapshot, report.json
  form.ts                            pure: initial values (registry defaults + the server's bucket default), toParams, validateParams, "dry run still valid for these values?"
  useRun.ts                          follows a run over SSE (the generalised watch hook)
  WorkflowsPage.tsx                  list of workflows, the form, the run view, run history; the guides
  GuideCard.tsx                      the commands, each with a copy button
web/src/upload/                      WorkflowGraph unchanged; StageDetails and the watch hook take the job kind
web/src/routes.ts, NavBar, main.tsx  'settings' and 'workflows' pages
```

### Settings page

- A card per group, fields from `GROUPS`. Each field shows its control, its help text, and whether it is **Default** or **Overridden**; an overridden field has **Reset**, which deletes the override.
- Editing is a draft per group. **Save** sends the whole group (`PUT` replaces), with the `If-Match` revision this tab last saw. Invalid input is shown inline from `validateField` and blocks Save; the server's per-field errors are shown too.
- A 409 (someone else changed the group) says so and offers to reload that group, never silently overwriting.
- A signed-in non-admin sees the same page read-only, because the data is public. A signed-out visitor gets the login form (as the other pages do).
- What a field's default *is* is only known to the client that reads it (the web app knows its `VITE_*` values, the pipeline its env). The first cut shows "Default" without the value for packaging and origin, and the web's own default as a placeholder for deliveries and player. No new endpoint.

### Workflows page

- Left: the runnable workflows, then **Run yourself** with the three guides. Right: the form for the selected workflow, generated from its `params`, with `validateParams` errors inline and Start disabled until valid.
- A run's view is the Upload page's: the graph, the selected stage's summary and live log, and for a failed stage the failure code and message. Benchmark runs show the comparison table the run produced.
- **Gated workflows** (`upload-s3`, `rebuild-s3-index`) have one button, **Dry run**. When it succeeds, its output is shown with a **Confirm upload** button that sends `confirm: <dry run id>`. Editing any field afterwards disables Confirm and says the dry run no longer matches; the 15-minute window is shown as a countdown. A 409 from the server is shown verbatim, since it already says what is wrong.
- **History**: the last runs (workflow, who, status, duration), newest first, paged; selecting one opens its snapshot.
- Defaults: the S3 bucket defaults to the server's `S3_BUCKET` (in `GET /workflows`), so the field is prefilled and editable.

## Work, in order

1. **Routes and the shared form controls.** `routes.ts` ids and tests, NavBar links, `main.tsx`; `forms/fieldText.ts` and `FieldControl.tsx`. Gate: `tsc -b`, `vitest run` (the pure parts are tested, including lists, targets, hostile input); the controls render under `react-dom/server`.
2. **Settings page.** `settings/api.ts`, `form.ts` and `SettingsPage.tsx`; the page reuses the store so a saved change shows up in the Player after a refocus. Tests: the draft/dirty/toOverrides logic, the API client against a fetch stub (If-Match header, 409, 400 with field errors, 403), the page rendering for admin, user and unavailable.
3. **Generalise the run viewing parts.** `StageDetails` and the watch hook take the job kind; run-specific results (a benchmark's lines, verify checks, ladder rungs) get small renderers; upload behaviour is unchanged and its tests stay green.
4. **Workflows page, runs.** `workflows/` types, api, form, `useRun`, the page with the form, start and the live run view. Tests: `form.ts` (defaults, the bucket default, list parsing, "dry run still valid"), the API client, rendering.
5. **Gated flow and guides.** Dry run, confirm, the countdown, copy buttons. Tests for the pure confirm-state logic (valid, edited, expired, spent) with fixed clocks.
6. **History.** The paged list and opening an old run.
7. **Open in Player. Superseded 2026-11-26:** removed in step 7 (`titles-phase-b.md`); a finished benchmark run now links to its Title's page. As built: The run page's action on a finished benchmark run navigates to `/?bench=<run id>`; the Player reads the query, and for an admin session fetches the run's `report.json`, validates it with the panel's `isReport` and shows it in the panel (an error in the panel's own error slot if it cannot). Tests: the query parsing and the loader against a fetch stub; the panel's existing file picker is unchanged.
8. **Docs and the manual check.** README (the runbook shrinks to `dev.sh` plus the two pages, as step 4 left it), `docs/architecture.md`, `CONTEXT.md` if a term appears. Gate for the whole step: `tsc -b`, `vitest run`, `vite build`, `oxlint` on touched files, and the manual pass below.

## Verification

- `cd web && npx tsc -b && npx vitest run && npm run build && npx oxlint`, and `node --test shared/ scripts/ pipeline/ tools/` (nothing on the server side should change in this step).
- Manual, signed in as admin, after restarting the dev server: change a delivery base on the Settings page and see the Player react after refocus; reset it; run "Probe sources" and "Package a title" and watch the graph; do an S3 dry run (the real confirm only with a bucket you mean to write to); open a guide and copy its command; sign in as a non-admin and see the Settings page read-only and the Workflows page refuse.

## Manual check (the only test of typing and clicking)

After restarting `scripts/dev.sh`, signed in as `admin`:
1. `/settings/`: set Origin → Live window to 8 and Save; the badge says Overridden; reload the page and it is still 8. Reset it; the badge says Default.
2. Set Deliveries → S3 near enabled to Off, Save, refocus the Player tab: S3 near is gone from the pickers. Set it back.
3. Open `/settings/` in two tabs, change the same group in both, Save in the second: it must show the reload banner, not overwrite.
4. `/workflows/`: run "Smoke-test the origin" with the slug empty: the graph goes queued, running, succeeded and the log shows the checks.
5. Run "Package a title" for a title in `media/src/` with Quick on: three stages succeed and the title still plays in the Player afterwards. Try it with an id that has no source: the first stage fails with "run Fetch sources first".
6. "Run the delivery benchmark" with `local=http://localhost:8788`: it succeeds, the log shows the comparison, the report file link downloads JSON, and "See it on the Title page" opens the Title with the report drawn in its Delivery analysis.
7. "Upload a title to S3" with a real packaged slug and your bucket: the dry run lists files and writes nothing; edit the slug and Confirm turns off; run the dry run again and only Confirm if you mean to upload.
8. Open a past run from Recent runs: the graph and form show its values. Sign in as a non-admin: Settings is read-only and Workflows refuses.

## Risks and open questions

- **No DOM tests.** Components are only checked by static rendering and by hand. The pure modules carry the logic so the part that can go wrong in a way a test would catch is tested; interaction (typing, clicking) is verified in the browser, and I will say so rather than claim more.
- **A stale `If-Match`.** The store refetches on focus every 5 s at most, so a tab can hold an old revision; that is what the 409 is for, and the page must handle it as a normal case, not an error.
- **The Upload page's `StageDetails` switch is keyed by stage id.** Reusing it for runs without a kind would show an upload's renderer for a workflow stage of the same name (`probe`, `package`, `verify`). Work item 3 exists to prevent that.
- **Long output.** Stage logs keep their last 60 lines (the runner's limit); a benchmark's full output is the report file, linked from the run.

## Decisions (2026-11-25)

1. **Boot-time values card: later.** It needs its own admin-only `GET /environment` with an allow-list; not in this step. Step 3's "shown read-only" stays a follow-up.
2. **Benchmark reports into the Player's panel: in this step.** A finished benchmark run gets **Open in Player**; the Player loads `/runs/<id>/files/report.json` into the panel for an admin session (see work item 7). The panel keeps its file picker, and the run page also links the report for download.
3. **Settings page defaults and non-admins** (my recommendation, taken as the plan unless you object): no new endpoint, "Default" shown without a value for packaging and origin; a signed-in non-admin sees the Settings page read-only.
