#!/usr/bin/env bash
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUNTIME="$HOME/.config/appfactory/runtime.json"
PASS=0; WARN=0; FAIL=0

ok() { PASS=$((PASS+1)); printf '\033[1;32m  PASS\033[0m %s\n' "$*"; }
warn() { WARN=$((WARN+1)); printf '\033[1;33m  WARN\033[0m %s\n' "$*"; }
bad() { FAIL=$((FAIL+1)); printf '\033[1;31m  FAIL\033[0m %s\n' "$*"; }
title() { printf '\n\033[1;35m%s\033[0m\n' "$*"; }

title "AppFactory doctor"
echo "Host: $(hostname) · $(uname -srm)"
echo "Node: $(node -v 2>/dev/null || echo missing)"
echo "Memory: $(free -h | awk '/^Mem:/ {print $7" available of "$2}') · Swap: $(free -h | awk '/^Swap:/ {print $3" used of "$2}')"
echo "Disk: $(df -h "$HOME" | awk 'NR==2 {print $4" free ("$5" used)"}')"

title "Dependencies"
if node -e 'process.exit(Number(process.versions.node.split(".")[0])>=22?0:1)' 2>/dev/null; then ok "Node.js 22+"; else bad "Node.js 22+ required"; fi
if command -v opencode >/dev/null; then ok "OpenCode CLI: $(opencode --version 2>/dev/null | tail -1)"; else warn "OpenCode CLI not found"; fi
if [[ -x /snap/bin/chromium || -x /usr/bin/chromium || -x /usr/bin/chromium-browser || -x /usr/bin/google-chrome ]]; then ok "Chromium-based browser available"; else warn "No Chromium browser; browser research disabled"; fi
if command -v docker >/dev/null; then ok "Docker available ($(docker --version | cut -d' ' -f3 | tr -d ,))"; else warn "Docker not installed (not required for native core)"; fi

title "Network"
if ss -ltn 2>/dev/null | grep -qE '127\.0\.0\.1:(8081|1081|8118|9050)'; then ok "Local proxy port is listening"; else warn "No common local proxy port listening"; fi
if pgrep -f 'psiphon-tunnel-core|psiphon\.config' >/dev/null 2>&1; then ok "Psiphon process detected (configuration untouched)"; else warn "Psiphon process not detected"; fi

title "Core"
if curl -fsS --max-time 3 http://127.0.0.1:4781/api/health >/dev/null 2>&1; then
  ok "Core health endpoint responds on 127.0.0.1:4781"
  TOKEN="$(node -e "try{console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).token||'')}catch{}" "$RUNTIME" 2>/dev/null || true)"
  if [[ -n "$TOKEN" ]]; then
    DIAG="$(curl -fsS --max-time 90 -H "x-appfactory-token: $TOKEN" 'http://127.0.0.1:4781/api/diagnostics?quick=1' 2>/dev/null || true)"
    if [[ -n "$DIAG" ]]; then
      echo "$DIAG" > /tmp/appfactory-doctor.json
      node -e '
        const fs=require("fs"); const d=JSON.parse(fs.readFileSync("/tmp/appfactory-doctor.json","utf8"));
        for (const c of d.checks) console.log(`  ${c.status==="pass"?"PASS":c.status==="warn"?"WARN":"FAIL"} ${c.label}: ${c.detail}`);
        console.log(`\n  Machine report: ${d.writtenTo}`);
        console.log(`  Summary: ${d.summary.pass} pass, ${d.summary.warn} warn, ${d.summary.fail} fail`);
      '
      cp "$HOME/.local/share/appfactory/machine-report.json" "$ROOT/machine-report.json" 2>/dev/null || true
      cp "$HOME/.local/share/appfactory/machine-report.json" "$ROOT/reports/machine-report.json" 2>/dev/null || true
    else
      bad "Diagnostics endpoint failed"
    fi
  else
    warn "Runtime token missing; start the core once"
  fi
else
  bad "Core is not running on 127.0.0.1:4781"
  echo "  Start it with ./scripts/start.sh (native) or ./scripts/docker.sh up (Docker)."
fi

printf '\nSummary: %d pass, %d warn, %d fail\n' "$PASS" "$WARN" "$FAIL"
[[ "$FAIL" -eq 0 ]]
