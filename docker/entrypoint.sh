#!/bin/sh
set -eu
mkdir -p "$HOME/.config/appfactory" "$HOME/.local/share/appfactory"
echo "[appfactory] starting core"
node /app/backend/dist/index.js &
CORE=$!
echo "[appfactory] starting web gateway"
node /app/web-server.mjs &
WEB=$!
cleanup() {
  kill "$CORE" "$WEB" 2>/dev/null || true
}
trap cleanup INT TERM
while kill -0 "$CORE" 2>/dev/null && kill -0 "$WEB" 2>/dev/null; do
  sleep 2
done
cleanup
wait 2>/dev/null || true
