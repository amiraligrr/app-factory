# AppFactory AI — Hosted PHP/MySQL Central Node

For shared cPanel/CloudLinux hosting where Node.js/Docker is not available, this folder deploys a **functional PHP 8 + MySQL central server** for the AppFactory distributed network:

- Owner login page (defaults to the owner user configured in `config.php`; cookie session)
- Built React dashboard (`app.html` + `assets/` from `VITE_APPFACTORY_WEB=1 npm run build` in `desktop/`)
- MySQL schema auto-creation with tables for workers, enrollment tokens, telemetry, tasks, projects, events, QA, sync log, candidates and sessions
- Worker protocol endpoints (`/api/worker/register|heartbeat|claim|progress|complete|fail|sync|artifact`)
- Adaptive scheduler: offline/lease recovery, role- and capacity-aware task claims, research → validation → planning → Android development → monetization pipeline
- Owner APIs used by the dashboard: overview, network overview, workers, enrollment tokens, task queue, projects + assets, analytics, activity, pricing estimator, config, resource controls
- Artifact relay storage for worker-uploaded icons/screenshots/APKs (`relay/` directory; served via authenticated owner API)

## Deploy via FTP

1. Build the web panel in web-gateway mode:
   ```bash
   cd desktop && VITE_APPFACTORY_WEB=1 npm run build
   ```
2. Upload `api.php`, `lib.php`, `login.php`, `logout.php`, `index.php`, `.htaccess` to the subdomain docroot.
3. Copy `desktop/dist/index.html` to `app.html`, and upload `desktop/dist/assets/` plus `desktop/public/appfactory-icon.png` and `arion-banner.jpg`.
4. Copy `config.example.php` to `config.php` on the server, fill in MySQL credentials and owner username/password, and protect it (`chmod 600`).
5. Ensure the docroot is writable for the relay directory (`relay/` is created automatically by PHP; or pre-create it with 755).
6. Verify:
   - `https://<subdomain>/login.php` → sign in
   - `https://<subdomain>/api/health` → `{ "ok": true, ... }`
   - In the dashboard: **Worker Network → Add Worker**, copy the one-time command with `-CentralUrl "https://<subdomain>"` and run it on each Windows/Linux Worker.

> Notes:
> - Shared PHP hosting cannot run the Android SDK, OpenCode, Playwright or Myket/Tapsell browser agents, so **local Android build execution runs on Workers**; Myket publishing/ARION registration agents require the Node central or Worker-side tooling (this PHP node stores project/QA/pricing/network metadata and schedules production).
> - Never commit `config.php` or credentials; it is ignored by `.gitignore`.


## Local Node -> Hosted Panel Sync (results transfer)

The local Node.js AppFactory automatically pushes its results (projects, ideas, research sessions, network tasks, workers, events, QA reports) to this hosted shared panel using backend/src/network/central-sync.ts:

1. Add a long random sync_key to the hosted config.php (see config.example.php).
2. On the local Node machine create ~/.config/appfactory/central-sync.json:
   { "url": "https://your-subdomain", "syncKey": "same-long-random-key" }
   (or set APPFACTORY_CENTRAL_URL + APPFACTORY_CENTRAL_SYNC_KEY).
3. Restart the local Node core. It pushes a snapshot on startup, every 25 seconds and shortly after build/deploy/task events.
4. The hosted panel shows synced projects/ideas/activity from local-node; remote Workers registered directly on the hosted panel still execute tasks there. The hosted scheduler only manages projects it created itself (source_node_id = 'network') and never duplicates local Node work.

Test/sync manually: POST /api/central/sync (owner API on local Node) and POST /api/central/ingest on the hosted server (header x-sync-key). No credentials are stored in Git.
