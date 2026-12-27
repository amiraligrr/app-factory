#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
ACTION="${1:-up}"
COMPOSE_FILE="$ROOT/docker-compose.yml"

# Prefer the native Docker Engine: it supports host networking and loopback
# access to the host's Psiphon/OpenCode services. Docker Desktop on Linux runs
# containers inside a VM, where 127.0.0.1 is not the user's loopback.
NATIVE_HOST="unix:///var/run/docker.sock"
DESKTOP_HOST="unix://${HOME}/.docker/desktop/docker.sock"
if [[ -n "${APPFACTORY_DOCKER_HOST:-}" ]]; then
  HOST_URI="$APPFACTORY_DOCKER_HOST"
elif docker -H "$NATIVE_HOST" info >/dev/null 2>&1; then
  HOST_URI="$NATIVE_HOST"
elif docker -H "$DESKTOP_HOST" info >/dev/null 2>&1; then
  HOST_URI="$DESKTOP_HOST"
else
  echo "No usable Docker Engine found." >&2
  exit 1
fi
DOCKER=(docker -H "$HOST_URI")
COMPOSE=("${DOCKER[@]}" compose -f "$COMPOSE_FILE")

port_busy() {
  ss -ltn "sport = :$1" 2>/dev/null | grep -q LISTEN
}

ensure_build_runner() {
  mkdir -p "$HOME/AppFactoryBuilds" "$HOME/.local/share/appfactory/logs"
  if ! curl -fsS --max-time 2 http://127.0.0.1:4790/health >/dev/null 2>&1; then
    echo "Starting host Android build runner…"
    nohup node "$ROOT/scripts/build-runner.mjs" >> "$HOME/.local/share/appfactory/logs/build-runner.log" 2>&1 &
    sleep 2
  fi
}

wait_health() {
  echo -n "Waiting for AppFactory web UI"
  for _ in $(seq 1 60); do
    if curl -fsS --max-time 2 http://127.0.0.1:8088/-/health >/dev/null 2>&1; then
      echo
      echo "AppFactory is running: http://127.0.0.1:8088"
      return 0
    fi
    echo -n "."
    sleep 2
  done
  echo
  echo "Container started but the UI is not healthy. Logs: ./scripts/docker.sh logs" >&2
  return 1
}

ensure_image() {
  if "${DOCKER[@]}" image inspect appfactory:local >/dev/null 2>&1; then return 0; fi
  echo "Image not present in the selected Docker Engine."
  if docker -H "$DESKTOP_HOST" image inspect appfactory:local >/dev/null 2>&1; then
    echo "Transferring appfactory:local from Docker Desktop…"
    docker -H "$DESKTOP_HOST" save appfactory:local | "${DOCKER[@]}" load >/dev/null
    return 0
  fi
  echo "Building image on Docker Desktop (which has the base Node image)…"
  docker -H "$DESKTOP_HOST" compose -f "$COMPOSE_FILE" build
  echo "Transferring built image…"
  docker -H "$DESKTOP_HOST" save appfactory:local | "${DOCKER[@]}" load >/dev/null
}

stop_host_runtime() {
  # Stop the host build runner started by AppFactory.
  local pids
  pids="$(ps -eo pid=,comm=,args= 2>/dev/null | awk '$2 == "node" && /scripts\/build-runner\.mjs/ {print $1}')"
  if [[ -n "$pids" ]]; then kill $pids 2>/dev/null || true; echo "Stopped host build runner."; fi
  # Stop AppFactory's OpenCode service (port from ~/.config/opencode/service.json, default 12483).
  local oc_port="12483"
  if [[ -f "$HOME/.config/opencode/service.json" ]]; then
    oc_port="$(node -e "try{console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).port||12483)}catch{console.log(12483)}" "$HOME/.config/opencode/service.json" 2>/dev/null || echo 12483)"
  fi
  local oc_pid
  oc_pid="$(ss -ltnpH "sport = :$oc_port" 2>/dev/null | grep -o 'pid=[0-9]*' | head -1 | cut -d= -f2 || true)"
  if [[ -n "${oc_pid:-}" ]]; then
    local oc_parent
    oc_parent="$(ps -o ppid= -p "$oc_pid" 2>/dev/null | tr -d ' ' || true)"
    kill "$oc_pid" 2>/dev/null || true
    if [[ -n "${oc_parent:-}" && "$(ps -o comm= -p "$oc_parent" 2>/dev/null | tr -d ' ')" == "opencode" ]]; then kill "$oc_parent" 2>/dev/null || true; fi
    echo "Stopped OpenCode service (port $oc_port)."
  fi
  # Stop idle Gradle/Kotlin daemons left over from builds.
  local gpid
  for gpid in $(ps -eo pid=,args= 2>/dev/null | awk '/[o]rg\.gradle\.launcher\.daemon\.bootstrap\.GradleDaemon|[K]otlinCompileDaemon/ {print $1}'); do
    kill "$gpid" 2>/dev/null || true
  done
}

case "$ACTION" in
  up)
    mkdir -p "$HOME/.config/appfactory" "$HOME/.local/share/appfactory" "$HOME/AppFactoryBuilds"
    ensure_build_runner
    if port_busy 4781; then
      echo "Port 4781 is already in use. Stop the native core first: ./scripts/stop.sh" >&2
      exit 1
    fi
    if port_busy 8088; then
      echo "Port 8088 is already in use. Stop the existing web gateway first." >&2
      exit 1
    fi
    ensure_image
    "${COMPOSE[@]}" up -d --no-build
    wait_health
    ;;
  down|off)
    "${COMPOSE[@]}" down 2>/dev/null || true
    docker -H "$DESKTOP_HOST" rm -f appfactory >/dev/null 2>&1 || true
    stop_host_runtime
    echo "AppFactory fully stopped (container, runner, OpenCode service, Gradle daemons). Research data was preserved."
    ;;
  restart)
    "${COMPOSE[@]}" restart
    wait_health
    ;;
  logs)
    "${COMPOSE[@]}" logs -f --tail=120
    ;;
  status)
    "${COMPOSE[@]}" ps
    echo
    curl -fsS http://127.0.0.1:8088/-/health || true
    echo
    ;;
  rebuild)
    if [[ "$HOST_URI" == "$NATIVE_HOST" ]]; then
      docker -H "$DESKTOP_HOST" compose -f "$COMPOSE_FILE" build
      docker -H "$DESKTOP_HOST" save appfactory:local | "${DOCKER[@]}" load >/dev/null
    else
      "${COMPOSE[@]}" build
    fi
    "${COMPOSE[@]}" up -d --no-build
    wait_health
    ;;
  *)
    echo "Usage: $0 {up|down|off|restart|logs|status|rebuild}"
    exit 1
    ;;
esac
