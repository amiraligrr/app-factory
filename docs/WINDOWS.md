# AppFactory AI — Windows 10/11 Installation Guide

AppFactory can run on a Windows machine in **native mode** (no Docker Desktop required). The backend, web gateway, host Android Build Runner, Gradle builds, device tests, Myket/Tapsell agents, and ARION integration all run directly on Windows.

> Use **PowerShell 5.1+** (built into Windows 10/11). Run normal PowerShell; allow UAC only if `winget` asks to install a machine-wide package.

---

## 1. Prerequisites

| Requirement | Details |
|---|---|
| OS | Windows 10 64-bit (1909+) or Windows 11 |
| RAM | 8 GB minimum; 16 GB+ recommended. Agents auto-scale to hardware |
| Disk | At least 15–20 GB free for Android SDK, Gradle cache, Node modules, and build workspaces |
| CPU | Virtualization enabled in BIOS for Genymotion (or use a physical Android phone) |
| Internet | Required for dependency installation, research, and publishing |

The installer can install all of the following automatically through `winget`, direct downloads, and `npm`:

1. **Git** — `Git.Git`
2. **Node.js LTS** (22.5+) — `OpenJS.NodeJS.LTS`
3. **OpenJDK 21** — `Microsoft.OpenJDK.21`
4. **Python 3** + `pillow` and `numpy`
5. **Android SDK command-line tools** + `platform-tools`, `platforms;android-36`, `build-tools;36.0.0`, `platforms;android-35`, `build-tools;35.0.0`
6. **OpenCode CLI** — `npm install -g opencode-ai`
7. **Playwright + Chromium** — for Myket/Tapsell panel sessions
8. Node dependencies and production builds for the backend + web panel

---

## 2. Automated installation

Open **PowerShell** and run:

```powershell
git clone https://github.com/amiraligrr/app-factory.git
cd app-factory
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1
```

Options:

```powershell
# Skip winget if tools are already installed
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1 -SkipWinget

# Skip Android SDK download (already installed)
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1 -SkipAndroidSdk

# Install only, do not start
powershell -ExecutionPolicy Bypass -File .\scripts\install-windows.ps1 -NoStart
```

What the script does:

- Detects missing tools and installs them via `winget`
- Installs the Android SDK into `%LOCALAPPDATA%\Android\Sdk` (if not already found)
- Persists user environment variables: `APPFACTORY_ANDROID_SDK`, `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `APPFACTORY_MAX_AGENTS`, and adds `platform-tools` + npm global bin to `Path`
- Builds `backend/dist` and `desktop/dist` with `npm ci` / `npm run build`
- Detects CPU threads + RAM and prints the recommended number of concurrent build agents
- Starts the services in hidden background processes via `scripts\start-windows.ps1`
- Opens the panel at **http://127.0.0.1:8088**

If the command download for Android command-line tools fails due to a network block, the script prints the manual link; install Android Studio or the command-line tools, then set `APPFACTORY_ANDROID_SDK` to the SDK folder and rerun with `-SkipAndroidSdk`.

---

## 3. Manual setup (if you prefer step-by-step)

### 3.1 Install tools with winget

```powershell
winget install --id Git.Git -e
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Microsoft.OpenJDK.21 -e
winget install --id Python.Python.3.12 -e
```

Close and reopen PowerShell after installs so PATH is updated. Verify:

```powershell
git --version
node --version    # must be v22.5 or newer
java -version     # OpenJDK 21
python --version
```

### 3.2 Android SDK

1. Download the Windows command-line tools from:
   <https://developer.android.com/studio#command-line-tools-only>
2. Extract so the layout is:

```text
%LOCALAPPDATA%\Android\Sdk\cmdline-tools\latest\bin\sdkmanager.bat
```

3. Accept licenses and install required packages:

```powershell
$sdk = "$env:LOCALAPPDATA\Android\Sdk"
$sdkManager = "$sdk\cmdline-tools\latest\bin\sdkmanager.bat"
& $sdkManager "--sdk_root=$sdk" --licenses
& $sdkManager "--sdk_root=$sdk" "platform-tools" "platforms;android-36" "build-tools;36.0.0" "platforms;android-35" "build-tools;35.0.0"
```

4. Set environment variables (User scope):

```powershell
[Environment]::SetEnvironmentVariable('APPFACTORY_ANDROID_SDK', $sdk, 'User')
[Environment]::SetEnvironmentVariable('ANDROID_HOME', $sdk, 'User')
[Environment]::SetEnvironmentVariable('ANDROID_SDK_ROOT', $sdk, 'User')
```

The Build Runner also automatically checks `APPFACTORY_ANDROID_SDK`, `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `%LOCALAPPDATA%\Android\Sdk`, `%USERPROFILE%\Android\Sdk`, and `C:\Android\Sdk`.

### 3.3 Python packages

```powershell
python -m pip install --user pillow numpy
```

`scripts\start-windows.ps1` uses `python` for icon generation/cropping. If your Python command is `py`, set `APPFACTORY_PYTHON=py` before starting.

### 3.4 OpenCode CLI and model login

```powershell
npm install -g opencode-ai
opencode auth login
```

Choose your OpenCode Go credentials/provider. The default model is `opencode-go/deepseek-v4.1-flash`. The backend watchdog starts `opencode serve --service` automatically on port `12483` via the host runner. If you use another model/provider, set it in the panel **Settings → OpenCode**.

### 3.5 Playwright Chromium

```powershell
npm install -g playwright
npx playwright install chromium
```

This is used by the Myket and Tapsell publishing/key agents for browser login sessions. No credentials are stored in the repository.

### 3.6 Genymotion or physical Android phone

**Option A — Genymotion Desktop (test device):**

1. Download and install Genymotion Desktop from <https://www.genymotion.com/download/> (install VirtualBox if the installer asks).
2. Create a virtual device named **`Genymotion Phone`** (Android 11+ recommended).
3. Start it once and verify:

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" connect 127.0.0.1:6555
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" devices
```

If your Genymotion device has a different name, set `APPFACTORY_GENYMOTION_DEVICE` to that name. If Genymotion is installed elsewhere, set `APPFACTORY_GENYMOTION_DIR` to the directory containing `gmtool.exe`.

**Option B — Physical Android phone:**

Enable Developer Options → USB debugging, connect by USB, accept the RSA prompt, and verify `adb devices` shows `device`. The runner prefers a physical phone when connected.

> Do **not** install/start Android Studio AVDs. The Build Runner automatically terminates forbidden Android SDK AVD emulator processes.

### 3.7 Clone and install dependencies

```powershell
git clone https://github.com/amiraligrr/app-factory.git
cd app-factory
cd backend; npm ci; npm run build; cd ..
cd desktop; $env:VITE_APPFACTORY_WEB='1'; npm ci; npm run build; cd ..
```

---

## 4. Starting and stopping on Windows

### Start

```powershell
cd app-factory
powershell -ExecutionPolicy Bypass -File .\scripts\start-windows.ps1
```

The script:

- Detects Android SDK/Java and exports AppFactory environment variables for child processes
- Detects CPU threads/RAM and sets `APPFACTORY_MAX_AGENTS` to the recommended value
- Starts hidden background Node processes:
  - Core: `backend\dist\index.js` → `127.0.0.1:4781`
  - Web gateway + panel: `docker\web-server.mjs` → `127.0.0.1:8088`
  - Host runner: `scripts\build-runner.mjs` → `127.0.0.1:4790`
- Saves PIDs in `%USERPROFILE%\.config\appfactory\native-pids.json`
- Waits for health and opens `http://127.0.0.1:8088`

Add `-NoBrowser` to skip opening the browser.

### Stop

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\stop-windows.ps1
```

This stops backend, web gateway, host runner, leftover Gradle/Kotlin daemons, and AppFactory's OpenCode service (best effort), while preserving all research data, config, builds, and exports.

### Optional: auto-start on login

You can create a scheduled task (optional, not done automatically):

```powershell
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-ExecutionPolicy Bypass -WindowStyle Hidden -File "C:\path\to\app-factory\scripts\start-windows.ps1" -NoBrowser'
$trigger = New-ScheduledTaskTrigger -AtLogOn
Register-ScheduledTask -TaskName 'AppFactory AI' -Action $action -Trigger $trigger
```

---

## 5. Data locations on Windows

| Item | Path |
|---|---|
| Public config | `%USERPROFILE%\.config\appfactory\config.json` |
| Encrypted secrets | `%USERPROFILE%\.config\appfactory\secrets.json` (AES-256-GCM) |
| Runtime token | `%USERPROFILE%\.config\appfactory\runtime.json` |
| Database | `%USERPROFILE%\.local\share\appfactory\appfactory.db` |
| Logs | `%USERPROFILE%\.local\share\appfactory\logs\` (`core-windows.log`, `runner-windows.log`, `web-windows.log`) |
| Build workspaces | `%USERPROFILE%\AppFactoryBuilds\` |
| Release keystore | `%USERPROFILE%\AppFactoryBuilds\keystores\` |
| Exported apps | `%USERPROFILE%\Desktop\AppFactoryApps\` (or your OneDrive Desktop path) |
| Myket/Tapsell browser profiles | `%TEMP%\opencode\...` |

Environment overrides (optional):

```powershell
$env:APPFACTORY_CONFIG_DIR = 'D:\AppFactory\config'
$env:APPFACTORY_DATA_DIR   = 'D:\AppFactory\data'
$env:APPFACTORY_BUILDS_DIR = 'D:\AppFactory\builds'
$env:APPFACTORY_EXPORTS_DIR= 'D:\AppFactory\exports'
$env:APPFACTORY_MAX_AGENTS = '6'   # manual override; otherwise auto-detected
$env:APPFACTORY_PYTHON     = 'py'
```

---

## 6. First-run configuration

1. Open **http://127.0.0.1:8088** and complete the wizard.
2. **Settings → OpenCode:** confirm the OpenCode service is connected and model is `opencode-go/deepseek-v4.1-flash` (or your configured model).
3. **Settings → ARION:** enter owner ARION username/password; click test connection.
4. **Settings → Myket / Tapsell:** enter panel credentials or let the key agent ask for a one-time login/captcha. Credentials are encrypted on disk and excluded from git.
5. **Overview → Memory & Stop Control:** verify the detected system and recommended build agents; click **Apply auto-tune for this system** if you want to update thresholds + concurrency to hardware recommendations.
6. Turn on AutoPilot and let it research, build, test, connect to ARION, and publish to Myket automatically.

---

## 7. Adapting to your brother's PC

The host is auto-detected at startup:

- `node scripts\system-profile-lib.mjs` prints the hardware summary and recommended agents.
- `backend` exposes `GET /api/system/profile` and `POST /api/system/autotune`.
- With Auto-scale enabled (default), the effective build agent limit uses hardware detection instead of the saved manual value:
  - 8 GB RAM / 4 threads → 2 agents
  - 16 GB RAM / 8 threads → 4 agents
  - 32 GB RAM / 16 threads → 8 agents
  - 64 GB RAM / 32 threads → 16 agents (hard cap)
- Queue lanes, OpenCode prompt concurrency, and the host runner capacity are updated together on startup, on config save, and on the auto-tune button.
- On PCs with low free RAM, the memory guard still throttles/pauses new builds until memory recovers.

---

## 8. Troubleshooting on Windows

| Problem | Solution |
|---|---|
| `node` not recognized | Close and reopen PowerShell after installer; verify `node -v` ≥ 22.5 |
| `java` not found / Gradle fails | Install Microsoft OpenJDK 21; set `JAVA_HOME` and reopen terminal |
| `sdkmanager` download 404 | Download command-line tools manually from <https://developer.android.com/studio#command-line-tools-only>; extract to `%LOCALAPPDATA%\Android\Sdk\cmdline-tools\latest`; rerun installer with `-SkipAndroidSdk` |
| `adb` not found | Ensure `%LOCALAPPDATA%\Android\Sdk\platform-tools` is on PATH; restart terminal |
| No device for screenshots | Start Genymotion device `Genymotion Phone`, or connect USB phone and authorize debugging; test `adb devices` |
| OpenCode offline | Run `opencode auth login`, then run `scripts\stop-windows.ps1` + `scripts\start-windows.ps1`; backend watchdog also restarts it via runner |
| Playwright says browser missing | Run `npx playwright install chromium`; ensure `npm root -g` is available in PATH |
| Icon generator errors | `python -m pip install --user pillow numpy`; or set `APPFACTORY_PYTHON` to your Python executable |
| Builds too many/too few at once | Use **Overview → Memory & Stop Control** auto-tune, uncheck Auto-scale and set 1–16 manually, or set `APPFACTORY_MAX_AGENTS` |
| Port already in use | Run `scripts\stop-windows.ps1`, or check `netstat -ano | findstr :8088` |
| Myket daily creation limit | Wait until next day; AppFactory automatically retries after the Myket daily cap resets |
