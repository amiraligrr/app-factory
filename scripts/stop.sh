#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MODE="${1:-native}"

if [[ "$MODE" == "--docker" || "$MODE" == "docker" ]]; then
  DOCKER_HOST="${DOCKER_HOST:-unix:///var/run/docker.sock}" "$ROOT/scripts/docker.sh" down
  exit 0
fi

if command -v docker >/dev/null; then
  if docker inspect appfactory >/dev/null 2>&1; then
    STATE="$(docker inspect -f '{{.State.Running}}' appfactory 2>/dev/null || true)"
    if [[ "$STATE" == "true" ]]; then
      echo "AppFactory is running in Docker. Stop it with: $0 --docker"
      exit 0
    fi
  fi
fi

RUNTIME="$HOME/.config/appfactory/runtime.json"
PID=""
if [[ -f "$RUNTIME" ]]; then PID="$(node -e "try{console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).pid||'')}catch{}" "$RUNTIME" 2>/dev/null || true)"; fi
if [[ -n "$PID" ]] && kill -0 "$PID" 2>/dev/null; then
  CMD="$(tr '\0' ' ' < "/proc/$PID/cmdline" 2>/dev/null || true)"
  if [[ "$CMD" == *"appfactory"* || "$CMD" == *"backend/dist/index.js"* || "$CMD" == *"src/index.ts"* ]]; then
    kill "$PID"
    echo "Stopped AppFactory core (pid $PID)."
  else
    echo "Refusing to kill pid $PID: it does not look like AppFactory." >&2
  fi
else
  echo "No running AppFactory core found."
fi
