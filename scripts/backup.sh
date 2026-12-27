#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA="$HOME/.local/share/appfactory"
RUNTIME="$HOME/.config/appfactory/runtime.json"
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$DATA/backups"

if curl -fsS --max-time 3 http://127.0.0.1:4781/api/health >/dev/null 2>&1; then
  TOKEN="$(node -e "try{console.log(JSON.parse(require('fs').readFileSync(process.argv[1],'utf8')).token||'')}catch{}" "$RUNTIME")"
  if [[ -n "$TOKEN" ]]; then
    RESULT="$(curl -fsS --max-time 120 -X POST -H "x-appfactory-token: $TOKEN" http://127.0.0.1:4781/api/backup)"
    echo "$RESULT" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const r=JSON.parse(s);console.log(`Backup created: ${r.database} (${(r.bytes/1024/1024).toFixed(1)} MB)`)})'
    cp "$HOME/.config/appfactory/config.json" "$DATA/backups/config-$STAMP.json" 2>/dev/null || true
    echo "Public config copied (secrets excluded)."
    exit 0
  fi
fi

TARGET="$DATA/backups/appfactory-$STAMP.db"
node --input-type=module - "$DATA/appfactory.db" "$TARGET" <<'EOF'
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
const [source, target] = process.argv.slice(2);
if (!fs.existsSync(source)) { console.error('Database not found:', source); process.exit(1); }
const db = new DatabaseSync(source);
db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
db.close();
console.log(`Backup created: ${target}`);
EOF
cp "$HOME/.config/appfactory/config.json" "$DATA/backups/config-$STAMP.json" 2>/dev/null || true
echo "Public config copied (secrets excluded)."
