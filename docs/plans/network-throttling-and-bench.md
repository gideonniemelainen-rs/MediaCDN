# Network throttling, formats and benchmark modes

Status: planned 2026-11-26, updated the same day after the GUI refactor and Titles steps (see **Update 2026-11-26** below); not started. This is step 8 and replaces `protocols.md`: protocol comparison on large blobs becomes a case type of the series runner, with the network conditions applied and recorded by the helper instead of declared by hand.

## Context

The transport comparison only means something under realistic RTT, loss and bandwidth, and today shaping is a manual `sudo bash tools/shape.sh on 80 1`. Last session showed the cost: a failed `off` left loopback shaped, runs were one per condition, four quadrants played at once (so they competed for CPU and the link), and the conditions were not recorded with the results. The goals:

1. **Throttling as part of the tool suite**, changeable **while a run is going**, recorded with every run, impossible to leave on.
2. **Three delivery formats side by side**: HLS, DASH and progressive MP4 (faststart, with a moov-at-end control), each over h1, h2 or h3.
3. **Connection speed and connection reliability as first-class metrics.**
4. **Two benchmark modes that answer different questions**:
   - **Series mode**: headless, one case at a time, cache-cleared, so system busyness cannot skew the numbers. This is where the figures come from.
   - **Showcase mode**: several players on screen at once with a throttle schedule changing mid-run, to *show* how each behaves. This is the demonstration, and it is not a source of clean numbers because the players share a machine and a link.

## Why not just browser throttling

- **CDP `Network.emulateNetworkConditions` / DevTools** delays and caps requests above the transport. Handshakes and loss are not modelled, so h3's one-round-trip connect and loss behaviour would not show. Wrong for transport comparison, fine for "how does ABR react on 3G" against any origin (S3, CDN).
- **Network Link Conditioner** is whole-machine and not scriptable. Skip.
- **Packet-level shaping (dummynet + pf)**, which `shape.sh` does, is the accurate one. It shapes the lab ports on loopback only; real S3 and CDN already have real RTT. `dnctl pipe config` also updates a live pipe in place, which is what makes mid-run changes possible.

So two layers, one profile model: a packet layer (accurate, needs root, lab only) and an optional browser layer (approximate, no root, any origin).

## Design

### Profiles and schedules
`tools/net-profiles.json`: `{ id, label, rttMs, lossPct, downKbps?, upKbps?, mtu? }`. Starting set: `none`, `broadband` (20 ms), `4g` (60 ms, 0.5 %, 20 Mbps), `lossy-wifi` (30 ms, 2 %), `3g` (150 ms, 1 %, 1.6 Mbps), `custom`. Packet-layer profiles default `mtu: 1500` (the loopback packet-size artifact).

A **schedule** is a list of steps, `{ atSec, profile | {downKbps…}, rampSec? }`: for example 0 s broadband, 20 s drop to 1.5 Mbps, 40 s back up, optionally with a linear ramp. One pure module, `tools/net-profiles.mjs`, validates profiles and schedules and builds the commands, so the UI, helper, runner and tests agree.

### Milestone 1: a root helper the tool suite can drive
`tools/shaperd.mjs`, started once with `sudo node tools/shaperd.mjs` (no sudoers edits):
- Binds `127.0.0.1` only; a random token in a user-readable file; every call needs the token and rejects browser origins (a web page cannot talk to it).
- Accepts only numbers from a validated profile and runs the dnctl/pfctl/ifconfig steps with fixed ports via `execFile` (no shell strings, nothing caller-named is ever run).
- Adds `bw` (bandwidth) to the pipe, which `shape.sh` lacks, and **reconfigures the live pipe** for each change.
- Runs a schedule itself, with server-side timers, so step timing does not depend on the page. Each applied change is acknowledged with its time.
- **Fail-safe**: a dead-man timer (default 15 min, renewed by each call) runs `off`; `off` also runs on SIGINT, SIGTERM and exit; startup cleans leftovers from a crash. `GET /status` reads back what is actually applied (pipes, anchor rules, `lo0` MTU) instead of trusting memory.
- `shape.sh` stays as the manual fallback and shares the step logic.

**Built 2026-11-26** (milestone 1, in three parts): `shared/src/net-profiles.ts` (profiles, conditions, schedules, their checks and `expandSchedule`; the profiles are code, not JSON, so one copy), `tools/shape-steps.mjs` (the dnctl/pfctl/ifconfig steps as data, two pipes so upload and download can differ), `tools/shaper.mjs` (apply, live change, schedule, dead-man timer, fail-safe turn-on, read-back; the runner and clock are injected) and `tools/shaperd.mjs` (the HTTP wrapper: loopback bind, Host check, Origin and Sec-Fetch-Site refused, bearer token compared in constant time, the token in `~/.mediacdn-shaperd.json` mode 0600 owned by the invoking user; `GET /status`, `PUT /conditions`, `DELETE /conditions`, `POST /schedule`, `DELETE /schedule`). 54 tests, none needing root. Deviations: `tools/shape.sh` is left exactly as it was (it is the proven manual fallback and I cannot run the real commands to check a rewrite), so it does not share code with the helper; it uses one pipe for both directions where the helper uses two. **Not yet run for real:** every real `dnctl`, `pfctl` and `ifconfig` call. Things most likely to need a fix on first run: that `pfctl -f -` accepts the ruleset on stdin as built, that the second rule (traffic *from* the lab ports, pipe 2) matches on loopback as the first does, and the read-back's pipe count, which assumes `dnctl list` lines start with a five-digit pipe number. The manual checks are under Verification (item 2 and 3) and below.

**Built 2026-11-27** (milestone 2, first part; on the owner's wish to drive it from the app, not curl): `pipeline/src/network.mjs` (reads the helper's file, forwards, `available:false` with the start command when it is down), admin-only `/network`, `/network/conditions`, `/network/schedule` in the server, and a **Network panel in the Player** (the "network" checkbox, admins only): profile buttons, sliders for round trip, loss, download and upload (stepped bandwidth scale), shown state read back from the helper every 3 s, a safety-timer note, and the command to start the helper when it is not running. `scripts/dev.sh` prints whether the helper is running. The panel polls while the tab is visible, which also renews the helper's dead-man timer, so shaping outlives the page by at most the timer. **Limit:** conditions apply to all three lab ports at once. Quadrants on the same HTTP version share a port, so a slider per quadrant is not possible with the two shared pipes; a slider per listener (h1, h2, h3) needs pipes per port, which is a change to `shape-steps` and the helper, not yet made. **Still to do in milestone 2:** the `network` telemetry event saved with runs and benchmark `env`, and the Settings group.

**Revised 2026-12-01 for a live demo** (plan approved in `~/.claude/plans/kind-cuddling-crown.md`): the audience is mildly technical and new to streaming, and the owner chose **no separate demo page**: the Player page gets a **Mode** dropdown (Playback | Benchmark) and, in Benchmark, a **Compare** dropdown (Transports, Deliveries, Network conditions for admins; Formats when MP4 lands) that sets the quadrants up and shows only the panels it needs. Stories: adaptive streaming steps down instead of freezing; the protocol under loss; single-file MP4 against adaptive (last, after milestone 3).

**Built 2026-12-01** (on main, in this order): `net-change` telemetry event (`network/record.ts`, saved with a run together with the conditions in force and in `env.network`); a **link per lab port** (`shape-steps` `pipeLayout`, `shaper` link mode, `resolveConditions` accepts `link`, panel toggle "One shared link / A link per port"; changing the mode is a fresh turn-on); the **Mode and Compare toolbar** (`player/mode.ts` pure, `PlayerToolbar.tsx`, `player/layouts.ts`, view kept in `?mode=&compare=`), which replaced the checkboxes and preset buttons; **pin quality** per quadrant (`pin.ts`, `state.pinned`, Benchmark only) and a format choice in layouts; **reaction metrics** (`history/reaction.ts`); the **plain overlay** (`player/PlainStats.tsx`, `plain.ts`, `glossary.ts`, "Stats: Plain | Technical | Off"); **scenarios** (`player/scenarios.ts`: a healthy connection; your network gets worse, two adaptive against two pinned on one shared link; packet loss over h1/h2/h3 plus the plain origin, each on its own link) and their **runner** (`ScenarioRunner.tsx`, captions in time, a scorecard from the reaction metrics, the helper keeping the schedule's time). Deviations: scenarios live in `web/src/player/` not `shared/` (only the web uses their layouts; their schedules are validated against `shared/net-profiles`); no Settings group `network` (the helper's address is in its file and its timer is an environment variable on the helper, so a setting would add nothing); the default Stats view is still Technical. Constraint kept by a test: a scenario's schedule never contains an unshaped step, since the helper turns shaping off for one and that forgets the link mode. **Built later the same day:** the **live strip** (`player/timeline.ts` pure, `ThrottleTimeline.tsx`: connection speed as a step line above each player's picture quality, frozen spans shaded, the last 90 s), the **Present** toggle (a display setting in the view, `?present=1`: the controls collapse to "Exit presenting (Esc)", type grows, only the players, the scenario with its captions and the strip stay; `player/present.css`), and the **Ready? card** (`pipeline/src/preflight.mjs` behind admin-only `GET /network/preflight`: helper, shaping off, Caddy on 8441-8443, local origin, each failure with its fix command; the page adds the titles check in `player/readiness.ts`; rechecks every 5 s until ready; says that the browser's HTTP/3 flags cannot be checked). Motivated by a real failure: with Caddy down the three lab players failed with Shaka error 1002 and nothing said why. **Not yet built:** saving and replaying a scenario on Analysis (the run detail's throttle timeline and reaction table); the data is already saved, only the view is missing. **Not verified by me:** every screen in a browser, per-port isolation with the real `dnctl`, and what the scenarios actually do on this machine: the 2 Mbps dip for four players in "gets worse" is a starting point, and the packet-loss captions deliberately claim no outcome until a rehearsal shows one.

**Manual check of the helper (yours, needs sudo):**
1. `sudo node tools/shaperd.mjs` prints that it is listening and cleaned up; `cat ~/.mediacdn-shaperd.json` shows the port and token (readable by you, mode 600).
2. With the token from that file: `curl -s -H "Authorization: Bearer $T" http://127.0.0.1:8791/status` shows `active: false` and a read-back with 0 pipes and 0 rules. The same without the header is 401; with `-H "Origin: http://localhost:5173"` it is 403.
3. `curl -s -X PUT -H "Authorization: Bearer $T" -d '{"profile":"3g"}' http://127.0.0.1:8791/conditions`, then `sudo bash tools/shape.sh status` shows two pipes and the anchor's two rules, and a request to `https://localhost:8442/index.json` shows about 150 ms (while `:8788` stays about 1 ms).
4. A second PUT with a different `downKbps` takes effect at once (watch a download slow down) without the pipes being recreated.
5. `{"profile":"none"}` or `DELETE /conditions` leaves `shape.sh status` empty and `lo0` back at MTU 16384.
6. Fail-safe: shape, then `kill -9` the helper, start it again (it cleans up); start it with `sudo SHAPERD_DEADMAN_MS=20000 node tools/shaperd.mjs`, shape, and 20 seconds after the last call `shape.sh status` is empty again; Ctrl-C while shaped turns shaping off.

### Milestone 2: wire it into the app and the records
- **Pipeline API** (`pipeline/src/server.mjs`): `GET/PUT/DELETE /network`, `POST /network/schedule`, session-authenticated; proxies to the helper so the browser never holds the token. `available: false` when the helper is not running, with the start command in the UI.
- **UI** (`NetworkPicker`): a profile select, **live controls to change throughput during a run** (a slider and quick buttons for "drop to 1 Mbps" and "restore"), a schedule picker, and a badge while shaping is active.
- **A `network` telemetry event**, recorded when a change is acknowledged, carrying the new conditions. This is what lets later tables and charts line a rebuffer or a rendition switch up with the throttle step that caused it. It is saved with the run and in the benchmark `env` (`pipeline/src/benchmarks.mjs` already stores `env`).
- `scripts/dev.sh` prints whether the helper is up (it cannot start it; sudo).

### Milestone 3: progressive MP4 as a third format
**Spike first (about an hour).** Two things are not known and decide the design:
1. How `QuadrantPlayer` plays the existing `progressive` protocol today (through Shaka's `src=` mode or a plain video element), and whether **Resource Timing sees the media element's range requests**. If it does not, the progressive player gets its metrics from media element events instead (`loadedmetadata`, `waiting`, `stalled`, `progress`, buffered ranges, `currentTime`), with the server's own request log as a cross-check.
2. Whether a progressive MP4 can be **remuxed from the packaged rung without re-encoding**: `ffmpeg -i <video playlist> -i <audio playlist> -c copy -movflags +faststart out.mp4`.

**Spike answered 2026-12-02.**
1. *Remux without re-encoding works*: `ffmpeg -allowed_extensions ALL -i media_1.m3u8 -i media_2.m3u8 -map 0:v -map 1:a -c copy [-movflags +faststart] out.mp4` from a packaged title's 720p rung and its audio (bbb: 217 MB for 596 s, about 2.9 Mbps). Without the flag the `moov` box is last, with it first (checked with `ffprobe -v trace`). The origin already serves `.mp4` with byte ranges.
2. *Resource Timing is not a reliable source for a media element*: in Chrome a `<video src>` showed no entry for one file after 6 s (its range request had not finished) and two small ones for the other. So the progressive player's metrics come from media element events (`waiting`, `loadedmetadata`, `playing`, `stalled`, `progress`, buffered ranges, `currentTime`), not from the networking engine, which Shaka's `src=` mode does not use.
3. *Unthrottled, moov-last and faststart both start in about 20-30 ms on loopback*: the difference only shows under latency or a bandwidth limit, so the MP4 scenario has to run with shaping on.

**Build, once the spike answers:**
- Two files per title, from the same rung, so the only difference is the box order: `progressive-faststart.mp4` (moov first, `+faststart`) and `progressive-moovlast.mp4` (the control, moov at the end). The control is what shows *why* faststart matters: playback cannot start until the player has fetched the moov at the end, via a second range request or by downloading most of the file.
- Add the names and the `progressive` entry to `shared/src/title-layout.ts` (`isTitleFile`, `TEMPLATES`) and a small packaging step after publish. `verifyPackage` checks the moov position of each file (a `moov` box before `mdat` for the faststart one). The origin already serves byte ranges and the Caddy lab passes them through.
- Catalog: the title gets `-mp4` and `-mp4-moovlast` streams beside `-hls` and `-dash`, so the existing per-quadrant picker, transport picker and presets work unchanged. The compare presets gain "formats" (HLS vs DASH vs MP4 faststart vs MP4 moov-last).
- MP4 cannot adapt: it plays one bitrate. Compared at the **same rung** as the HLS/DASH fixed-rung mode, under throttling it will stall where HLS and DASH step down. That difference is the point of the exercise, and the tables must say "fixed rendition" for MP4.

### Milestone 4: showcase mode (several players, live throttling)
- A layout of up to four players (the existing quadrants): one format on h1, h2 and h3 (with the plain origin for reference), or HLS against DASH, whichever the user picks. Once milestone 3 exists the formats layout gains MP4 faststart and MP4 moov-last. Built on the Player page and its presets, not a new page.
- The throttle schedule or the live slider (milestone 2) drives them all together. They share one pipe: one household link that the players compete for. This is the honest picture of "same link, different players" and is stated on screen.
- The existing `StatsOverlay` shows per player. A **throttle timeline strip** along the bottom marks each `network` event, and the player events (rendition switch, stall, startup) are plotted against it so a viewer sees the reaction as it happens.
- Per-step **reaction metrics**, computed from the events and shown in a small table: time from a drop to the first down-switch, rebuffer count and seconds during the step, time to recover the pre-drop rendition after the restore, and for MP4 the stall time.
- Independent per-player links (one pipe per lab port) can come later; they only separate players that sit on different ports, so they are not part of this plan.

### Milestone 5: series mode (headless, one case at a time)
**Why a browser, not the Node bench.** `tools/bench-run.mjs` fetches in Node, which cannot speak h3 and has no player, ABR or rebuffering. The new runner drives Chrome. The Node bench stays for its cost and cache-status job.

**Runner** `tools/bench-browser.mjs` (no new dependency: raw CDP over WebSocket, which Node 24 has built in):
- A spec of cases: `format × transport × profile-or-schedule × title × mode`, plus `repeats` (default 5). Case order is shuffled per repeat so drift hits every case equally.
- **One case at a time, one player.** Nothing else plays and no overlay renders.
- **A fresh Chrome per case**: a new throwaway profile, `--headless=new` by default (`--headed` to watch), the lab flags from `chrome-lab.sh` (forced QUIC, SPKI trust). That gives an empty HTTP cache, no remembered Alt-Svc or QUIC state and no warm connections. Edge-cache warmth on a real CDN cannot be controlled from the client, so each case records the response cache status and cold and warm passes are labelled.
- **Quiet-machine guard**: before each case wait, with a bounded timeout, for low CPU use and load average; record both with the case and flag a case that ran busy instead of silently keeping it.
- **Shaping**: applies the case's profile or schedule through the helper, waits for it to settle, clears it at the end, and always clears on abort.
- **Playback modes**: *fixed rung* (pinned rendition, isolates the transport and format from ABR) and *abr* (shows how each format lets ABR cope). A fixed duration (for example 30 s of media) for every case.
- **Page side**: a bare route `/bench-run?spec=…` with one player and no UI. At the end it exposes `window.__benchResult` from the existing telemetry store; the runner reads it with `Runtime.evaluate`. No new capture code for what is already captured.
- **Output**: a report with one entry per case and repeat, the conditions each case actually ran under (read back from the helper, not assumed), and the machine's load at the time. It is started as a Workflow (`bench-series`, admin only, a child process of `tools/bench-browser.mjs` like the other script workflows), kept as an artifact of the run (the way `run-reports.mjs` keeps benchmark reports) and shown on the Analysis page. The CLI stays for use by hand. Resumable by case.
- **Case types**: a video case (format, transport, profile or schedule, title, playback mode) and a **blob case** (the large-file download of `protocols.md`: a generated 64 MB, 256 MB or 1 GB file served by the origin at `/blob/<size>.bin`, made on demand under `work/`, never committed) fetched over each protocol with the negotiated protocol, time to first byte, total time and throughput recorded. Blob cases use the same shaping, cache clearing, quiet-machine guard and repeats, which is what makes the comparison across conditions valid.

### Metrics (both modes)
**Speed of connection**
- Connection setup (`connectMs` of the first request: one round trip for h3, two for h1/h2 over TLS), TTFB p50 and p95, **time to first frame**, segment download time p50 and p95, and net throughput. All already captured per request for HLS and DASH.
- A short **probe before playback**: a few tiny requests (round-trip latency and jitter) and one large fetch (sustained throughput), so each case records the link it actually ran on.

**Reliability of connection management**
- Failed requests, HTTP error statuses, timeouts, **retries** (Shaka's networking-engine retries) and playback errors.
- **Connection reuse**: connections opened (`connectMs > 0`) against requests, i.e. requests per connection.
- **Protocol fallback**: requested h3, observed h2 or h1 (a QUIC failure the old comparison would hide).
- Rebuffer count and duration, and **stability**: spread of segment time within a case and of startup across repeats. **Success rate** across repeats.
- Series mode reports a median with spread (min to max or IQR), never a single number.
- First step: read `web/src/telemetry/shaka.ts` and `types.ts` for which of retries, errors and connection counts are already recorded, and add event types only for the gaps.

**Report**: `TransportTable` grows a format column and success rate, retries, fallback and connection reuse; with repeats it shows medians and spread.

### Milestone 6 (optional): browser-layer throttling for any origin
The runner already holds a CDP connection, so `Network.emulateNetworkConditions` lets S3 and CDN cases run under the same profile or schedule. It is labelled approximate in the run record and not used for transport conclusions.

## Order and size

Each milestone ships on its own. The order (changed from the first version, which put MP4 before showcase and the runner):

1. **Helper** (milestone 1): `net-profiles.mjs` (pure), `shaperd.mjs`, `shape.sh` sharing its steps. Built and unit-tested with a fake command runner; the real checks need root and are yours.
2. **App wiring and live control** (milestone 2): `/network` API, `NetworkPicker`, the `network` telemetry event, saved in runs.
3. **Showcase** (milestone 4, brought forward): live slider and schedules driving the Player's quadrants, the throttle timeline, per-step reaction metrics, and the same shown for a saved run on the Analysis page. It needs only milestones 1 and 2 and the existing transport picker.
4. **Series runner** (milestone 5): spec, shuffled cases, fresh Chrome, quiet-machine guard, shaping through the helper, video cases and blob cases, the `bench-series` workflow, the report and its Analysis view. The largest.
5. **MP4** (milestone 3: spike, then build): after which both modes gain the format dimension.
6. **Browser-layer throttling** (milestone 6, optional).

Why showcase before series: it is the smaller of the two, it exercises the helper and the live controls with a person watching (the quickest way to find out that the shaping really works), and its reaction metrics are reused by the series reports.

## Update 2026-11-26: fitting the plan to the app as it now is

Written before the Settings, Workflows and Titles steps. What changes:

- **Profiles and schedules** live in `shared/` (`net-profiles.ts`, pure, the one copy, like the ladder and the deliveries), with the JSON of starting profiles beside it; the helper (`tools/shaperd.mjs`), the pipeline server, the page and the runner all import it. A **Settings** group `network` holds only the helper's address and the dead-man timeout; profiles are code, not settings, and the token is never a setting.
- **`/network` API** is admin-only (as the workflows are) and session-authenticated; `available: false` and the start command when the helper is not running. Network control is as sensitive as running a workflow, since it changes the machine's loopback.
- **Showcase runs are saved the way a Player run is** (`POST /benchmarks`, telemetry blob), now with `network` events and the applied conditions in `env`; the Analysis page's run detail gains the throttle timeline and the reaction table, from the stored events, so a saved showcase can be reopened and read later.
- **Series reports are artifacts of a workflow run**, not files under `bench/runs/`; no new storage. Their analysis view reuses the report-table and chart components from the Title analysis (`LineChart` with `formatX`, grouped bars to be added).
- **The Protocols page of `protocols.md` is not built.** What it was for (compare protocols on large blobs across conditions, keep the results) is the blob case and its Analysis view here. Its decisions (a generated blob with an allow-list of sizes, admin only, not on the Title page) carry over.
- **Titles**: a series or showcase run that played a Title shows on that Title's Delivery analysis through the existing join (the sessions table), with no new work, because the Player's quadrants already record stream ids.
- **`scripts/dev.sh`** prints whether the helper is up and the command to start it (it cannot start it: sudo).

## What I can verify and what is yours

- **Mine, in the suites:** profile and schedule validation, command building, the helper's token, origin and port checks with a fake runner, the dead-man timer and schedule timing with a fake clock, the `/network` API against a stub helper, the live controls and timeline by static render, the reaction metrics from recorded events, case ordering, the quiet-machine guard, aggregation, the blob generator and route, and the workflow with a stand-in Chrome.
- **Yours, by hand:** everything the plan's Verification section lists that needs root (the helper, real `dnctl`/`pfctl`), a real Chrome with h3 through Caddy and the certificates, the control run on unshaped loopback before any number is trusted, and the headed-against-headless control. I will not start the helper, Caddy or Chrome myself; I will give you the exact commands.
- **Not trusted until you have run it:** any number from loopback with loss, because of the packet-size artifact `shape.sh` documents.

## Decisions (2026-11-26)

1. **Showcase is in this step**, second after the helper and wiring (owner's request).
2. **Protocols are folded in**, replacing `protocols.md` (proposed, follows from the above).
3. **MP4 stays later in the order**, but the showcase layout is built so it gains the MP4 players when milestone 3 lands.

## Critical files

New: `tools/net-profiles.{json,mjs}` (+ test), `tools/shaperd.mjs` (+ test), `tools/bench-browser.mjs` (+ tests for spec, ordering, guard and aggregation as pure functions), `web/src/BenchRun.tsx`, `web/src/NetworkPicker.tsx`, `web/src/ThrottleTimeline.tsx`, a progressive packaging step in `pipeline/src/`.
Changed: `tools/shape.sh`, `pipeline/src/server.mjs` (`/network`), `pipeline/src/package.mjs` (verify moov order), `shared/src/title-layout.ts`, `web/src/{catalog,state,routes,App,QuadrantPlayer,StatsOverlay}.tsx` and `.ts`, `web/src/telemetry/{shaka,types,metrics}.ts` (gaps and the `network` event), `TransportTable.tsx`, `web/src/history/*`, `scripts/dev.sh`, `infra/local/README.md`, `docs/benchmark.md`, `docs/plans/transport-comparison.md`.

Reuse: `tools/chrome-lab.sh` flags; `pickTiming` and the shared `PerformanceObserver` in `shaka.ts`; `summarizeByTransport`, `bestSlots`, `capOf`; `benchmarks.mjs` `env`; the `progressive` protocol already in `catalog.ts`; the route and session pattern in `server.mjs`; shuffling idea from `bench-run.mjs`.

## Verification

1. `cd web && npm test`, `tsc -b`; `node --test` for the new pure modules (profile and schedule validation, argv, token and origin checks, dead-man timer with a fake clock, case order, quiet-machine guard, median and spread, moov-position check).
2. By hand with sudo (the user starts the helper): choose `3g` and confirm about 150 ms on the lab ports and about 1 ms on :8788; change the bandwidth mid-playback and see it take effect within a second; choose `none` and confirm 0.1 ms raw TCP and `lo0` MTU 16384.
3. Fail-safe: SIGKILL the helper and restart (leftovers cleaned), idle past the timer (`off` ran), a request from another origin gets 403.
4. MP4: `ffprobe -v trace` or a box scan shows `moov` before `mdat` in the faststart file and after it in the control; startup of the control is measurably later in a throttled run.
5. Showcase: run a drop-and-restore schedule on HLS, DASH and both MP4 files; HLS and DASH step down and recover, MP4 stalls; the timeline lines up with the events.
6. Isolation: run one spec on an idle machine and again with a CPU burner running; the guard must delay or flag the busy case, and the idle run must show a tight spread over 5 repeats. Every case's first request has `connectMs > 0` and no `httpCache` flag (proves it started cold). Block UDP 8443 once to see a fallback recorded.

## Risks

- **A root process is a privilege boundary.** Mitigated by loopback bind, token, fixed ports and no caller-supplied commands. The plan avoids a NOPASSWD sudoers rule on a user-writable script, which would be a privilege escalation.
- **Showcase and series answer different questions.** Players in showcase mode share a CPU and one pipe, so its numbers are labelled illustrative; only series mode is quoted.
- **MP4 telemetry may be thinner than HLS and DASH** if Resource Timing hides media element requests; the spike decides, and the fallback (media element events plus a server log) gives startup and stalls but not per-request TTFB.
- **Remuxing a packaged rung** may not give a clean MP4 (separate audio, timestamps); if so the fallback is one ffmpeg encode per title, which then differs in bits from the HLS rung and must be labelled.
- **Headless Chrome may differ from headed** in QUIC, timers and autoplay; run a headed control for the first spec before trusting headless numbers.
- **"Cache cleared" is the client side only.** CDN and S3 edge state is recorded, not controlled.
- **Run time**: formats × transports × profiles × repeats × duration adds up fast (4 × 3 × 3 × 5 × 30 s is about 90 minutes of playback). The runner must show progress, be resumable, and let a spec be trimmed.
- pf already in use on this Mac is still untested (noted in `shape.sh`); dummynet bandwidth with loss and the MTU need a control run before numbers are trusted, as with last week's unshaped control.
- Packet shaping covers the lab only; for S3 and the CDN only the browser layer applies, and it cannot answer transport questions.


## Built 2026-12-02: MP4 and the formats comparison

- `scripts/package-mp4.mjs <slug>` (library `pipeline/src/mp4.mjs`) remuxes a packaged title's 720p rung into `progressive-faststart.mp4` and `progressive-moovlast.mp4`; each is written beside its name and renamed in only once its `moov` box is checked to be first/last. `verifyPackage` checks the same when a title has the files. Names and the index flag (`mp4: true`, only when both files exist) are in `shared/src/title-layout.ts`. Run it by hand per title; it is not part of the upload pipeline, because the files are large.
- Catalog: a title with the files gets `<id>-mp4` and `<id>-mp4-moovlast` streams (`formatOf`, `Format`); presets and layouts can ask for a format.
- A single-file MP4 is played in Shaka's `src=` mode, so `telemetry/media-element.ts` records its quality (marked `fixed`) and stalls from the video element. The scorecard and the strip say "fixed quality" for it.
- Benchmark -> **Formats** (admin) lays out HLS, DASH, MP4 faststart and MP4 moov-last and offers the scenario "Many pieces or one big file" (shared link, 2 Mbps dip from 20 s to 70 s, 100 s). Its captions claim no outcome; whether and when the MP4 pair stalls (a browser buffers a big file well ahead) and whether moov-last starts later than faststart under this link are for the rehearsal to show.
- Not verified in a browser: the app was running an origin that predates the change (restart `scripts/dev.sh` to pick it up); the origin built from the current code listed the files and served ranges.

- **Retuned after the first rehearsal (2026-12-02):** at a 2 Mbps dip the adaptive players froze for the whole dip while the pinned/MP4 ones played on. Reason (from the ladder, not yet re-measured): four players on 2 Mbps get 0.5 Mbps each, under the lowest rung (0.93 Mbps), so nothing can adapt its way out, and the pinned/MP4 players had buffered ahead. The dip is now 6 Mbps (1.5 each: the 360p rung fits, 720p does not), and a test keeps each shared-link dip between the two rungs.

## Revised 2026-12-02: two pages, not a mode

The Mode dropdown (Playback | Benchmark) of the Player page was dropped; the owner found one page doing too much. **Player (`/`)** is now only the four quadrants and a collapsible drawer of the titles each source offers (a button per format; a pick plays in the focused quadrant), with an ad over a quadrant every `adIntervalSec` (Settings, default 120, 0 = off) to look like a real streaming session. **Benchmark (`/bench/`, nav "Benchmark")** holds what Benchmark mode was: Compare (Transports, Deliveries, Formats, Network conditions), the per-quadrant pickers, Ready?, Scenario, Network, strip, telemetry, report loader, Present. `/?mode=benchmark&compare=x` redirects to `/bench/?compare=x`. Code: `player/usePlayerState.ts` and `player/PlayerGrid.tsx` are shared; `PlayerPage.tsx`, `BenchPage.tsx`, `player/DrawerView.tsx` + `drawer.ts`, `player/useAutoAds.ts`, `player/BenchToolbar.tsx` (was `PlayerToolbar`); `mode.ts` lost `Mode`. The Player's quadrants have no pickers, the plain overlay is always on, and a single-file MP4 shows "One file" as its connection.
