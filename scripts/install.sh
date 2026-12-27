#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP_HOME="${APPFACTORY_APP_DIR:-$HOME/.local/share/appfactory/app}"
BIN_DIR="$HOME/.local/bin"
DATA_DIR="$HOME/.local/share/appfactory"
CONFIG_DIR="$HOME/.config/appfactory"
ENABLE_SERVICE=0
SKIP_DESKTOP=0

for arg in "$@"; do
  case "$arg" in
    --enable-service) ENABLE_SERVICE=1 ;;
    --skip-desktop) SKIP_DESKTOP=1 ;;
    --help|-h)
      echo "Usage: ./scripts/install.sh [--enable-service] [--skip-desktop]"
      echo "Installs AppFactory for the current user without sudo."
      exit 0 ;;
    *) echo "Unknown option: $arg"; exit 1 ;;
  esac
done

say() { printf '\033[1;35m[AppFactory]\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m[warning]\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31m[error]\033[0m %s\n' "$*" >&2; exit 1; }

[[ "$(uname -s)" == "Linux" ]] || fail "This installer targets Linux (Ubuntu recommended)."
command -v node >/dev/null || fail "Node.js 22+ is required. Install Node.js first."
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
(( NODE_MAJOR >= 22 )) || fail "Node.js 22+ is required (found $(node -v))."
command -v npm >/dev/null || fail "npm is required."

say "Inspecting system"
if command -v opencode >/dev/null; then say "OpenCode detected: $(opencode --version 2>/dev/null | tail -1)"; else warn "OpenCode CLI not found. Install/authenticate OpenCode Go before starting research."; fi
if [[ -x /snap/bin/chromium || -x /usr/bin/chromium || -x /usr/bin/google-chrome ]]; then say "System browser detected (used for optional browser research)."; else warn "Chromium not found. HTTP research still works; browser research will be unavailable."; fi
if command -v ss >/dev/null && ss -ltn 2>/dev/null | grep -qE ':8081|:1081'; then say "A local Psiphon proxy endpoint appears to be listening."; else warn "No local Psiphon proxy detected on common ports. Configure it in the first-run wizard."; fi

say "Detecting hardware profile (adaptive build agents)"
if [[ -f "$ROOT/scripts/system-profile-lib.mjs" ]]; then node "$ROOT/scripts/system-profile-lib.mjs" || true; fi

say "Creating local data directories"
mkdir -p "$DATA_DIR" "$CONFIG_DIR" "$DATA_DIR/logs" "$DATA_DIR/reports" "$DATA_DIR/backups"
chmod 700 "$DATA_DIR" "$CONFIG_DIR" 2>/dev/null || true

say "Installing backend dependencies"
if [[ ! -d "$ROOT/backend/node_modules" ]]; then
  (cd "$ROOT/backend" && npm ci --no-audit --no-fund)
fi

say "Building backend"
(cd "$ROOT/backend" && npm run build)

say "Installing desktop web assets"
if [[ ! -d "$ROOT/desktop/node_modules" ]]; then
  (cd "$ROOT/desktop" && npm ci --no-audit --no-fund)
fi
(cd "$ROOT/desktop" && npm run build)

say "Installing application files to $APP_HOME"
rm -rf "$APP_HOME"
mkdir -p "$APP_HOME/backend" "$APP_HOME/desktop" "$APP_HOME/docker" "$APP_HOME/scripts" "$APP_HOME/templates" "$APP_HOME/docs" "$BIN_DIR"
cp -a "$ROOT/backend/dist" "$APP_HOME/backend/dist"
cp "$ROOT/backend/package.json" "$ROOT/backend/package-lock.json" "$APP_HOME/backend/" 2>/dev/null || true
cp -a "$ROOT/backend/node_modules" "$APP_HOME/backend/node_modules"
cp -a "$ROOT/desktop/dist" "$APP_HOME/desktop/dist"
cp -a "$ROOT/docker/." "$APP_HOME/docker/"
cp "$ROOT/docker-compose.yml" "$APP_HOME/" 2>/dev/null || true
cp -a "$ROOT/scripts/." "$APP_HOME/scripts/"
cp -a "$ROOT/templates/." "$APP_HOME/templates/"
if [[ -d "$ROOT/docs" ]]; then cp -a "$ROOT/docs/." "$APP_HOME/docs/"; fi
chmod +x "$APP_HOME/scripts/"*.sh 2>/dev/null || true

DESKTOP_BUILT=0
if [[ "$SKIP_DESKTOP" -eq 0 ]]; then
  if [[ -x "$ROOT/desktop/src-tauri/target/release/appfactory" ]]; then
    say "Installing existing Tauri desktop binary"
    install -m 755 "$ROOT/desktop/src-tauri/target/release/appfactory" "$BIN_DIR/appfactory"
    DESKTOP_BUILT=1
  elif command -v cargo >/dev/null && pkg-config --exists webkit2gtk-4.1 2>/dev/null; then
    say "Building Tauri desktop package (this can take several minutes)"
    (cd "$ROOT/desktop" && npm run tauri -- build --bundles deb) || warn "Tauri build failed; the web UI remains available."
    if [[ -x "$ROOT/desktop/src-tauri/target/release/appfactory" ]]; then
      install -m 755 "$ROOT/desktop/src-tauri/target/release/appfactory" "$BIN_DIR/appfactory"
      DESKTOP_BUILT=1
    fi
    find "$ROOT/desktop/src-tauri/target/release/bundle/deb" -name '*.deb' -exec cp {} "$DATA_DIR/appfactory.deb" \; 2>/dev/null || true
  else
    warn "Rust/WebKit build toolchain is not installed. Skipping native Tauri build."
    warn "Use Docker mode (scripts/docker.sh up) for the full web UI, or install rustup + libwebkit2gtk-4.1-dev and rerun."
  fi
fi

cat > "$BIN_DIR/appfactory-core" <<EOF
#!/usr/bin/env bash
exec node "$APP_HOME/backend/dist/index.js"
EOF
chmod +x "$BIN_DIR/appfactory-core"

if [[ "$ENABLE_SERVICE" -eq 1 ]]; then
  say "Installing systemd user service"
  mkdir -p "$HOME/.config/systemd/user"
  sed -e "s|@APP_HOME@|$APP_HOME|g" -e "s|@NODE@|$(command -v node)|g" "$ROOT/config/appfactory.service" > "$HOME/.config/systemd/user/appfactory.service"
  systemctl --user daemon-reload
  systemctl --user enable --now appfactory.service
  say "Service enabled: systemctl --user status appfactory"
else
  say "Systemd service not enabled (no privileged or background changes without approval)."
  say "To enable later: ./scripts/install.sh --enable-service"
fi

say "Installation complete."
say "Data: $DATA_DIR"
say "Config: $CONFIG_DIR"
if [[ "$DESKTOP_BUILT" -eq 1 ]]; then
  say "Desktop: $BIN_DIR/appfactory"
else
  say "Desktop: run ./scripts/docker.sh up, then open http://127.0.0.1:8088"
fi
say "Doctor: ./scripts/doctor.sh"
