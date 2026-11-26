# Step 8: Protocol analysis (h1 / h2 / h3 delivery of large blobs)

Status: **superseded 2026-11-26 by `network-throttling-and-bench.md`** (the blob case of its series runner, with the conditions applied and recorded by the helper). Kept for its reasoning about large blobs. Originally: planned 2026-11-26, not built. Decisions at the end are proposals for the owner to confirm. Builds on the transport lab (`transport-comparison.md`, `infra/local/README.md`) and on Workflows, kept reports and analysis views from steps 4 and 7.

## Why

Video segments are about 1 MB, so the Player's quadrants hide most of what separates the protocols, and the Player already shows the observed protocol per quadrant. The differences show up in large transfers on a link with latency and loss: HTTP/1.1 opens several connections, HTTP/2 multiplexes over one TCP connection and suffers head-of-line blocking under loss, HTTP/3 does not. The owner wants to compare them on large blobs and keep the results for later reference, as is done for benchmarks of a Title.

Not on the Title page (decided 2026-11-26): the Player already covers protocol for video, and a large blob is not a Title.

## What exists

- Three TLS listeners in front of the local origin, one per protocol set: 8441 h1 only, 8442 h1+h2, 8443 h1+h2+h3 (`infra/local/Caddyfile`), with `Cache-Control: no-store`.
- `tools/shape.sh on <rtt_ms> <loss_pct> [mtu]` shapes ports 8441-8443 with dummynet and pf. It needs root, so the app can never run it: it is a guide card on the Workflows page. A run can therefore not set the network condition, only record the one the person says is in place.
- The delivery benchmark (`tools/bench-run.mjs`) uses Node's `fetch`, which is HTTP/1.1 only. It cannot compare protocols.
- The Player records the observed protocol per request (`nextHopProtocol` normalised to h1, h2, h3). Forcing h3 needs Chrome started by `tools/chrome-lab.sh`.
- Reports are kept in the database as artifacts (`run-reports.mjs`) and drawn with `LineChart` and the report tables.

## Target shape

**A blob.** A generated file served by the local origin, not a Title: random bytes of a chosen size (default 256 MB, up to 1 GB) written under `work/blobs/<size>.bin`, served by the origin at `/blob/<size>.bin` with `Cache-Control: no-store` and range support. Made on demand by the workflow, never committed, git-ignored by living under `work/`.

**A workflow, `bulk-bench`** (a run, safety `safe`: it reads from localhost and writes nothing outside `work/`). Parameters: size, rounds, which protocols (h1, h2, h3), a **condition label** (free text like `80ms 1%` or `clean`, which the person states because the app cannot verify what `shape.sh` set), and a client. It fetches the blob over each protocol's listener in alternating rounds, and records per request: negotiated protocol (`%{http_version}`), connect time, time to first byte, total time, mean throughput, bytes. A round that does not get the protocol it asked for is recorded as a fallback, not as that protocol. Report shape: config, per-protocol summaries (p50, p95, throughput), per-round points, the condition label, the client and its version. Kept as an artifact like the benchmark report.

**A page, Protocols** (`/protocols/`, admin only as the workflows are): a form for the run, the condition guide (the shape.sh commands to copy, with the label to type), and the analysis: grouped bars of throughput per protocol, per-round lines of time to first byte and total time, and a comparison across conditions (the same protocol and size under `clean`, `80ms 1%` and so on), which is the point of the page. Runs are listed and filterable by condition and size.

## Open question that decides the client

Does this machine's `curl` support HTTP/3? (`curl -V` lists `HTTP3`; Homebrew's curl may, the system one usually does not.) I could not check (the command was denied).
- **If yes:** the client is `curl` with `--http1.1`, `--http2`, `--http3-only`, run as a child process by the workflow, as the other scripts are. Everything above can be built and tested here, with a stand-in `curl` for the unit tests and the real one for an end-to-end test against the lab.
- **If no:** the workflow can still do h1 and h2 with curl, and h3 needs Chrome: a page in the app that downloads the blob in a Chrome started by `chrome-lab.sh` and posts what Resource Timing says. That is a second client, manual to start, and Chromium-only; it would be a follow-up item, not part of the first cut.

## Work, in order

1. **Blob and origin route.** `tools/serve-origin.mjs` serves `/blob/<size>.bin` with ranges; `pipeline/src/blobs.mjs` makes it on demand (streamed, not held in memory), refuses sizes outside the allowed list. Tests with small sizes.
2. **Client module.** `tools/bulk-client.mjs`: one transfer by one protocol through a chosen client, returning the timings and the negotiated protocol; the parser of curl's `-w` output is pure and tested. Capability probe for curl and each protocol (extends `capabilities.mjs`), so the page says which protocols can run and why not.
3. **The workflow and report.** `bulk-bench` in `shared/src/workflows.ts` and `pipeline/src/workflows/`, alternating rounds, fallbacks recorded, the report kept as an artifact (kind `bulk-report`, schema version 1). Tests with a stand-in client; one end-to-end against the lab if Caddy and the certificates exist here, skipped otherwise.
4. **Records and API.** `GET /protocols/runs` (the runs with their condition, size and protocol summaries) and the report through the existing artifact reader. Admin only.
5. **The page.** Form, condition guide, run view, and the analysis views, with the pure shaping of report data in a tested module as for the Title analysis.
6. **Docs** and a manual check (needs Caddy, mkcert, sudo for shaping, and Chrome for h3 if curl cannot).

## Verification

- Automated per item, as for step 7. What the suites cannot do: shape the network, negotiate h3 without the lab, or measure anything real about the protocols. Those are the owner's checks: run clean and shaped, and see that h3's advantage appears under loss and not on clean loopback (if it does not, the shaping or the MTU is wrong, not the app).

## Risks

- **Loopback lies.** Without shaping all three protocols look alike, and with shaping on loopback QUIC is punished by packet size (see `shape.sh`'s header). The page must show the condition label next to every number and say so; comparing across conditions is the real output.
- **The label is declared, not verified.** A run under the wrong condition is recorded under the wrong label. The guide card and the label field sit next to each other for that reason.
- **Big files.** 1 GB at a time on a laptop disk; sizes are an allow-list and the blobs are removable from the page (the retention rule: nothing expires, removal is explicit).
- **Client differences.** curl's HTTP/3 and Chrome's QUIC are different stacks; the report records the client and version, and numbers from different clients are not compared on the page.

## Decisions proposed (to confirm)

1. **Not on the Title page**; a Protocols page of its own. (Confirmed by the owner 2026-11-26.)
2. **curl is the first client** if it supports HTTP/3 here; Chrome is a follow-up only if it does not.
3. **The condition is a declared label**, not something the run sets, since shaping needs root.
4. **Sizes are an allow-list** (64 MB, 256 MB, 1 GB), the blob is generated on demand and never kept in git.
5. **Admin only**, like the other workflows.
