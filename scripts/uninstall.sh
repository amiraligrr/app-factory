#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PURGE=0
[[ "${1:-}" == "--purge" ]] && PURGE=1

echo "Stopping AppFactory…"
systemctl --user disable --now appfactory.service 2>/dev/null || true
rm -f "$HOME/.config/systemd/user/appfactory.service"
systemctl --user daemon-reload 2>/dev/null || true

if command -v docker >/dev/null && docker inspect appfactory >/dev/null 2>&1; then
  docker stop appfactory >/dev/null 2>&1 || true
  docker rm appfactory >/dev/null 2>&1 || true
fi

RUNTIME="$HOME/.config/appfactory/runtime.json"
if [[ -f "$RUNTIME" ]]; then
  PID="$(node -e "try{console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).pid||'')}catch{}" "$RUNTIME" 2>/dev/null || true)"
  if [[ -n "$PID" ]] && kill -0 "$PID" 2>/dev/null; then
    CMD="$(tr '\0' ' ' < "/proc/$PID/cmdline" 2>/dev/null || true)"
    if [[ "$CMD" == *"appfactory"* || "$CMD" == *"backend/dist/index.js"* ]]; then kill "$PID" 2>/dev/null || true; fi
  fi
fi

rm -f "$HOME/.local/bin/appfactory" "$HOME/.local/bin/appfactory-core"
rm -rf "$HOME/.local/share/appfactory/app"
echo "Application files removed."

if [[ "$PURGE" -eq 1 ]]; then
  echo "Purging research data, reports, backups and encrypted config…"
  rm -rf "$HOME/.local/share/appfactory" "$HOME/.config/appfactory"
  echo "Purged. OpenCode and Psiphon were not touched."
else
  echo "Research data preserved at ~/.local/share/appfactory"
  echo "Config preserved at ~/.config/appfactory"
  echo "Use --purge to remove them."
fi
