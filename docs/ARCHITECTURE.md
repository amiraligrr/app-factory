# Architecture

## High-level

```
┌────────────────────────────────────────────────────────────────────┐
│ Tauri 2 desktop shell (Rust)           Docker web gateway (optional)│
│  └── React + TypeScript + Vite         └── local token injection   │
│        │ x-appfactory-token                    │                   │
│        └────────────────┬──────────────────────┘                   │
│                         ▼                                          │
│              Fastify API 127.0.0.1:4781 (local only)               │
│   ┌──────────────┬──────────────┬──────────────┬────────────────┐  │
│   │ Resource Mgr │ Network Mgr  │ OpenCode     │ Research       │  │
│   │ RAM/CPU/swap │ Psiphon      │ Connector    │ Orchestrator   │  │
│   │ thresholds   │ fail-closed  │ sessions     │ 12-phase       │  │
│   └──────────────┴──────────────┴──────────────┴────────────────┘  │
│        │                │               │               │          │
│   /proc sampling    HTTP/SOCKS5     OpenCode API    SQLite WAL      │
│                     via Psiphon      2.4.2          queue/memory    │
│                                                         │          │
│                                              system Chromium (CDP) │
│                                              one page at a time     │
└────────────────────────────────────────────────────────────────────┘
                                   │
                         Telegram Bot API (long polling)
```

## Backend modules

| Module | Responsibility |
|---|---|
| `config/` | Zod-validated config, encrypted secrets, runtime token file, atomic updates |
| `db/` | SQLite schema/migrations, research repository, audit, Telegram log, WAL |
| `queue/` | Persistent queue; one task at a time; retries, pause/resume, crash recovery |
| `resource/` | `/proc` sampling, process RSS, CPU delta, hysteresis, critical pause events |
| `network/` | HTTP/SOCKS5 proxy, domain policy, health checks, leak test, no-fallback fetch |
| `opencode/` | Service discovery, documented HTTP API, sessions, prompts, interrupt, error classes |
| `research/` | Browser manager, source connectors, Myket/Bazaar/Play parsers, pipeline, scoring, memory, reports |
| `telegram/` | Long polling, owner authorization, commands, NL routing, notifications |
| `api/` | Authenticated Fastify routes, SSE event stream, validation, rate limiting, backups |
| `diagnostics/` | Real machine inspection and health report writer |

## App Builder pipeline

```
owner approves → build queued (persistent queue)
  → Product Planner (read-only OpenCode agent) → Persian plan + buildPrompt
  → scaffold copy (Kotlin/Compose template, package/app rename, local SDK path, nested git repo)
  → Android builder (OpenCode tool-enabled agent, isolated workspace)
  → host build runner (loopback token-authenticated) → ./gradlew assembleDebug
  → if Gradle fails: error tail returned to builder for fixes, up to maxFixRounds
  → completed build + signed debug APK downloadable from the desktop UI
```

The builder works in a dedicated git repo under `~/AppFactoryBuilds` to keep OpenCode snapshots scoped and avoid snapshotting the user's entire home repository. Java, Android SDK, Gradle cache and the build runner live on the host; the containerised core only writes the project and calls the loopback runner.

## Research pipeline

1. **Discover** — Hacker News Algolia, Stack Exchange (softwarerecs), GitHub issues, Bing, optional Google/Reddit via system Chromium. Relevance filtering removes junk results.
2. **Cluster** — DeepSeek clusters repeated complaints and must cite stored source IDs; citations to unknown IDs are dropped.
3. **Candidates** — model proposes specific solutions with score justifications and Persian/English store keywords.
4. **Memory** — local normalized-token Jaccard duplicate detection; near duplicates are skipped and logged.
5. **Competitors** — Myket search attempt, Cafe Bazaar search and detail pages, Google Play search/detail. Exact displayed install labels, ratings, review counts and update dates are stored.
6. **Validate internationally** — Play listings and evidence are supplied to the model; no claim of exhaustive market coverage is made.
7. **Monetization/feasibility** — ad-first monetization plan, MVP scope, development estimate, risks.
8. **Score** — the model supplies component scores + written reasons. The backend clamps and recomputes the total. The model cannot supply a total score.
9. **Confidence** — separate from score. Based on independent demand sources, verified competitor fields, store diversity, Iranian market evidence and recurring demand.
10. **Report** — backend writes Markdown and JSON with all 20 required fields, original URLs, verification labels and limitations.

## Data model (SQLite)

`research_sessions`, `research_events`, `sources`, `problems`, `candidates`, `candidate_sources`, `competitors`, `reports`, `queue_tasks`, `telegram_messages`, `audit_log`, `meta`.

- WAL mode, `synchronous=NORMAL`, foreign keys on, busy timeout.
- Events are persisted and streamed to the UI.
- Candidate status changes are persisted, never destructive.
- Database backups use `VACUUM INTO` (consistent snapshot); secrets are excluded.

## Resource safety

- One heavy research task at a time.
- One browser process, one page target; browser idle-shutdown after 10 minutes.
- No local LLM; remote inference via OpenCode.
- Lazy-loaded React pages; CSS transitions; no chart/WebGL libraries.
- Queue and source counts bounded by configuration.
- Logs rotate at 5 MB, keep two files, secrets redacted.
- Critical memory pauses research at a checkpoint and blocks new heavy tasks; recovery requires the higher recovery threshold.

## Security boundaries

- Backend binds only `127.0.0.1`.
- Every API call except `/api/health` requires a 256-bit local token.
- Tauri reads the token from a 0600 runtime file; Docker gateway injects it server-side.
- Browser research is read-only CDP with fixed launch flags and a dedicated profile.
- Untrusted web text is wrapped in `<untrusted_research_data>` and the analyst agent has all tools denied.
- Network policy is explicit: proxy-only requests never fall back to direct access; store exceptions are configured and visible.

## Future agents

The queue, role-specific OpenCode sessions, candidate lifecycle and report schema are agent-agnostic. Planned Product Planner, App Builder, Code Supervisor, QA, Release Manager and Store Publishing agents can be added as queue task types plus role sessions without changing the core.
