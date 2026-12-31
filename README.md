<div align="center">
  <img src="assets/appfactory-icon.png" width="160" alt="AppFactory AI icon" />

  # AppFactory AI

  **Autonomous Persian-first Android App Factory — idea hunting, full app generation, real device testing, ARION integration, and automatic publishing to Myket and Tapsell.**
  **our servers https://appfa.amiraligrr.ir**
  [![Owner](https://img.shields.io/badge/Owner-Amiraligrr-7C3AED?style=for-the-badge)](https://github.com/amiraligrr)
  [![Powered by ARION](https://img.shields.io/badge/Powered%20by-ARION-6D28D9?style=for-the-badge)](https://arion.amiraligrr.ir)
  [![Platform](https://img.shields.io/badge/Android-Kotlin%20%2B%20Compose-3DDC84?style=for-the-badge&logo=android&logoColor=white)](#android-app-template)
  [![License](https://img.shields.io/badge/License-Proprietary-111827?style=for-the-badge)](#license)

  <sub>Created, designed, and exclusively owned by <b>Amiraligrr (Amirali Granmayeh)</b></sub>
</div>

---

## Overview

**AppFactory AI** is a complete autonomous production line for Android applications. It discovers real user problems, scores opportunities, writes complete Kotlin + Jetpack Compose apps, builds signed release APKs, tests them on a real device (Genymotion), generates icons and store screenshots, connects every app to the **ARION** ecosystem, and publishes them to **Myket** — all without stopping and without manual steps.

Behind the scenes, AppFactory also logs into the **Tapsell** publisher panel with a persistent session, creates the app and all three ad zones automatically, extracts the ad keys, and injects them into the next build. The system is controlled through a Persian-first glass panel, a Telegram bot, and a token-protected local API.

> **Ownership notice:** AppFactory AI, its pipeline, agents, prompts, templates, documentation, and the **ARION** ecosystem are the exclusive proprietary property of **Amiraligrr (Amirali Granmayeh)**. See [`LICENSE`](LICENSE).

---

## Table of Contents

- [Ownership and Attribution](#ownership-and-attribution)
- [Full Automation: Idea to Published App](#full-automation-idea-to-published-app)
- [ARION Ecosystem Integration](#arion-ecosystem-integration)
- [Key Features](#key-features)
- [Build Speed and Daily Capacity](#build-speed-and-daily-capacity)
- [Architecture](#architecture)
- [Repository Structure](#repository-structure)
- [Requirements](#requirements)
- [Quick Start](#quick-start)
- [Windows Installation](#windows-installation)
- [Native Installation (Linux)](#native-installation-linux)
- [Adaptive Hardware Scaling](#adaptive-hardware-scaling)
- [Distributed Worker Network](#distributed-worker-network)
- [Configuration](#configuration)
- [Usage](#usage)
- [Build Pipeline and Quality Gates](#build-pipeline-and-quality-gates)
- [Integrations](#integrations)
- [Memory Controls and Full Shutdown](#memory-controls-and-full-shutdown)
- [Security and Sensitive Data](#security-and-sensitive-data)
- [Tests and Troubleshooting](#tests-and-troubleshooting)
- [Limitations and Roadmap](#limitations-and-roadmap)
- [Documentation](#documentation)
- [License](#license)

---

## Ownership and Attribution

| Item | Details |
|---|---|
| Owner & Developer | **Amiraligrr (Amirali Granmayeh)** — GitHub: [@amiraligrr](https://github.com/amiraligrr) |
| Ecosystem | **ARION** — Amiraligrr Resource & Infrastructure Operations Network |
| Repository | [github.com/amiraligrr/app-factory](https://github.com/amiraligrr/app-factory) |
| License | Proprietary — Copyright © 2026 Amiraligrr (Amirali Granmayeh). All rights reserved. |
| Brand line | **Powered by ARION** — *founded by Amiraligrr, for everyone, everywhere* |

Every app produced by AppFactory is born connected to the ARION ecosystem and carries the official **Powered by ARION** attribution.

---

## Full Automation: Idea to Published App

**AppFactory does not just write code — it runs the entire path to publication by itself. No manual work is required between an idea and a submitted app.**

| Stage | What AppFactory does automatically |
|---|---|
| **Idea discovery** | Continuously researches Myket, Cafe Bazaar, Google Play, and the web; scores opportunities; auto-approves candidates above `score >= 50` without owner confirmation. |
| **Product planning** | Turns the opportunity into a product plan, a distinctive brand DNA, and a complete Persian implementation prompt using OpenCode Go (`opencode-go/deepseek-v4.1-flash`). |
| **App generation** | Writes a complete Kotlin + Jetpack Compose app: real local persistence, RTL Persian UI, two clean themes, ARION SDK wiring, real OpenStreetMap map when needed, and both ARION + Tapsell ad slots. |
| **Assets** | Generates a premium launcher icon locally (no external image API), builds a signed release APK, and exports store descriptions. |
| **Device testing** | Installs and runs the app on **Genymotion**, checks for crashes, detects overlapping text, enforces quality gates, and captures 5–10 store screenshots. An app reaches 100% only after passing every gate. |
| **Myket publishing** | Logs into the Myket developer panel, creates/reserves the app, uploads APK + icon + screenshots + Persian/English titles and descriptions + category, retrieves the RSA billing public key and creates SKUs when needed, then calls `can-send` → `confirm` to **submit for review automatically**. |
| **Tapsell setup** | Logs into the Tapsell publisher panel using the persistent session, creates the app and all three ad zones (standard banner, native banner, rewarded video), extracts `appKey` and zone IDs, stores them encrypted, and injects them into `BuildConfig` on the next build/update. |
| **ARION connection** | Registers the app in ARION, creates the OAuth redirect and `app_action` schema, enables required modules, injects only the public key into the APK, and enables ARION login, analytics, cloud sync, ads, remote config, and branding. |
| **Updates** | The idle upgrader scans published AppFactory apps, reads reviews/ratings/installs, analyzes them with AI, and starts update builds automatically. |
| **Limit handling** | If Myket reports its daily new-app creation limit, AppFactory records the state and automatically retries the next day instead of failing in a loop. |

> The only possible owner action is the initial login or solving a captcha for Myket/Tapsell when a panel session fully expires. Everything else — building, testing, uploading, Tapsell setup, ARION wiring, and submitting for review — is fully automatic.

---

## ARION Ecosystem Integration

**ARION (Amiraligrr Resource & Infrastructure Operations Network)** is the shared identity, analytics, ads, cloud, and control layer behind every AppFactory product.

### What each generated app gets automatically

- Registered in ARION with a unique `packageName`
- OAuth redirect scheme: `arion-<package>://oauth/callback`
- Modules enabled: `analytics`, `records`, `ads`, `remote_config`, `branding`, `error_reports`, `cloud_sync`, `our_apps`
- `app_action` schema and automatic `app_open` / session / page / action tracking
- **Public-only** API key injected into `BuildConfig` (`arion_pk_...`) — no private keys inside the APK
- App intro with app icon/name, tagline, single-line ARION branding, `Powered by ARION`, and the official expansion:
  **ARION (Amiraligrr Resource & Infrastructure Operations Network)**
- ARION account card with "Login with ARION", profile, logout, portal/admin links, and official branding
- ARION support card, maintenance notice, ad slot (`ArionAdSlot("home_native")`), and optional best-effort cloud sync
- Tapsell ad slot (`TapsellAdSlot("home_native")`) required on the home screen of every app

### How AppFactory connects itself

- Owner ARION credentials are entered in the panel and stored only in the encrypted secret store
- Live connection test and per-app ARION verification status
- Every exported app includes `ARION_INTEGRATION.md` and ARION connection metadata (no secrets)

Full rulebook and integration guide: [`docs/ARION_INTEGRATION.md`](docs/ARION_INTEGRATION.md)

---

## Key Features

### Autonomous Research (Idea Hunter)
- Real research across Myket, Cafe Bazaar, Google Play, Hacker News, Stack Exchange, GitHub, Bing, and Marginalia
- Persian RTL reports and machine-readable JSON with English keys
- Transparent scoring with configurable threshold (default `score >= 50`)
- SQLite research memory with topic-aware duplicate detection and non-destructive cleanup
- Honest separation of verified facts, estimates, and hypotheses

### Continuous Multi-Arm AutoPilot
- Never idles: research, builds, publishing, upgrades, and self-evolution run back-to-back
- **Adaptive concurrent build agents**: auto-detects CPU threads and RAM and scales up to **16 parallel build agents** to use each machine's capacity
- **Distributed Worker Network**: connect multiple Windows/Linux computers through one central dashboard; each Worker reports live telemetry, runs OpenCode/Android locally, claims role-based tasks from an adaptive scheduler, and recovers safely when offline
- Parallel arms: **1 research** + **adaptive build agents (1-16)** + **1 Myket deploy** + **1 key agent** + **1 idle upgrader** + **1 evolution** arm
- **Cross-platform**: Linux native/Docker and native Windows 10/11 PowerShell installer + start/stop scripts
- Automatic retry for failed candidates/builds (up to 3 attempts)
- One-click full stop, resume, and memory guard controls
- Auto-approve opportunities and auto-submit to Myket review (configurable)

### Android Builder
- Template: Kotlin, Jetpack Compose Material 3, Material icons, osmdroid, org.json, Vazirmatn
- Two clean persisted themes only: **dark-glass** and **light**
- Simple, calm, centered RTL layout with a frosted-glass animated bottom navigation (`ThemeNavBar`), compact header (`ThemeHeader`), inline action host (`ThemeActionHost`), and app info header (`AppInfoHeader`)
- No internal theme/motif names shown in UI; no starter preview placeholder
- Real OpenStreetMap maps via `OsmMapView` when the product needs maps (never fake Canvas maps)
- Mandatory both ad slots: `ArionAdSlot("home_native")` and `TapsellAdSlot("home_native")`
- Category-specific visual identity: palette, mood, content density and interaction style are derived from the app category/audience instead of reusing one universal template look; Liquid Glass is a quality reference, not a copied theme
- Subtle attribution in Settings/About: «ساخته‌شده توسط خط تولید خودکار اپلیکیشن Amiraligrr»
- Screenshot quality engine: splash/loading/onboarding frames are skipped, blank/low-variance frames are rejected programmatically, and duplicates are filtered so only real product screens are submitted
- New app packages follow `amiraligrr.appfactory.*` (legacy published apps keep `ir.appfactory.*`)
- Short app names (2–3 words, max 24 chars) and concise store descriptions (~120–180 words, max 1400 chars)
- Local icon engine: 2x supersampling, aurora mesh backgrounds, category glyphs, adaptive/mipmap outputs

### Quality Gates
- Successful Gradle/Kotlin compilation and signed release APK
- Real device run on **Genymotion only** (`127.0.0.1:6555`, device `Genymotion Phone`); Android AVD emulators are forbidden and automatically terminated
- Crash detection, text-overlap detection, starter-preview check, fake-map check
- 5–10 valid 1080×1920 screenshots
- ARION OAuth/connection verification
- Both ARION and Tapsell ad slots present
- Myket/Cafe Bazaar compliance checks (no other-store intents, no deceptive claims, no fake data)
- 100% completion only after all gates pass

### Myket Publishing Agent
- `scripts/myket-publish.mjs`: Playwright is used only for login/cookie capture; all uploads and API operations use Node `fetch` and chunked TUS
- Creates/reserves the app, uploads icon, screenshots, metadata, categories, bilingual titles/descriptions
- Retrieves the Myket billing RSA public key and creates SKUs automatically when IAP is detected
- Auto-submits for review via `can-send` + `confirm`
- Idempotent: detects in-review/published states and never creates duplicates
- Best-effort update release path for already-published apps
- Automatic handling of Myket's daily new-app creation limit

### Tapsell Key Agent
- `scripts/key-agent.mjs` with persistent session profile (`/tmp/opencode/tapsell-agent-me`) and saved state (`/tmp/opencode/tapsell-state.json`)
- Captures the valid Bearer session, creates the app, creates three zones (banner, native banner, rewarded video)
- Stores `appKey` and zone IDs in encrypted `providerSecrets`
- Injects `TAPSELL_APP_KEY` and zone IDs into `BuildConfig` for future builds/updates
- Auto-answers Myket billing questionnaires with the public key/SKUs

> Current Tapsell status: the `TapsellAdSlot("home_native")` placement and automatic key/zone injection are implemented. Full Tapsell Mediation SDK runtime integration is on the roadmap.

### Idle Upgrader
- Scans AppFactory-owned published apps while idle
- Reads reviews, ratings, and install signals; analyzes them with AI; starts update builds
- Syncs metadata and update history with an 8-hour per-app cooldown
- Retries failed pending updates after 10 minutes

### Persian Panel & Telegram Bot
- React 19 + TypeScript + Vite panel with `dark-glass` and `light` themes
- Pages: Overview, Idea Hunter, Research History, Opportunities, Build Workshop, My Apps, Auto Evolution, Keys & Requests, Telegram, Network, Resources, Settings
- Telegram bot with inline button menus, live progress messages per build/research/deploy, strict owner-ID authorization, and no secrets ever sent
- Commands: `/start`, `/help`, `/status`, `/menu`, `/idea`, `/ideas`, `/build`, `/deploy`, `/apps`, `/app`, `/requests`, `/keys`, `/evolve`, `/autopilot`, `/research`, `/pause`, `/resume`, `/stop`, `/stopall`, `/halt`, `/history`, `/network`, `/ram`, `/settings`, `/report`

### Reliability & System Protection
- OpenCode watchdog checks service health every 20 seconds and restarts it automatically when down
- Memory manager with configurable warning/critical/recovery thresholds
- Automatically stops idle Genymotion, closes the idle AI browser under memory pressure, and shuts down idle Gradle/Kotlin daemons
- Kills any forbidden Android AVD process automatically
- Proxy/network manager with fail-closed behavior and leak testing

---

## Build Speed and Daily Capacity

| Metric | Value |
|---|---|
| Time to build one complete app (planning + coding + compile + test + icon + export) | **~13–25 minutes** under healthy conditions |
| Real recorded samples | Sabk Saz: **13.3 min** · Sandnevis: **17.0 min** · Travel Map & Journal: **20.8 min** · Tamrinsaz: **21.5 min** |
| Concurrent builds | Up to **3 apps in parallel** (configurable 1–3) |
| Theoretical peak | **~6–9 apps/hour** with 3 parallel slots and no queue/model wait |
| Practical throughput on this machine (15 GB RAM, one Genymotion) | **~2–4 complete apps/hour**; about **15–30 apps per 8-hour shift**, more over 24/7 operation |
| Real bottlenecks | Serial device-test queue on Genymotion, OpenCode model latency/quota, RAM/swap pressure (auto-managed), Myket daily new-app creation limit |
| Myket new-app limit | Controlled by Myket itself; in current experience it activated after **~4–5 new apps per day**, and AppFactory automatically retries the next day |

---

## Architecture

```text
┌─────────────────────────────────────────────────────────────┐
│  Web / Tauri Panel  (React 19 + TypeScript + Vite)          │
│  http://127.0.0.1:8088  (server-side token gateway)          │
└───────────────────────┬─────────────────────────────────────┘
                        │ HTTP /api/*
┌───────────────────────▼─────────────────────────────────────┐
│  Fastify + SQLite WAL Core  (127.0.0.1:4781)                │
│  AutoPilot · Research · Build · ARION · Myket · Upgrader    │
│  Evolution · Requests/KeyAgent · Telegram · ResourceManager │
└───────┬───────────────────────────────┬─────────────────────┘
        │ HTTP (loopback + token)       │ OpenCode HTTP API
┌───────▼──────────────────┐   ┌────────▼────────────────────┐
│  Host Build Runner       │   │  OpenCode Go                │
│  127.0.0.1:4790          │   │  127.0.0.1:12483            │
│  Gradle · ADB · Genymotion│   │  deepseek-v4.1-flash        │
│  Myket/Tapsell agents    │   └─────────────────────────────┘
└───────┬──────────────────┘
        │
┌───────▼──────────────────┐
│  Android SDK / Genymotion│
│  127.0.0.1:6555          │
└──────────────────────────┘
```

| Service | Default Address | Purpose |
|---|---|---|
| Panel & gateway | `http://127.0.0.1:8088` | Persian RTL UI; API token injected server-side |
| AppFactory core | `http://127.0.0.1:4781` | Fastify + SQLite WAL backend |
| Host Build Runner | `http://127.0.0.1:4790` | Gradle, device tests, Myket/Tapsell agent orchestration |
| OpenCode service | `http://127.0.0.1:12483` | `opencode-go/deepseek-v4.1-flash` model gateway |
| Genymotion | `127.0.0.1:6555` | The only allowed test device (`Genymotion Phone`) |
| Psiphon proxy (optional) | `127.0.0.1:8081` | HTTP/SOCKS5 proxy with fail-closed behavior |

---

## Repository Structure

```text
app-factory/
├── assets/                  # AppFactory icon and official ARION banner
├── backend/                 # Node.js/TypeScript core (Fastify + SQLite)
│   ├── src/
│   │   ├── api/             # HTTP routes and control endpoints
│   │   ├── autopilot/       # Multi-arm continuous scheduler
│   │   ├── research/        # Idea hunter, sources, scoring
│   │   ├── build/           # Planning, generation, quality, export
│   │   ├── arion/           # ARION registration, OAuth, modules
│   │   ├── myket/           # Myket publishing and API client
│   │   ├── apps/            # Published-app upgrader
│   │   ├── requests/        # Key agent and questionnaire handling
│   │   ├── evolution/       # Self-evolution arm
│   │   ├── resource/        # RAM/swap monitor and thresholds (Linux + Windows)
│   │   ├── system/          # Hardware detection and adaptive agent scaling
│   │   ├── network/         # Distributed workers, tasks, scheduler, projects, sync
│   │   ├── monetization/    # Myket pricing engine and IAP plan
│   │   ├── network/         # Proxy and leak testing
│   │   ├── telegram/        # Owner-only Telegram bot
│   │   └── ...
│   └── test/                # Unit and integration tests
├── desktop/                 # React/TS/Vite panel + Tauri 2 config
├── templates/android/       # Kotlin/Compose template + arion-sdk.aar
├── scripts/
│   ├── build-runner.mjs     # Host runner (Gradle/ADB/agents)
│   ├── myket-publish.mjs    # Myket publishing agent
│   ├── key-agent.mjs        # Myket/Tapsell key agent
│   ├── app-icon.py          # Icon generation engine
│   ├── system-profile-lib.mjs  # Hardware profile helper (CLI + runner formula)
│   ├── worker-agent.mjs     # Distributed Worker Agent (register/telemetry/claim/execute)
│   ├── install-worker-windows.ps1 / start-worker-windows.ps1 / stop-worker-windows.ps1
│   ├── install-windows.ps1 / start-windows.ps1 / stop-windows.ps1
│   ├── docker.sh / start.sh / stop.sh / install.sh / doctor.sh / backup.sh
│   └── ...
├── docker/                  # Web gateway and container entrypoint
├── docs/                    # Architecture, Linux/Windows install, distributed network, ARION, Myket, Tapsell, security
├── config/                  # sample systemd user service
├── Dockerfile / docker-compose.yml
├── .env.example
├── LICENSE                  # Proprietary license
└── README.md
```

Local runtime data (outside the repository):

| Item | Path |
|---|---|
| Public config | `~/.config/appfactory/config.json` (0600) |
| Encrypted secrets | `~/.config/appfactory/secrets.json` (AES-256-GCM, 0600) |
| Runtime token | `~/.config/appfactory/runtime.json` (0600) |
| Database | `~/.local/share/appfactory/appfactory.db` (WAL) |
| Logs | `~/.local/share/appfactory/logs/` |
| Reports | `~/.local/share/appfactory/reports/` |
| Backups | `~/.local/share/appfactory/backups/` |
| Build workspaces | `~/.local/share/appfactory/workspace/` and `~/AppFactoryBuilds/` |
| Exported apps | `~/Desktop/AppFactoryApps/<app-name>/` |
| Release keystore | `~/AppFactoryBuilds/keystores/` (host only, never in container) |

---

## Requirements

- **Linux** (Ubuntu recommended) or **Windows 10/11 64-bit**
- **Node.js 22.5+** and `npm` (developed on Node 24)
- **Docker Engine** for Linux web mode (native engine recommended; Docker Desktop VM breaks host loopback) — Windows uses native mode
- **Java 21 (JDK)**, **Android SDK** (`platform-tools`, `platforms;android-36`, `build-tools;36.0.0`), and Gradle cache
- **Python 3 + Pillow + NumPy** for local icon generation and screenshot cropping
- **Genymotion** with a device named `Genymotion Phone` on `127.0.0.1:6555`, or an authorized physical Android phone via USB (Android AVDs are forbidden)
- **OpenCode CLI** (`npm install -g opencode-ai`) authenticated for `opencode-go/deepseek-v4.1-flash`
- Playwright + Chromium (`npm install -g playwright && npx playwright install chromium`) for Myket/Tapsell panel login sessions
- Optional local Psiphon proxy (recommended for fail-closed network behavior)
- Owner accounts for ARION, Myket, Tapsell, and Telegram — credentials are entered only through the encrypted panel store

---

## Quick Start

### Docker Mode (Recommended)

```bash
git clone https://github.com/amiraligrr/app-factory.git
cd app-factory
./scripts/docker.sh up
# Open http://127.0.0.1:8088
```

- `scripts/docker.sh up` builds the image if needed, starts the container with `network_mode: host`, and launches the **host Build Runner**.
- The container runs as non-root (`1000:1000`), read-only root filesystem, `cap_drop: ALL`, `no-new-privileges`, and `tmpfs`.
- The UI talks to the core through a local token-injecting gateway; the API token never enters the browser.
- Full shutdown:

```bash
./scripts/docker.sh down
# or
./scripts/stop.sh --docker
```

`down` / `stop.sh --docker` stops the container, host Build Runner, OpenCode service, and leftover Gradle/Kotlin daemons while preserving research data.

### Useful Commands

```bash
./scripts/docker.sh status     # container status and health
./scripts/docker.sh logs       # container logs
./scripts/docker.sh rebuild    # rebuild image and restart
./scripts/doctor.sh            # system and service diagnostics
./scripts/backup.sh            # backup local data
```

---

## Windows Installation

AppFactory runs natively on Windows 10/11 with PowerShell (no Docker Desktop required):

```powershell
git clone https://github.com/amiraligrr/app-factory.git
cd app-factory
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1
```

The installer automatically:

- Installs missing tools via `winget` (Git, Node.js LTS, OpenJDK 21, Python 3)
- Installs Python `pillow` + `numpy`, OpenCode CLI (`opencode-ai`), and Playwright Chromium
- Downloads and configures Android command-line tools + SDK packages into `%LOCALAPPDATA%\Android\Sdk`
- Builds the backend and web panel, detects hardware, and starts Core + Web Gateway + Host Build Runner
- Opens the panel at **http://127.0.0.1:8088**

Control it later with:

```powershell
.\scripts\start-windows.ps1   # start again
.\scripts\stop-windows.ps1    # stop all services + Gradle/OpenCode helpers
```

For manual steps, Genymotion setup, USB phone testing, Windows paths, and troubleshooting, read the full guide: **[docs/WINDOWS.md](docs/WINDOWS.md)**. For Linux, see **[docs/INSTALL.md](docs/INSTALL.md)**.

---

## Native Installation (Linux)


```bash
./scripts/install.sh --enable-service   # per-user install, no sudo, optional systemd service
./scripts/start.sh
./scripts/doctor.sh
```

`install.sh` installs only inside the user's home directory. If Rust + WebKitGTK are available it also builds the Tauri desktop app; otherwise it reports the missing desktop toolchain and leaves the Docker web UI available.

### First-Run Wizard

Ten real steps run on first launch (or from **Settings → Re-run setup wizard**):

1. Welcome and owner name
2. Machine compatibility check
3. OpenCode service connection
4. DeepSeek V4.1 Flash verification
5. Telegram bot token and numeric owner ID (explicit warning if skipped)
6. Psiphon proxy detection
7. Connectivity and fail-closed leak test
8. Memory guardrails
9. Full diagnostics
10. Launch

---

## Adaptive Hardware Scaling

AppFactory automatically sizes its build agents to the machine it runs on:

```text
agents = min(
  max(1, floor((total_RAM_MB - 3072) / 2560)),   // ~2.5 GB per build + 3 GB system reserve
  max(1, floor(CPU_threads / 2)),                 // ~2 CPU threads per build
  16                                              // hard cap
)
```

| Machine | CPU threads | RAM | Auto agents |
|---|---:|---:|---:|
| Laptop | 4 | 8 GB | 2 |
| Notebook/Desktop | 8 | 16 GB | 4 |
| Workstation | 16 | 32 GB | 8 |
| Server | 32 | 64 GB | 16 (max) |

- `autopilot.autoScale` is **on by default**; effective concurrency follows the hardware profile
- Scaling is applied together to the **AutoPilot build loop**, **persistent task queue** (`setBuildConcurrency`), **OpenCode model prompt concurrency** (`agents + 2`), and the **host Build Runner** (`POST /capacity`)
- RAM warning/critical/recovery thresholds can also be auto-tuned to the detected hardware
- **Panel:** **Overview -> Memory & Stop Control -> Apply auto-tune for this system** shows OS, CPU threads, RAM, and recommended agents, and applies recommended thresholds + concurrency
- **APIs:** `GET /api/system/profile`, `POST /api/system/autotune`
- **CLI:** `node scripts/system-profile-lib.mjs` (`--json` / `--env`)
- **Manual override:** disable Auto-scale in the panel or set `APPFACTORY_MAX_AGENTS=1..16` in the environment
- The memory guard still slows/pauses new builds if free RAM falls below warning/critical thresholds

---

## Distributed Worker Network

One central AppFactory server coordinates many independent Worker computers over authenticated HTTP/HTTPS. Each Worker runs its own Node.js, OpenCode, Android SDK, JDK and Genymotion/physical device; the central server is the authoritative store for research, ideas, projects, tasks, workers, QA reports, activity history, ARION links, Myket metadata and pricing — while source code, workspaces and APKs stay local to each Worker.

### Highlights

- **Worker identity & security:** one-time expiring enrollment tokens, hashed device tokens (`wkt_...`), token rotation, revocation, timing-safe authentication, audit logs
- **Live telemetry:** CPU %, RAM total/available, OpenCode process count + RSS, Node RSS, disk free, active tasks, current role, network health, heartbeat freshness; offline workers stay visible in the dashboard
- **Real capacity discovery:** first-run controlled OpenCode probe measures peak memory; scheduler combines measured capacity, hardware limits, available RAM and a configurable safety margin (`distributed.safetyMarginPercent`, default 15%)
- **Adaptive role scheduling:** tasks carry roles (market research, idea validation, product planning, UI/UX, Android development, QA, screenshots, monetization, publishing, maintenance) and resource classes (light/medium/heavy); the scheduler matches priority, dependencies, required role and free capacity per worker
- **Atomic task leases & recovery:** claims/leases are transactional; expired leases or disconnected workers automatically return unfinished tasks to the queue for another worker (bounded retries); projects never disappear when their original worker goes offline
- **Project pipeline:** validation → planning → Android build (OpenCode + template + local Gradle + device QA/screenshots) → monetization/pricing → ready for store; every stage records timeline events and QA checks
- **Unified history:** existing local DB research/builds/exports are automatically reconciled into central projects; each Worker pushes its existing local research history on first connection using stable IDs and idempotent sync
- **No large artifacts in central DB:** central stores metadata, screenshots references, logs, telemetry and history; workspaces/APKs remain on Workers
- **Dashboard:** dedicated Projects (list + deep detail page), Worker Network (telemetry, enrollment, rotation/revocation, history), Task Queue, Production Pipeline kanban, Monetization, Myket Publishing, ARION Integrations, Analytics and Activity History pages

### Connect a Windows Worker

```powershell
git clone https://github.com/amiraligrr/app-factory.git
cd app-factory
powershell -ExecutionPolicy Bypass -File .\scripts\install-worker-windows.ps1 `
  -CentralUrl "http://<central-server>:8088" -EnrollmentToken "enr_..." -Name "Brother-PC"
```

Or double-click `scripts\install-worker-windows.bat`. Create the one-time token in **Worker Network → Add Worker**. The installer sets up tools, registers the device (token stored only in `%USERPROFILE%\.config\appfactory\worker.json` with 0600 permissions), creates an **AppFactory Worker** logon task, and starts the agent. Stop/start manually with `scripts\stop-worker-windows.ps1` / `scripts\start-worker-windows.ps1`.

### Connect a Linux Worker

```bash
node scripts/worker-agent.mjs --central "http://<central-server>:8088" --enroll "enr_..." --name "Linux-Node"
# optional systemd user service: config/appfactory-worker.service
```

Full architecture, roles, APIs, enviroment variables, security model and recovery details: **[docs/DISTRIBUTED_NETWORK.md](docs/DISTRIBUTED_NETWORK.md)**.

---

## Configuration

`~/.config/appfactory/config.json` stores public settings; secrets are encrypted in `secrets.json` using AES-256-GCM. Environment overrides (see `.env.example`):

```bash
APPFACTORY_CONFIG_DIR=~/.config/appfactory
APPFACTORY_DATA_DIR=~/.local/share/appfactory
APPFACTORY_DB_FILE=~/.local/share/appfactory/appfactory.db
APPFACTORY_PORT=4781
APPFACTORY_WORKSPACE_DIR=~/.local/share/appfactory/workspace
APPFACTORY_OPENCODE_URL=http://127.0.0.1:12483
APPFACTORY_LOG_LEVEL=info
```

Main configuration groups:

- `autopilot`: enabled, `minScore` (default 50), `autoResearch`, `autoApprove`, `maxConcurrentBuilds` (1–16), `autoScale` (default true)
- `resources`: available-RAM warning/critical/recovery thresholds, monitoring interval, max concurrent research, idle browser shutdown
- `build`: Android SDK path, runner URL, timeout, max fix rounds
- `arion`: enabled, API base URL, auto-register, auto-schema, default category
- `myket`: deploy arm, auto-submit for review, panel base URL
- `evolution`: enabled and interval
- `telegram`: enabled, owner user ID, polling timeout
- `network`: HTTP/SOCKS5 proxy, domain policy, health checks
- `distributed`: Worker network enable, auto-scheduling, lease duration, heartbeat timeout, safety margin, enrollment token TTL

> Secrets (Myket/Tapsell sessions and passwords, ARION credentials, Telegram bot token, API token) are never written to the repository, logs, or Telegram messages.

---

## Usage

### Web Panel

- **Overview:** AutoPilot status, active builds, research state, deploy state, model health, RAM/swap usage, and the **Memory & Stop Control** modal (threshold sliders, low/balanced/high presets, free-memory now, check/restart OpenCode, full stop/start)
- **Idea Hunter / Research History / Opportunities:** start research, inspect Persian reports, approve or reject opportunities
- **Build Workshop:** live progress percentages and phases (planning, coding, compiling, testing, delivery)
- **My Apps:** icons, screenshots, APK, ARION status, Myket status/links, manual deploy
- **Auto Evolution:** self-improvement cycles
- **Keys & Requests:** Myket/Tapsell questionnaires and automatic answer status
- **Network / Resources / Settings:** proxy, memory thresholds, ARION, store panels, Telegram, theme

### Telegram Bot

Only the exact numeric owner ID is accepted in private chat. Main commands:

`/start` · `/help` · `/status` · `/menu` · `/idea` · `/ideas` · `/build` · `/deploy` · `/apps` · `/app` · `/requests` · `/keys` · `/evolve` · `/autopilot` · `/research` · `/pause` · `/resume` · `/stop` · `/stopall` · `/halt` · `/history` · `/network` · `/ram` · `/settings` · `/report`

Build/research/deploy progress updates live with percentages, and inline buttons handle approve/build/deploy/key actions.

### Control API (Examples)

All routes are token-protected (injected by the gateway in web mode):

```text
GET  /api/health
GET  /api/overview
POST /api/control/stop-all           # stop all arms, cancel active builds, free memory
POST /api/control/start              # resume all arms and enable AutoPilot
POST /api/control/free-memory        # stop Genymotion/AVD and idle Gradle daemons
POST /api/control/ensure-opencode    # check/restart OpenCode service
POST /api/myket/deploy/:buildId      # queue manual/repeat Myket deploy
GET  /api/myket/deploy/status
GET  /api/upgrader/status
POST /api/upgrader/tick
```

---

## Build Pipeline and Quality Gates

The quality engine enforces real product depth and honest store readiness: category-specific design identity, real persisted data, functional empty/loading/error states, screenshot validation that rejects splash/loading/blank/duplicate frames, ARION/Tapsell wiring checks, attribution in About/Settings, pricing justification from the pricing engine, a QA gate that blocks broken builds from publication, and bounded automatic repair attempts.

```text
Approved opportunity (or AutoPilot candidate)
  → Product planning (JSON + Persian build prompt)
  → Workspace scaffold + DESIGN_DNA + Brand
  → Full app implementation by OpenCode agent
  → Gradle compile (with fix rounds on errors)
  → Signed release APK
  → Genymotion device test + screenshots (5–10)
  → Quality gates (crash/overlap/ARION/ad slots/real map/store rules)
  → Icon generation + store metadata
  → Export to ~/Desktop/AppFactoryApps/<app>/
  → ARION registration/connection + public key injection
  → Myket deploy queue (APK/icon/screenshots/text → review)
```

Each exported app contains:

```text
~/Desktop/AppFactoryApps/<app-name>/
├── app-release.apk
├── app-icon.png
├── screenshots/01.png … (5–10)
├── STORE_DESCRIPTION.md
├── DESCRIPTION.md
├── ARION_INTEGRATION.md
├── metadata.json
└── updates.json
```

### Android App Template

- Kotlin + Jetpack Compose Material 3, Material icons extended, osmdroid, org.json, Vazirmatn font
- Two persisted themes only: `dark-glass` and `light`
- Centered, clean, RTL-friendly layout with `ThemeHeader`, `ThemeNavBar`, `ThemeActionHost`, `AppInfoHeader`, `ScreenBackground`
- Real interactive OpenStreetMap via `OsmMapView` when location/map features exist
- Required ad placements on home: `ArionAdSlot("home_native")` and `TapsellAdSlot("home_native")`
- ARION AppIntro, login, support, maintenance notice, cloud sync, analytics, and official branding

---

## Integrations

### Myket
- Persistent browser session for login/cookie capture, Node `fetch` + TUS for all uploads
- Creates/reserves app, uploads APK/icon/screenshots, categories, Persian/English metadata
- Retrieves billing RSA public key, creates SKUs, submits review automatically (`can-send` → `confirm`)
- Enforces Myket store rules (short titles, concise descriptions, no other-market intents)
- Guides: [`docs/MYKET_AGENT_GUIDE.md`](docs/MYKET_AGENT_GUIDE.md) · [`docs/STORE_RULES_MYKET_BAZAAR.md`](docs/STORE_RULES_MYKET_BAZAAR.md)

### Tapsell
- Persistent agent profile and saved session state
- Automatically creates app + 3 zones, stores keys/zones encrypted, injects into `BuildConfig`
- Guide: [`docs/TAPSELL_AGENT_GUIDE.md`](docs/TAPSELL_AGENT_GUIDE.md)

### ARION
- Automatic app registration, OAuth redirect, modules, schema, analytics, ads, cloud sync, branding
- Guide: [`docs/ARION_INTEGRATION.md`](docs/ARION_INTEGRATION.md)

---

## Memory Controls and Full Shutdown

AppFactory protects the machine with layered guards:

1. **Panel → Overview → Memory & Stop Control**
   - Live available/total RAM, swap, OpenCode usage
   - Presets: **Low** (1 build, 1900/1200 MB thresholds, 2 min browser idle), **Balanced** (2 builds, 1400/800, 5 min), **High** (3 builds, 1100/650, 10 min)
   - Manual sliders for warning/critical free-RAM thresholds, max concurrent builds, idle browser shutdown
   - **Free memory now:** stops idle Genymotion, kills forbidden AVDs, stops idle Gradle/Kotlin daemons
   - **Full stop:** pauses AutoPilot, research, active builds, queue, deploy, key agent, upgrader, and evolution
   - **Start:** resumes everything
2. **Automatic guard:**
   - Below warning threshold: only one new build starts; idle browser/emulator are released
   - Below critical threshold or swap ≥ 90%: no new builds/research; AI browser closes
   - OpenCode watchdog checks every 20 seconds and restarts the service when needed
3. **Complete host + container shutdown:**

```bash
./scripts/stop.sh --docker
# or
./scripts/docker.sh off
```

This stops the AppFactory container, host Build Runner, OpenCode service, and leftover Gradle/Kotlin daemons.

To prevent the container from auto-starting after Docker restarts:

```bash
DOCKER_HOST=unix:///var/run/docker.sock docker update --restart=no appfactory
```

> GNOME's `localsearch-3` indexer is not part of AppFactory and may consume significant RAM; you can pause it if needed with `systemctl --user stop localsearch-3.service`.

---

## Security and Sensitive Data

- No passwords, API tokens, cookies, private keys, keystores, real `.env` files, runtime databases, or account-specific reports are stored in this repository.
- Secrets live only in `~/.config/appfactory/secrets.json`, encrypted with **AES-256-GCM** (0600).
- The API token stays on local disk (`runtime.json`) and inside the server-side gateway; the browser never sees it.
- The host Build Runner binds only to `127.0.0.1` and requires the API token.
- The container runs non-root with a read-only filesystem, dropped capabilities, and `no-new-privileges`.
- Myket/Tapsell panel logins use the owner's own browser session; AppFactory does **not** bypass captchas and waits for the owner when manual verification is required.
- Generated reports (`docs/*-report.json`, `docs/*PUBLISH_REPORT.md`) and the `reports/` folder are git-ignored to prevent accidental publication of account/app data.
- Before contributing, check `git status` and run a secret scan; never commit credentials or personal data.
- Worker enrollment tokens are one-time and expiring; device tokens are stored hashed on the server and only in a 0600 local config file on the Worker; never embed tokens in installer binaries.

---

## Tests and Troubleshooting

```bash
cd backend
npm run typecheck
npm test                 # 25 unit tests
npm run test:integration # live integration against services
```

- `./scripts/doctor.sh` checks Node, OpenCode, Docker, proxy, core health, memory, and disk.
- Logs: `~/.local/share/appfactory/logs/` (`build-runner.log`, `opencode.log`) and `docker logs appfactory`.

---

## Limitations and Roadmap

- **Tapsell:** the `TapsellAdSlot("home_native")` placement, automatic key/zone injection, and panel automation are implemented; full Tapsell Mediation SDK runtime integration is in progress.
- **Myket:** new app publishing is fully API-driven and automatic; update publishing for already-published apps is best-effort. The daily new-app creation cap is handled automatically with a next-day retry.
- **Panel sessions:** Myket/Tapsell sessions may require one manual login/captcha by the owner when they expire.
- **Testing device:** only Genymotion is used; if Genymotion is unavailable, device testing is skipped and Android AVDs are never launched.
- **Model dependency:** requires OpenCode Go with `opencode-go/deepseek-v4.1-flash`.
- **Tauri desktop build:** source/config/icons are included, but building the native desktop package requires Rust and WebKitGTK on the host.
- **Windows:** native PowerShell install/start/stop scripts are included and the runner/resource manager use cross-platform paths and fallbacks; Linux is the primary continuously tested environment.

---

## Documentation

- [Installation Guide (Linux & Windows)](docs/INSTALL.md)
- [Windows Guide](docs/WINDOWS.md)
- [Distributed Worker Network](docs/DISTRIBUTED_NETWORK.md)
- [Architecture](docs/ARCHITECTURE.md)
- [ARION Integration Guide](docs/ARION_INTEGRATION.md)
- [Docker Operations](docs/DOCKER.md)
- [Security Model](docs/SECURITY.md)
- [Myket Agent Guide](docs/MYKET_AGENT_GUIDE.md)
- [Tapsell Agent Guide](docs/TAPSELL_AGENT_GUIDE.md)
- [Myket / Cafe Bazaar Store Rules](docs/STORE_RULES_MYKET_BAZAAR.md)
- [Engineering Report](docs/ENGINEERING_REPORT.md)

---

## License

**PROPRIETARY SOFTWARE LICENSE — Copyright © 2026 Amiraligrr (Amirali Granmayeh). All rights reserved.**

This repository, including AppFactory and its associated pipelines, agents, prompts, configurations, documentation, designs, branding, assets, and source code, is the exclusive proprietary property of **Amiraligrr (Amirali Granmayeh)**. Any copying, modification, distribution, sublicensing, resale, publication, or use of this software or its architecture, in whole or in part, without explicit prior written permission from the owner is strictly prohibited. The **ARION** ecosystem and the "Powered by ARION" branding also belong to Amiraligrr.

Full text: [`LICENSE`](LICENSE)

---

<div align="center">
  <a href="https://arion.amiraligrr.ir" target="_blank">
    <img src="assets/arion-banner.jpg" alt="ARION — Amiraligrr Resource & Infrastructure Operations Network" width="100%" />
  </a>
  <br/>
  <b>Powered by ARION</b>
  <br/>
  <sub>ARION (Amiraligrr Resource & Infrastructure Operations Network) — founded by Amiraligrr, for everyone, everywhere</sub>
</div>
