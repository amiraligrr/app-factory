# Docker operations

## Why the script does not just run `docker compose up`

Docker Desktop on Linux runs containers inside a VM. In that mode:

- `network_mode: host` is the VM's host, not your Ubuntu session, so `127.0.0.1:8081` inside the container is not Psiphon.
- Published ports and the UI are not directly reachable from the host unless explicitly published.

The native Docker Engine (`/var/run/docker.sock`) runs on the host and supports real host networking. `scripts/docker.sh` therefore:

1. Prefers the native engine.
2. Uses Docker Desktop only to build/reuse the image when necessary.
3. Transfers the image to the native engine (`save | load`) if it is not there yet.
4. Starts the container with `network_mode: host`, so Psiphon on `127.0.0.1:8081` and OpenCode on `127.0.0.1:12483` are reachable.
5. Serves the UI at `http://127.0.0.1:8088`.

## Security posture

- Container runs as UID 1000, not root.
- `read_only: true` root filesystem, only `/tmp` tmpfs writable.
- `cap_drop: ALL`, `no-new-privileges`.
- Backend binds `127.0.0.1:4781`; gateway binds `127.0.0.1:8088`. Neither is exposed on the LAN.
- Host config, data and OpenCode service credentials are mounted; OpenCode config is read-only.
- The web gateway removes any client-supplied token and injects the real one from `runtime.json`.
- Secrets never enter the browser.

## Volumes

| Host | Container | Mode |
|---|---|---|
| `~/.config/appfactory` | `/home/appfactory/.config/appfactory` | rw |
| `~/.local/share/appfactory` | `/home/appfactory/.local/share/appfactory` | rw |
| `~/.local/share/appfactory/workspace` | same absolute host path | rw |
| `~/.config/opencode` | `/home/appfactory/.config/opencode` | ro |

The workspace is mounted at its **host absolute path** because the OpenCode server runs on the host and session `location.directory` must exist there.

## Commands

```bash
./scripts/docker.sh up
./scripts/docker.sh status
./scripts/docker.sh logs
./scripts/docker.sh restart
./scripts/docker.sh down
./scripts/docker.sh rebuild
```

## App builds

The container cannot run Gradle/Java itself. A loopback-only host runner (`scripts/build-runner.mjs`, port 4790) uses the host JDK, Android SDK and Gradle cache. `scripts/docker.sh up` starts it automatically. Projects live in `~/AppFactoryBuilds` (mounted at the same absolute path) so OpenCode on the host can edit them. Only owner-approved app builds are allowed; the `/init` and `/build` endpoints require the runtime token and restrict workspace paths.

## Limitations in Docker mode

- No Chromium inside the container. Research uses HTTP connectors (Hacker News, Stack Exchange, GitHub, Bing, Marginalia, Myket, Cafe Bazaar, Google Play). Browser-only attempts are logged quietly and do not fail the cycle. Native mode provides the Chromium CDP browser.
- `pid: host` is enabled for resource monitoring; this lets the core count host OpenCode/browser processes. It does not grant process-control capabilities.
- Tauri desktop packaging is a separate native artifact; Docker serves the same React application through the gateway.

## Browser UI performance note

Chromium is used only for the Docker web preview and screenshots. A fresh headless Chromium session measured ~1.1 GB RSS for 11 processes. The target desktop build uses the system WebKitGTK WebView instead, which is substantially lighter. The core + gateway container itself measured ~75 MB RSS.
