#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="${1:-auto}"

start_build_runner() {
  mkdir -p "$HOME/AppFactoryBuilds" "$HOME/.local/share/appfactory/logs"
  if ! curl -fsS --max-time 2 http://127.0.0.1:4790/health >/dev/null 2>&1; then
    nohup node "$ROOT/scripts/build-runner.mjs" >> "$HOME/.local/share/appfactory/logs/build-runner.log" 2>&1 &
    sleep 1
  fi
}

if [[ "$MODE" == "--docker" || "$MODE" == "docker" ]]; then
  exec "$ROOT/scripts/docker.sh" up
fi

if curl -fsS --max-time 2 http://127.0.0.1:4781/api/health >/dev/null 2>&1; then
  echo "AppFactory core is already running."
else
  APP_HOME="${APPFACTORY_APP_DIR:-$HOME/.local/share/appfactory/app}"
  if [[ -f "$APP_HOME/backend/dist/index.js" ]]; then BACKEND_DIR="$APP_HOME/backend"; else BACKEND_DIR="$ROOT/backend"; fi
  if [[ ! -f "$BACKEND_DIR/dist/index.js" ]]; then
    echo "Backend build not found; building…"
    (cd "$ROOT/backend" && npm run build)
  fi
  mkdir -p "$HOME/.local/share/appfactory/logs"
  cd "$BACKEND_DIR"
  nohup node dist/index.js >> "$HOME/.local/share/appfactory/logs/core.out" 2>&1 &
  echo "Core starting (pid $!)."
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 1 http://127.0.0.1:4781/api/health >/dev/null 2>&1; then break; fi
    sleep 1
  done
fi

start_build_runner

if [[ -x "$HOME/.local/bin/appfactory" && -n "${DISPLAY:-}${WAYLAND_DISPLAY:-}" ]]; then
  nohup "$HOME/.local/bin/appfactory" >/dev/null 2>&1 &
  echo "Desktop application launched."
else
  echo "Desktop binary is not installed. Start the Docker web UI with:"
  echo "  $ROOT/scripts/docker.sh up"
  echo "Then open http://127.0.0.1:8088"
fi
