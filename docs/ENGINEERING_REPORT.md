# Engineering report

Generated: 2026-11-29 · Core v0.1.0

## 1. Implemented features

- **App Builder**: owner approval auto-starts a planner → Android builder agent → host Gradle runner → real debug APK, with AI prompt, plan, logs and download in the UI.
- Persian-first RTL desktop UI (Vazirmatn) with a real first-run registration wizard collecting owner name, niche, OpenCode, Telegram, Psiphon and resource limits.
- Autonomous 12-phase Idea Hunter with real source collection, clustering, candidate generation, duplicate memory, competitor investigation, scoring and Persian reports (AI prose in Farsi; JSON keys remain English).
- Real Hacker News (Algolia), Stack Exchange (softwarerecs), GitHub issue, Bing, optional Google/Reddit browser connectors.
- Real Myket detail parser (Persian digits, ratings, reviews, negative-review extraction), Cafe Bazaar search/detail parser (JSON-LD + exact install labels), Google Play search/detail parser.
- Persistent SQLite research memory with owner decisions and local duplicate detection.
- OpenCode Go connector: auto-discovery, documented HTTP API, model verification, role sessions, cancellation, timeout/retry/error classification, tool-denied read-only agent.
- DeepSeek V4.1 Flash verified as available (405 models reported).
- Resource Manager with host process RSS monitoring, thresholds/hysteresis, automatic pause/resume, queue-aware scheduling.
- Network Manager with HTTP/SOCKS5 proxy, domain policy, health monitoring, exit-IP and fail-closed leak tests.
- Telegram long polling bot with all required commands, owner-only access, natural language routing, notification preferences, safe splitting and audit logging.
- Tauri 2 + React glass desktop UI with 8 lazy-loaded pages, first-run wizard, opportunity drawer, report viewer and responsive layout.
- Docker mode with a loopback web gateway, read-only container, capability drop, host networking for Psiphon/OpenCode and token injection.
- Operational scripts, diagnostics, machine report, database backup, unit and integration tests.

## 2. Architecture

See [ARCHITECTURE.md](ARCHITECTURE.md). Summary: Tauri/React UI → token-authenticated local Fastify API → SQLite WAL + persistent queue → Resource/Network/OpenCode/research services → Psiphon proxy, OpenCode HTTP API, Telegram, system Chromium via CDP.

## 3. Installation

- Docker (verified here): `./scripts/docker.sh up` → `http://127.0.0.1:8088`.
- Native user install: `./scripts/install.sh` then `./scripts/start.sh` (optional `--enable-service`).
- Tauri packaging: `cd desktop && npm run tauri -- build` when Rust and WebKitGTK 4.1 development headers are installed. A reproducible `Dockerfile.tauri` is included.
- No sudo is used by the app; the installer is user-local. Systemd is enabled only with explicit `--enable-service`.

## 4. Configuration

Settings pages cover OpenCode model/profile, Telegram, proxy, resource thresholds, research preferences, backups and diagnostics. Secrets are masked and encrypted at rest. Environment overrides are documented in the README. No secrets are required in source files.

## 5. Test results

| Suite | Result |
|---|---|
| Unit tests | **19 passed, 0 failed** — scoring, resource levels/hysteresis, network routing and fail-closed behavior, Telegram authorization/splitting, research memory, queue persistence/pause, report generation, OpenCode discovery |
| Integration tests | **6 passed, 0 skipped** — real OpenCode + model, real Psiphon leak test, DB persistence, Persian report with source URLs and store evidence, browser availability, Telegram bot getMe with owner-configured credentials |
| Real research | Full 12-phase cycle completed with **0 warnings / 0 errors**: 59 source records, 24 store listings, 4 Persian reports. Earlier evidence-first cycle: 26 sources, 7 listings. |
| UI smoke | Pages rendered in headless Chromium; overview, opportunities, detail drawer and wizard screenshots captured; Docker health endpoint healthy |
| Android app build | Real owner-approved build: 10 Kotlin files generated, Gradle compiled successfully, valid 12 MB debug APK with package `ir.appfactory.ghoregroup`, Persian label, verified with aapt and download API |
| Desktop build | Tauri toolchain build attempted in an isolated Ubuntu 24.04 container; see "Known limitations" |

Real research evidence and copied reports are in [REAL_RESEARCH.md](../reports/REAL_RESEARCH.md).

## 6. Actual memory consumption (measured)

| Process | RSS |
|---|---|
| Docker container (backend + gateway) | **77.2 MiB** (`docker stats`, final image) |
| Backend Node process | **57.7 MB** |
| Web gateway Node process | **24.0 MB** |
| Headless Chromium web preview | **~1.16 GB** across 11 processes |
| OpenCode host processes (reported separately) | ~1.25 GB |
| Research browser (managed, idle) | 0 MB (shut down) |

The core is well within the 4 GB target. The Chromium **web preview** is the heavy part and is not representative of the Tauri desktop shell, which uses the system WebKitGTK WebView. See [PERFORMANCE.md](../reports/PERFORMANCE.md).

## 7. Known limitations

1. **APK signing**: builds are debug-signed. Store release signing, versioning and publishing are intentionally not automated yet.
2. **Telegram**: owner-configured token/ID are stored encrypted; `getMe` passes, long polling is running and test messages were delivered. Full command-path verification depends on owner messages.
3. **Myket public search returns “no results”** for tested queries in this environment. The app records this honestly and bridges package IDs from Cafe Bazaar to Myket detail pages. Three Myket detail pages were still inspected.
4. **Docker has no browser**: HTTP source connectors remain; browser-only sources are skipped with warnings. Native mode has system Chromium.
5. **Tauri packaging**: no native package was produced in this environment. Build containers were blocked at Rust/crates download endpoints; a final native-engine attempt routed through Psiphon was stopped after apt downloads proved impractically slow.
6. **Confidence formula**: in the sampled report, “high” confidence aggregated demand and store evidence. The recommendation still says `validate_more` because demand rests on one old HN comment. The pipeline now separates demand-source count from store evidence for future cycles.
7. **External search engines** can still block automated requests; the app now falls back to Marginalia, Hacker News, Stack Exchange, GitHub and store pages, and logs the blocked attempt quietly. Full browser automation exists only in native mode.
8. **Screenshot semantics**: store screenshot URLs are collected but not analyzed with a vision model.
9. **Proxy exit IPs can be blocked by Google/Reddit/Product Hunt**; blocked attempts are logged, never counted as evidence.

## 8. Remaining tasks

- Owner: send `/start`, `/status`, `/idea` and `/report` to the configured bot to verify the full command path end-to-end.
- Owner: decide whether Myket search needs an authenticated/mobile endpoint for reliable search; current behavior is explicit and non-fabricated.
- Try the Tauri build on a machine with Rust/WebKit dev packages and measure WebKitGTK RSS.
- Add a vision pass for store screenshots if the model budget allows.
- Add signed release artifacts and dependency provenance before outside distribution.

## Tauri build status

The Tauri Rust/React source, configuration, capabilities, icons and a reproducible `Dockerfile.tauri` are present. The web frontend builds cleanly and is what runs at port 8088.

Native packaging was attempted and did **not** produce a binary in this environment:

1. The host has no Rust/WebKitGTK development headers; installing them requires privileged changes.
2. An Ubuntu 24.04 build container could not download `rustup-init` from `static.rust-lang.org` (SSL timeout).
3. A second container using a prebuilt Rust 1.90 image timed out on `index.crates.io`.
4. A native-engine build routed through Psiphon reached apt but was impractically slow (hours for package downloads) and was stopped.

No native installer is claimed. The Docker web application is complete and verified. On a machine with Rust and `libwebkit2gtk-4.1-dev`, `cd desktop && npm run tauri -- build` is the remaining step.

## Dependency audit

`npm audit --omit=dev` reports **0 vulnerabilities** in the backend and **0** in the desktop app after replacing `proxy-agent` PAC/FTP support with explicit HTTP/HTTPS/SOCKS5 agents.
