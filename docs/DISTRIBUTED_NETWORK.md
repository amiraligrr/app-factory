# AppFactory Distributed Worker Network

AppFactory can run as **one autonomous production network across multiple computers**. One machine runs the central AppFactory server (dashboard, database, scheduler, agent APIs) and any number of Windows, Linux, or macOS machines join as **Worker Nodes** with their own CPU, RAM, OpenCode installation, Android SDK, and build tools.

## Architecture

```text
                      ┌────────────────────────────────────────────┐
                      │      Central AppFactory Server             │
                      │  Dashboard · SQLite · Project Store        │
                      │  Adaptive Scheduler · Worker Registry      │
                      │  Task Queue · Telemetry · Audit · QA       │
                      └───────────┬───────────────┬────────────────┘
                    HTTPS/HTTP    │               │    HTTPS/HTTP
                  x-worker-token  │               │  x-worker-token
              ┌───────────────────┘               └───────────────────┐
     ┌────────▼─────────┐   ┌──────────────▼──────┐   ┌──────────────▼──────┐
     │ Worker A (PC)    │   │ Worker B (Laptop)   │   │ Worker C (Server)   │
     │ OpenCode + SDK   │   │ OpenCode + SDK      │   │ OpenCode + SDK      │
     │ Local Genymotion │   │ Local Genymotion    │   │ Local Genymotion    │
     └──────────────────┘   └─────────────────────┘   └─────────────────────┘
```

- **Central server is authoritative** for research, ideas, projects, tasks, worker registry, events, QA reports, pricing/monetization, ARION and Myket metadata.
- **Workers keep source code, Gradle workspaces, APKs, and screenshots locally.** Only metadata/logs/results and references are uploaded to the central store.
- All records use stable IDs and idempotent upserts so restarts, retries, and duplicate syncs never create duplicate projects or ARION apps.
- The central database is automatically backed up before the first distributed-network schema migration (`~/.local/share/appfactory/backups/appfactory-pre-network-*.db`).
- Existing local research/build/export data is reconciled into the central project store automatically on startup; each worker also pushes its local research history to the central server on first connection.

## Worker roles

Workers are not tied to fixed roles: each worker advertises capabilities and the scheduler assigns any eligible role within available resources.

| Role | Resource class | Description |
|---|---|---|
| `market_research` | light | Market/web research and fresh idea discovery with OpenCode |
| `idea_discovery` | light | Candidate idea generation |
| `idea_validation` | light | Evaluate, improve, differentiate and score an idea |
| `product_planning` | medium | Produce product plan, design DNA, screens, features, pricing hints |
| `ui_ux_design` | medium | Category-specific visual identity specification |
| `android_development` | heavy | Build the complete Android Kotlin/Compose app, test it and report QA |
| `backend_development` | medium | Backend/service code tasks |
| `content_generation` | light | Store copy, descriptions, content |
| `qa_testing` | medium | Quality gates and test reports |
| `screenshot_generation` | heavy | Real device screenshots via Genymotion/UBS phone |
| `monetization_setup` | light | Pricing/IAP/ad configuration using the pricing engine |
| `store_publishing` | medium | Store submission task (requires worker publishing config) |
| `maintenance` | light | Continuous improvement/maintenance tasks |

## Capacity detection & adaptive scheduling

Each worker runs a controlled **OpenCode capacity probe** on first startup (a real lightweight OpenCode call while measuring peak RSS), then reports continuous telemetry every ~6 seconds:

- CPU %, total/available RAM, swap
- OpenCode process count and RSS (total + per session)
- Node.js agent RSS
- Active tasks, disk free space, load average, network/health
- Tested maximum concurrent OpenCode capacity and measured RAM per session

The central scheduler computes capacity with a configurable safety margin (default 15%):

```text
maxBuilds = hardware_recommended_agents (CPU threads / 2 and RAM budget, cap 16)
maxOpenCode = measured/estimated safe concurrent sessions
heavy task  -> requires free RAM ≥ heavyRequiresMb, heavy slots < maxBuilds, CPU < 94%
medium task -> requires free RAM ≥ ~1.6× light threshold
light task  -> requires free RAM ≥ light threshold; multiple research tasks can run in parallel
```

The scheduler picks the highest-priority eligible task whose dependencies are done, whose required role is supported, and whose resource class fits the worker's current live capacity. Priority, resource fit, and history drive placement—not round-robin.

### Task lifecycle

1. Central scheduler creates queued tasks (idempotency key prevents duplicates; dependencies supported).
2. Worker polls `POST /api/worker/:id/claim`; server atomically claims a task, sets `lease_until`, `worker_id`, and `attempts`.
3. Worker sends progress updates (each update renews the lease).
4. On completion the worker posts results; central applies them to the project, creates the next pipeline stage (validation → planning → development → monetization → store), and records events/QA.
5. If a worker disconnects or a lease expires, the task is requeued for another worker (up to `max_attempts`), then marked failed with a project event. Workers are kept in the dashboard as offline — never silently disappeared.
6. Failed development/QA tasks mark the project `needs_repair`; the scheduler creates bounded automatic repair attempts.

## Security

- **Enrollment tokens**: generated from Dashboard → Worker Network; one-time, expiring (default 24h), stored hashed; never reused.
- **Device tokens**: generated on registration (`wkt_...`), returned once, stored only as SHA-256 hash on server, saved in `~/.config/appfactory/worker.json` with mode `0600` on the worker.
- **Token rotation**: `POST /api/network/workers/:id/rotate-token`.
- **Revocation**: `POST /api/network/workers/:id/revoke` blocks the token immediately and recovers/reassigns its in-flight tasks.
- All worker endpoints are validated per-request with timing-safe hash comparison; dashboard endpoints stay protected by the owner API token.
- Credentials/secrets are never embedded in the worker installer/config; worker tokens are never logged.
- For public internet deployment, terminate TLS with a reverse proxy (Caddy/Nginx) in front of the web gateway; TCP `8443`/`443` only. For LAN use, point workers to `http://<central-ip>:8088`.

## APIs

### Worker-facing (prefix `/api/worker`, no owner token; worker/enrollment auth)

```text
POST /api/worker/register
POST /api/worker/:id/heartbeat
POST /api/worker/:id/claim
POST /api/worker/:id/tasks/:taskId/progress
POST /api/worker/:id/tasks/:taskId/complete
POST /api/worker/:id/tasks/:taskId/fail
POST /api/worker/:id/sync
```

### Owner-facing (owner token required)

```text
GET    /api/network/overview
GET    /api/network/workers
GET    /api/network/workers/:id
PATCH  /api/network/workers/:id            { name, roles, maxAgents }
POST   /api/network/workers/:id/rotate-token
POST   /api/network/workers/:id/revoke
DELETE /api/network/workers/:id
GET    /api/network/enrollment
POST   /api/network/enrollment             { label, ttlHours }
DELETE /api/network/enrollment/:id
GET    /api/network/tasks?status=&role=&workerId=&projectId=
POST   /api/network/tasks
POST   /api/network/tasks/:id/cancel
POST   /api/network/dispatch               { candidateId }
POST   /api/network/scheduler/tick
POST   /api/network/migrate
GET    /api/projects?status=&search=&limit=&offset=
GET    /api/projects/:id
POST   /api/projects
PATCH  /api/projects/:id
GET    /api/analytics
GET    /api/activity?limit=
POST   /api/pricing/estimate
```

## Connecting a Worker — Windows

1. Make sure the central server is reachable from the worker PC (e.g. `http://192.168.1.20:8088` or `https://factory.example.com`).
2. On the central dashboard open **Worker Network → Add Worker**, choose Windows, create a one-time enrollment token and copy the command.
3. On the Windows PC:

```powershell
git clone https://github.com/amiraligrr/app-factory.git
cd app-factory
powershell -ExecutionPolicy Bypass -File .\scripts\install-worker-windows.ps1 `
  -CentralUrl "http://192.168.1.20:8088" -EnrollmentToken "enr_..." -Name "Ali-PC"
```

Or double-click `scripts\install-worker-windows.bat` and answer the prompts.

The installer:

- Installs prerequisites (Node 22+, JDK 21, Android SDK, Python/Pillow/NumPy, OpenCode CLI, Playwright Chromium) using the same flow as `install-windows.ps1`
- Registers the computer and stores the device token only in `%USERPROFILE%\.config\appfactory\worker.json`
- Creates the **AppFactory Worker** logon scheduled task and starts the agent in the background
- Logs to `%USERPROFILE%\.local\share\appfactory\logs\worker-windows.log`

Control manually:

```powershell
.\scripts\start-worker-windows.ps1
.\scripts\stop-worker-windows.ps1
```

Genymotion Desktop with a device named `Genymotion Phone`, or a USB-connected authorized Android phone, is required for real device testing/screenshots on that worker.

## Connecting a Worker — Linux

```bash
git clone https://github.com/amiraligrr/app-factory.git
cd app-factory
./scripts/install.sh --skip-desktop --enable-service   # or install prerequisites manually
node scripts/worker-agent.mjs --central "http://192.168.1.20:8088" --enroll "enr_..." --name "Linux-Node"
```

After the first registration the worker config is stored at `~/.config/appfactory/worker.json` (0600). To run it as a systemd user service, copy `config/appfactory-worker.service`, replace `@APP_HOME@` / `@NODE@`, and enable it:

```bash
mkdir -p ~/.config/systemd/user
sed -e "s|@APP_HOME@|$PWD|g" -e "s|@NODE@|$(command -v node)|g" config/appfactory-worker.service > ~/.config/systemd/user/appfactory-worker.service
systemctl --user daemon-reload
systemctl --user enable --now appfactory-worker
```

## Environment variables

| Variable | Purpose |
|---|---|
| `APPFACTORY_WORKER_MODEL` | OpenCode model (default `opencode-go/deepseek-v4.1-flash#low`) |
| `APPFACTORY_OPENCODE_BIN` | Override `opencode` executable |
| `APPFACTORY_ANDROID_SDK` | Android SDK path for local builds |
| `APPFACTORY_GENYMOTION_DEVICE` / `APPFACTORY_GENYMOTION_SERIAL` | Genymotion device/serial (defaults `Genymotion Phone`, `127.0.0.1:6555`) |
| `APPFACTORY_WORKER_ROLES` | Comma-separated advertised roles (default all) |
| `APPFACTORY_WORKER_NO_PROBE=1` | Skip the startup capacity probe |
| `APPFACTORY_WORKER_MAX_FIX` | Max automatic build/test repair rounds per build (default 2) |
| `APPFACTORY_BUILDS_DIR` / `APPFACTORY_EXPORTS_DIR` | Local workspace/export folders |
| `APPFACTORY_WORKER_SYNC=0` | Disable initial legacy local DB history sync |
| `APPFACTORY_TMP_DIR` | Temp folder for Myket/Tapsell browser profiles (default `/tmp/opencode` on Linux, `%TEMP%\opencode` on Windows) |

Central configuration (`distributed` section in config):

```json
{
  "distributed": {
    "enabled": true,
    "autoSchedule": true,
    "leaseMs": 1800000,
    "heartbeatTimeoutMs": 75000,
    "safetyMarginPercent": 15,
    "enrollmentTokenTtlHours": 24
  }
}
```

## Reliability & recovery test coverage

`backend/test/network.test.ts` verifies:

- Enrollment token one-time use, worker registration, token hashing/auth, heartbeat, capacity computation
- Role-matching adaptive task claims, idempotent task creation, progress/complete, project pipeline advancement, pricing generation
- Worker timeout/offline detection, lease expiry and task reassignment back to the queue
- Token rotation and revocation, idempotent batch sync from workers
- Pricing tier engine and premium product generation

For an end-to-end multi-worker test: start central on one machine, enroll two workers (one can be a local worker pointing at `127.0.0.1:8088`), create tasks or let AutoPilot seed ideation, stop one worker mid-task, and confirm the task is recovered and completed by the other worker while the offline worker remains visible in the dashboard.


## Hosted PHP/MySQL Central (shared hosting fallback)

When a Node.js/Docker host is not available, the deploy/hosting-php/ folder provides a functional PHP 8 + MySQL central node for shared cPanel/CloudLinux hosting:

- Owner login page with session cookie authentication
- Built React dashboard served from the hosting docroot
- Worker registration/heartbeat/claim/progress/complete/fail/sync/artifact endpoints
- Adaptive scheduler with offline/lease recovery, role/capacity matching, research/idea/planning/Android-build pipeline, project/QA/pricing/event storage, analytics and activity
- MySQL schema auto-created on first request; no credentials are stored in Git (see config.example.php)

Deployment steps: deploy/hosting-php/README.md.

Limitations on PHP-only shared hosting: it cannot execute the Android SDK, OpenCode, Playwright/Myket/Tapsell browser agents, or Node Fastify agents. Android build execution runs on Workers; Myket automatic publishing and ARION registration require the Node central or Worker-side tooling. The PHP central still coordinates the distributed network, stores projects/tasks/QA/pricing/events, and serves the full dashboard.
