# AppFactory AI — Installation Guide (Linux & Windows)

This guide covers installing AppFactory AI on a fresh machine so it can download/build its requirements, detect the host hardware, and start building apps automatically.

- **Windows 10/11:** see the detailed [WINDOWS.md](WINDOWS.md) guide and run `scripts\install-windows.ps1`.
- **Linux (Ubuntu/Debian recommended):** follow the Linux section below, then run `./scripts/install.sh` or `./scripts/docker.sh up`.

---

## 1. What AppFactory needs

| Dependency | Purpose | Notes |
|---|---|---|
| Node.js 22.5+ & npm | Core backend, panel build, host runner | Node 24 recommended |
| Git | Workspace versioning and cloning | Any recent version |
| Java 21 (JDK) | Gradle / Android builds | Template requires JDK 21 toolchain |
| Android SDK | `platform-tools` (adb), `platforms;android-36`, `build-tools;36.0.0` (+35) | ~2–3 GB disk |
| Python 3 + Pillow + NumPy | Local icon generation and screenshot cropping | `python` on Windows, `python3` on Linux |
| Genymotion Desktop **or** Android phone with USB debugging | Real device test + screenshots | Android AVDs are forbidden; Genymotion only or an authorized physical phone |
| OpenCode CLI | AI model gateway (`opencode-go/deepseek-v4.1-flash`) | Install via `npm install -g opencode-ai`; run `opencode auth login` once |
| Playwright + Chromium | Myket/Tapsell panel login sessions | `npm install -g playwright` then `npx playwright install chromium` |
| Optional: Psiphon proxy | Fail-closed web research network | Local HTTP/SOCKS5 proxy at `127.0.0.1:8081` |
| Optional: Docker Engine | Containerized web UI on Linux | Native engine recommended; not required on Windows |

**Hardware sizing:** AppFactory auto-detects CPU threads and RAM and scales build agents automatically (max 16). 8 GB RAM ≈ 2 agents, 16 GB ≈ 5 (CPU-limited as needed), 32 GB ≈ 8, 64 GB ≈ 16 (CPU-limited as needed). Each agent budgets ~2.5 GB RAM plus ~3 GB reserved for OS/OpenCode/Genymotion.

---

## 2. Linux installation

### 2.1 System packages (Ubuntu/Debian)

```bash
sudo apt update
sudo apt install -y git curl unzip python3 python3-pip python3-pil python3-numpy \
  openjdk-21-jdk chromium fonts-vazirmatn
# Node.js 22+ (via nvm or NodeSource)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
```

Add your user to the `kvm` group if using Genymotion on Linux:

```bash
sudo usermod -aG kvm "$USER"
# log out and back in for group changes to apply
```

### 2.2 Android SDK (command-line tools)

1. Download the Android command-line tools for Linux from:
   <https://developer.android.com/studio#command-line-tools-only>
2. Extract and install the required packages:

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
mkdir -p "$ANDROID_HOME/cmdline-tools"
# After downloading, replace the zip path:
unzip commandlinetools-linux-*_latest.zip -d "$HOME/Android/Sdk/cmdline-tools"
mv "$ANDROID_HOME/cmdline-tools/cmdline-tools" "$ANDROID_HOME/cmdline-tools/latest"

"$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_HOME" \
  "platform-tools" "platforms;android-36" "build-tools;36.0.0" "platforms;android-35" "build-tools;35.0.0"
yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" --sdk_root="$ANDROID_HOME" --licenses
echo 'export ANDROID_HOME="$HOME/Android/Sdk"' >> ~/.bashrc
echo 'export ANDROID_SDK_ROOT="$ANDROID_HOME"' >> ~/.bashrc
echo 'export PATH="$ANDROID_HOME/platform-tools:$PATH"' >> ~/.bashrc
source ~/.bashrc
```

### 2.3 Genymotion or physical device

- Install **Genymotion Desktop** from <https://www.genymotion.com/download/> and create a device named `Genymotion Phone` (or set `APPFACTORY_GENYMOTION_DEVICE` to your device name). Genymotion is exposed on `127.0.0.1:6555`.
- Alternatively connect an authorized Android phone with USB debugging enabled; the runner prefers a physical phone over an emulator.
- Never install/use Android AVD images: the runner automatically kills forbidden `Android/Sdk/emulator` processes.

### 2.4 OpenCode, Playwright and Python packages

```bash
npm install -g opencode-ai
opencode auth login    # choose your OpenCode Go credentials/provider once
npm install -g playwright
npx playwright install chromium
python3 -m pip install --user pillow numpy
```

The OpenCode service is started automatically by the host Build Runner watchdog (`opencode serve --service`, default port `12483`). If your provider/model differs from `opencode-go/deepseek-v4.1-flash`, configure it in **Settings → OpenCode** or in `~/.config/opencode`.

### 2.5 Clone and run

**Option A — Docker web mode (recommended on Linux):**

```bash
git clone https://github.com/amiraligrr/app-factory.git
cd app-factory
./scripts/docker.sh up
# Open http://127.0.0.1:8088
```

`docker.sh up` builds the image if needed, starts the container, starts the host Build Runner, and waits for health. Stop with `./scripts/docker.sh down` or `./scripts/stop.sh --docker`.

**Option B — Native Linux install:**

```bash
git clone https://github.com/amiraligrr/app-factory.git
cd app-factory
./scripts/install.sh --enable-service   # optional systemd user service
./scripts/doctor.sh
```

Then run the web panel natively if you are not using Docker/Tauri:

```bash
# from the repository root, after install.sh built backend + desktop dist:
node backend/dist/index.js &
APPFACTORY_CONFIG_DIR="$HOME/.config/appfactory" WEB_ROOT="$PWD/desktop/dist" node docker/web-server.mjs &
node scripts/build-runner.mjs &
# Open http://127.0.0.1:8088
```

---

## 3. Windows installation (summary)

Full walkthrough: [WINDOWS.md](WINDOWS.md).

Run PowerShell **as your normal user** (admin only if winget needs it):

```powershell
git clone https://github.com/amiraligrr/app-factory.git
cd app-factory
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1
```

The installer:

- Uses `winget` to install **Git**, **Node.js LTS**, **OpenJDK 21**, and **Python 3** when missing
- Downloads and sets up **Android command-line tools** and SDK packages in `%LOCALAPPDATA%\Android\Sdk`
- Installs **OpenCode CLI** (`opencode-ai`), **Playwright Chromium**, and Python packages (`pillow`, `numpy`)
- Runs `npm ci && npm run build` for backend and web panel
- Detects CPU/RAM and prints the recommended concurrent build agents
- Starts core, web gateway, and host runner in hidden background processes
- Opens `http://127.0.0.1:8088`

Control scripts:

```powershell
.\scripts\start-windows.ps1     # start again later
.\scripts\stop-windows.ps1      # stop core, web, runner, OpenCode, Gradle daemons
```

> Install **Genymotion Desktop** manually from <https://www.genymotion.com/download/> and create a device named `Genymotion Phone`, or connect an Android phone with USB debugging enabled. Run `opencode auth login` once if OpenCode shows offline.

---

## 4. First run checklist (all OSes)

1. Open `http://127.0.0.1:8088` and complete the 10-step wizard (owner name, OpenCode connection, Telegram optional, proxy optional, memory thresholds, diagnostics).
2. **Settings → ARION:** enter owner ARION credentials (encrypted at rest) and test connection.
3. **Settings → Myket / Tapsell:** enter panel credentials or complete the first manual login/captcha when the key agent asks. After that, sessions persist and publishing/key creation is automatic.
4. **Overview → Memory & Stop Control:** verify detected system and recommended agents; press **Apply auto-tune for this system** (or keep Auto-scale enabled).
5. Ensure the device is available (`adb devices` shows `127.0.0.1:6555` or a physical phone). Enable AutoPilot and let it research/build/publish continuously.

---

## 5. Adaptive agents (hardware auto-scaling)

AppFactory adapts itself to each machine:

- **Formula:** `min(max(1, floor((RAM_MB - 3072) / 2560)), max(1, floor(CPU_threads / 2)), 16)`
- **Where it applies:**
  - `autopilot.maxConcurrentBuilds` when `autopilot.autoScale` is true (default)
  - Build queue lanes and global queue concurrency (`TaskQueue.setBuildConcurrency`)
  - OpenCode model prompt concurrency (`effectiveAgents + 2`)
  - Host Build Runner Android build capacity (`POST /capacity` or `APPFACTORY_MAX_AGENTS`)
  - RAM warning/critical/recovery thresholds when auto-tune is applied
- **Inspect / override:**
  - CLI: `node scripts/system-profile-lib.mjs` (or `--json`, `--env`)
  - API: `GET /api/system/profile`, `POST /api/system/autotune`
  - Panel: **Overview → Memory & Stop Control → Apply auto-tune for this system**
  - Manual override: uncheck Auto-scale and pick 1–16 agents, or set `APPFACTORY_MAX_AGENTS` in the environment before starting the runner.

**Example profiles:**

| Host | CPU threads | RAM | Recommended agents |
|---|---:|---:|---:|
| Laptop | 4 | 8 GB | 2 |
| Desktop | 8 | 16 GB | 4 |
| Workstation | 16 | 32 GB | 8 |
| Server | 32 | 64 GB | 16 (max) |

The memory guard still slows or pauses new builds when free RAM drops below the configured warning/critical thresholds.

---

## 6. Verification

```bash
# Linux
./scripts/doctor.sh
node scripts/system-profile-lib.mjs
curl -s http://127.0.0.1:8088/-/health
curl -s http://127.0.0.1:4790/health
cd backend && npm test
```

```powershell
# Windows
Invoke-WebRequest http://127.0.0.1:8088/-/health -UseBasicParsing
Invoke-WebRequest http://127.0.0.1:4790/health -UseBasicParsing
node .\scripts\system-profile-lib.mjs
```

---

## 7. Troubleshooting

| Symptom | Fix |
|---|---|
| `Java 21 not found` | Install OpenJDK 21 and set `JAVA_HOME` / refresh PATH |
| Gradle fails finding SDK | Set `APPFACTORY_ANDROID_SDK` to the folder containing `platform-tools`; on Windows script sets it automatically |
| No device for test | Start Genymotion device `Genymotion Phone`; ensure `adb connect 127.0.0.1:6555` works; or connect USB phone with debugging authorized |
| OpenCode offline | Run `opencode auth login`; ensure `opencode serve --service` works; use `POST /api/control/ensure-opencode` or restart runner |
| Playwright cannot launch Chromium | Run `npx playwright install chromium`; on Linux install Chromium deps (`npx playwright install --with-deps chromium`) or set `MYKET_CHROMIUM`/`KEY_AGENT_CHROMIUM` to a local Chrome/Chromium path |
| Icon generation fails | Install Python 3 with Pillow and NumPy (`pip install pillow numpy`) |
| Myket says daily app creation limit | AppFactory records it and automatically retries next day after the Myket daily cap resets |
| High RAM usage | Use the Memory modal to apply auto-tune, lower agents, free memory now, or full-stop AppFactory; see main README |
| Ports 4781/8088/4790 busy | Stop the existing instance with `stop.sh` (Linux) or `stop-windows.ps1` (Windows) |
