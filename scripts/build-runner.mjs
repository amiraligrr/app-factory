#!/usr/bin/env node
/**
 * AppFactory host build runner.
 *
 * Runs owner-approved Android builds and device tests on the host where Java,
 * the Android SDK, ADB, the emulator and the Gradle cache live. The
 * containerised core calls this loopback-only service.
 */
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.APPFACTORY_BUILD_RUNNER_PORT || 4790);
const HOST = '127.0.0.1';
const HOME = os.homedir();
const IS_WIN = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
const PYTHON = process.env.APPFACTORY_PYTHON || (IS_WIN ? 'python' : 'python3');
const BUILDS_ROOT = path.resolve(process.env.APPFACTORY_BUILDS_DIR || path.join(HOME, 'AppFactoryBuilds'));
const SDK_CANDIDATES = [
  process.env.APPFACTORY_ANDROID_SDK,
  process.env.ANDROID_HOME,
  process.env.ANDROID_SDK_ROOT,
  path.join(HOME, 'Android', 'Sdk'),
  path.join(HOME, 'AppData', 'Local', 'Android', 'Sdk'),
  'C:\\Android\\Sdk',
].filter(Boolean);
const SDK = path.resolve(SDK_CANDIDATES.find(candidate => {
  try { return fs.existsSync(path.join(candidate, 'platform-tools')); } catch { return false; }
}) || SDK_CANDIDATES[0]);
const ADB = path.join(SDK, 'platform-tools', IS_WIN ? 'adb.exe' : 'adb');
const GENYMOTION_DIR = process.env.APPFACTORY_GENYMOTION_DIR || [
  path.join(HOME, 'genymotion', 'genymotion'),
  'C:\\Program Files\\Genymobile\\Genymotion',
  'C:\\Program Files\\Genymotion',
  'C:\\Program Files (x86)\\Genymobile\\Genymotion',
].find(candidate => { try { return fs.existsSync(candidate); } catch { return false; } }) || path.join(HOME, 'genymotion', 'genymotion');
const GMTOOL = path.join(GENYMOTION_DIR, IS_WIN ? 'gmtool.exe' : 'gmtool');
const GENYMOTION_SERIAL = process.env.APPFACTORY_GENYMOTION_SERIAL || '127.0.0.1:6555';
const GENYMOTION_DEVICE = process.env.APPFACTORY_GENYMOTION_DEVICE || 'Genymotion Phone';
const RUNTIME = path.join(HOME, '.config', 'appfactory', 'runtime.json');
const PROXY_HOST = process.env.APPFACTORY_PROXY_HOST || '127.0.0.1';
const PROXY_PORT = process.env.APPFACTORY_PROXY_PORT || '8081';
const TIMEOUT_MS = Number(process.env.APPFACTORY_BUILD_TIMEOUT_MS || 20 * 60 * 1000);
const KEYSTORE_DIR = path.join(BUILDS_ROOT, 'keystores');
const KEYSTORE = path.join(KEYSTORE_DIR, 'appfactory-release.jks');
const KEYSTORE_PASSWORD_FILE = path.join(KEYSTORE_DIR, 'appfactory-release.password');
const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ICON_SCRIPT = path.join(SCRIPT_DIR, 'app-icon.py');
const TEMPLATE_FONT = path.join(SCRIPT_DIR, '..', 'templates', 'android', 'app', 'src', 'main', 'res', 'font', 'vazirmatn_bold.ttf');
const EXPORTS_ROOT = path.resolve(process.env.APPFACTORY_EXPORTS_DIR || path.join(HOME, 'Desktop', 'AppFactoryApps'));
let activeBuilds = 0;

function detectRecommendedAgents() {
  const threads = Math.max(1, typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length);
  const totalMb = Math.round(os.totalmem() / (1024 * 1024));
  const agentsByRam = Math.max(1, Math.floor((totalMb - 3072) / 2560));
  const agentsByCpu = Math.max(1, Math.floor(threads / 2));
  return Math.max(1, Math.min(16, Math.min(agentsByRam, agentsByCpu)));
}
const ENV_MAX_AGENTS = Number(process.env.APPFACTORY_MAX_AGENTS);
let MAX_CONCURRENT_BUILDS = Number.isFinite(ENV_MAX_AGENTS) && ENV_MAX_AGENTS >= 1
  ? Math.max(1, Math.min(16, Math.floor(ENV_MAX_AGENTS)))
  : detectRecommendedAgents();
let emulatorStopTimer = null;
function scheduleEmulatorShutdown() {
  if (emulatorStopTimer) clearTimeout(emulatorStopTimer);
  emulatorStopTimer = setTimeout(async () => {
    emulatorStopTimer = null;
    if (busyTestQueue > 0) return;
    try {
      if (fs.existsSync(GMTOOL)) {
        execFileSync(GMTOOL, ['admin', 'stop', GENYMOTION_DEVICE], { encoding: 'utf8', timeout: 60_000 });
        log('Genymotion stopped after tests to free RAM', { device: GENYMOTION_DEVICE });
      } else {
        try { adb(['-s', GENYMOTION_SERIAL, 'emu', 'kill'], 10_000); } catch { /* optional */ }
      }
    } catch (err) { log('emulator auto-stop failed', { error: String(err?.message || err).slice(0, 200) }); }
  }, 45_000);
  emulatorStopTimer.unref?.();
}
let busyTestQueue = 0;
let testChain = Promise.resolve();

function log(message, extra = {}) {
  console.log(JSON.stringify({ ts: new Date().toISOString(), service: 'build-runner', message, ...extra }));
}
function token() {
  try { return JSON.parse(fs.readFileSync(RUNTIME, 'utf8')).token || ''; } catch { return ''; }
}
function authorized(req) {
  const expected = token();
  const supplied = req.headers['x-appfactory-token'];
  return Boolean(expected) && typeof supplied === 'string' && supplied.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(expected));
}

function listProcesses() {
  try {
    const out = IS_WIN
      ? execFileSync('powershell.exe', [
          '-NoProfile', '-Command',
          'Get-CimInstance Win32_Process | ForEach-Object { if ($_.CommandLine) { "$($_.ProcessId) $($_.CommandLine)" } }',
        ], { encoding: 'utf8', timeout: 8000, maxBuffer: 4 * 1024 * 1024 })
      : execFileSync('ps', ['-eo', 'pid=,args='], { encoding: 'utf8', timeout: 5000 });
    return out.split('\n')
      .map(line => { const m = line.trim().match(/^(\d+)\s+(.*)$/); return m ? { pid: Number(m[1]), args: m[2] } : null; })
      .filter(Boolean);
  } catch { return []; }
}

/** Android SDK AVD emulators are forbidden; only Genymotion is ever used. */
function killForbiddenAvds() {
  let killed = 0;
  for (const proc of listProcesses()) {
    if (proc.pid === process.pid) continue;
    const isSdkEmulator = proc.args.includes('/Android/Sdk/emulator/') || proc.args.includes('\\Android\\Sdk\\emulator\\');
    const isQemuAvd = /qemu-system-x86_64/.test(proc.args) && /\s-avd\s/.test(proc.args) && !/genymotion|genymobile/i.test(proc.args);
    if (isSdkEmulator || isQemuAvd) {
      try { process.kill(proc.pid, 'SIGKILL'); killed += 1; } catch { /* already gone */ }
    }
  }
  if (killed) log('killed forbidden Android AVD emulator', { killed });
  return killed;
}

/** Stop persistent Gradle/Kotlin daemons after builds finish to free ~0.8-1GB RAM. */
function stopIdleGradleDaemons() {
  if (activeBuilds > 0 || busyTestQueue > 0) return 0;
  const procs = listProcesses();
  const activelyCompiling = procs.some(proc => /GradleWrapperMain/.test(proc.args) || /(^|[\s/\\])gradlew(\.bat)?(\s|$)/i.test(proc.args));
  if (activelyCompiling) return 0;
  let killed = 0;
  for (const proc of procs) {
    if (/org\.gradle\.launcher\.daemon\.bootstrap\.GradleDaemon/.test(proc.args) || /KotlinCompileDaemon/.test(proc.args)) {
      try { process.kill(proc.pid, 'SIGTERM'); killed += 1; } catch { /* already gone */ }
    }
  }
  if (killed) log('stopped idle Gradle/Kotlin daemons to free RAM', { killed });
  return killed;
}
function send(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(payload));
}
function validApk(requested) {
  try {
    const resolved = fs.realpathSync(requested);
    for (const root of [fs.realpathSync(BUILDS_ROOT), fs.realpathSync(EXPORTS_ROOT)]) {
      if (resolved === root || resolved.startsWith(root + path.sep)) return resolved;
    }
    return null;
  } catch { return null; }
}
function applyIcon(workspace, name, colors, category = '') {
  const args = [ICON_SCRIPT, '--workspace', workspace, '--name', String(name || 'AppFactory App'), '--colors', String(colors || '#6546E8,#0C8F80'), '--category', String(category || '')];
  if (fs.existsSync(TEMPLATE_FONT)) args.push('--font', TEMPLATE_FONT);
  const output = execFileSync(PYTHON, args, { encoding: 'utf8', timeout: 120_000, maxBuffer: 2 * 1024 * 1024 });
  const iconPath = String(output).trim().split('\n').filter(Boolean).pop() || '';
  if (!iconPath || !fs.existsSync(iconPath)) throw new Error('icon generator produced no file');
  return iconPath;
}
function validWorkspace(requested) {
  try {
    const resolved = fs.realpathSync(requested);
    const root = fs.realpathSync(BUILDS_ROOT);
    if (!resolved.startsWith(root + path.sep)) return null;
    if ((!fs.existsSync(path.join(resolved, 'gradlew')) && !fs.existsSync(path.join(resolved, 'gradlew.bat'))) || !fs.existsSync(path.join(resolved, 'app', 'build.gradle.kts'))) return null;
    return resolved;
  } catch { return null; }
}
function runTool(command, args, options = {}) {
  if (IS_WIN && /\.(bat|cmd)$/i.test(command)) {
    const quoted = args.map(arg => /[\s"]/.test(String(arg)) ? `"${String(arg).replace(/"/g, '""')}"` : String(arg)).join(' ');
    return execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${command}" ${quoted}`], options);
  }
  return execFileSync(command, args, options);
}
function newestBuildTool(name) {
  const extensions = IS_WIN ? ['', '.exe', '.bat', '.cmd'] : [''];
  try {
    const versions = fs.readdirSync(path.join(SDK, 'build-tools')).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    for (const version of versions.reverse()) {
      for (const ext of extensions) {
        const candidate = path.join(SDK, 'build-tools', version, name + ext);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  } catch { /* ignore */ }
  return IS_WIN ? name + '.bat' : name;
}
function findJavaTool(name) {
  const exe = IS_WIN ? name + '.exe' : name;
  const candidates = [
    process.env.JAVA_HOME && path.join(process.env.JAVA_HOME, 'bin', exe),
    exe,
  ].filter(Boolean);
  return candidates.find(candidate => { try { return candidate === exe || fs.existsSync(candidate); } catch { return false; } }) || exe;
}
function ensureKeystore() {
  fs.mkdirSync(KEYSTORE_DIR, { recursive: true, mode: 0o700 });
  let password = '';
  try { password = fs.readFileSync(KEYSTORE_PASSWORD_FILE, 'utf8').trim(); } catch { /* create */ }
  if (!password) {
    password = crypto.randomBytes(18).toString('base64url');
    fs.writeFileSync(KEYSTORE_PASSWORD_FILE, password, { mode: 0o600 });
  }
  if (!fs.existsSync(KEYSTORE)) {
    runTool(findJavaTool('keytool'), [
      '-genkeypair', '-noprompt', '-keystore', KEYSTORE, '-alias', 'appfactory',
      '-keyalg', 'RSA', '-keysize', '2048', '-validity', '10000',
      '-storepass', password, '-keypass', password,
      '-dname', 'CN=AppFactory, OU=Mobile, O=AppFactory, L=Tehran, C=IR',
    ], { timeout: 60_000, stdio: 'pipe' });
    log('release keystore created', { keystore: KEYSTORE });
  }
  return { keystore: KEYSTORE, password };
}
function signRelease(workspace) {
  const releaseDir = path.join(workspace, 'app', 'build', 'outputs', 'apk', 'release');
  if (!fs.existsSync(releaseDir)) return { apkPath: '', log: 'release output directory not found' };
  const apks = fs.readdirSync(releaseDir).filter(name => name.endsWith('.apk'));
  const unsigned = apks.find(name => name.includes('unsigned')) || apks[0];
  if (!unsigned) return { apkPath: '', log: 'no release APK produced' };
  const source = path.join(releaseDir, unsigned);
  const aligned = path.join(releaseDir, 'app-release-aligned.apk');
  const signed = path.join(releaseDir, 'app-release.apk');
  const { keystore, password } = ensureKeystore();
  const zipalign = newestBuildTool('zipalign');
  const apksigner = newestBuildTool('apksigner');
  let logs = '';
  logs += runTool(zipalign, ['-f', '-p', '4', source, aligned], { encoding: 'utf8', timeout: 120_000 });
  logs += runTool(apksigner, [
    'sign', '--ks', keystore, '--ks-key-alias', 'appfactory',
    '--ks-pass', `pass:${password}`, '--key-pass', `pass:${password}`,
    '--v1-signing-enabled', 'true', '--v2-signing-enabled', 'true', '--v3-signing-enabled', 'true',
    '--out', signed, aligned,
  ], { encoding: 'utf8', timeout: 120_000 });
  logs += runTool(apksigner, ['verify', '--verbose', signed], { encoding: 'utf8', timeout: 60_000 });
  return { apkPath: signed, log: logs };
}

function runGradle(workspace, release) {
  return new Promise(resolve => {
    const started = Date.now();
    const env = {
      ...process.env,
      ANDROID_HOME: SDK,
      ANDROID_SDK_ROOT: SDK,
      GRADLE_OPTS: `-Dhttp.proxyHost=${PROXY_HOST} -Dhttp.proxyPort=${PROXY_PORT} -Dhttps.proxyHost=${PROXY_HOST} -Dhttps.proxyPort=${PROXY_PORT} -Dhttp.nonProxyHosts=localhost|127.0.0.1`,
    };
    const task = release ? 'assembleRelease' : 'assembleDebug';
    const gradleArgs = [task, '--console=plain', '--build-cache'];
    const child = IS_WIN
      ? spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `gradlew.bat ${gradleArgs.join(' ')}`], {
          cwd: workspace, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
        })
      : spawn('./gradlew', gradleArgs, {
          cwd: workspace, env, stdio: ['ignore', 'pipe', 'pipe'],
        });
    let output = '';
    const append = chunk => {
      output += String(chunk);
      if (output.length > 400_000) output = output.slice(-300_000);
    };
    child.stdout.on('data', append);
    child.stderr.on('data', append);
    const killTimer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      append(`\n[AppFactory] build timeout after ${Math.round(TIMEOUT_MS / 60000)} minutes\n`);
    }, TIMEOUT_MS);
    child.on('error', err => {
      clearTimeout(killTimer);
      resolve({ code: -1, output: output + '\n' + err.message, durationMs: Date.now() - started, apkPath: '', buildType: release ? 'release' : 'debug' });
    });
    child.on('exit', code => {
      clearTimeout(killTimer);
      if (code !== 0) return resolve({ code: code ?? -1, output: output.slice(-250_000), durationMs: Date.now() - started, apkPath: '', buildType: release ? 'release' : 'debug' });
      if (!release) {
        const apk = path.join(workspace, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
        const exists = fs.existsSync(apk) && fs.statSync(apk).size > 0;
        return resolve({ code: 0, output: output.slice(-250_000), durationMs: Date.now() - started, apkPath: exists ? apk : '', buildType: 'debug' });
      }
      try {
        const signed = signRelease(workspace);
        output += '\n' + signed.log;
        resolve({ code: signed.apkPath ? 0 : 1, output: output.slice(-250_000), durationMs: Date.now() - started, apkPath: signed.apkPath, buildType: 'release' });
      } catch (err) {
        resolve({ code: 1, output: (output + '\n' + err.message).slice(-250_000), durationMs: Date.now() - started, apkPath: '', buildType: 'release' });
      }
    });
  });
}

function adb(args, timeout = 60_000) {
  return execFileSync(ADB, args, { encoding: 'utf8', timeout, maxBuffer: 20 * 1024 * 1024 });
}
function listDevices() {
  try {
    return adb(['devices', '-l']).split('\n').slice(1).map(line => line.trim()).filter(Boolean).map(line => {
      const parts = line.split(/\s+/);
      const serial = parts[0];
      const state = parts[1];
      const model = (line.match(/model:([^\s]+)/) || [])[1] || '';
      const product = (line.match(/product:([^\s]+)/) || [])[1] || '';
      return { serial, state, model, product };
    });
  } catch { return []; }
}
function isGenymotion(device) {
  return device && (device.serial === GENYMOTION_SERIAL || device.serial.startsWith('127.0.0.1:') || device.product === 'vbox86p' || /vbox|genymotion/i.test(device.model || ''));
}

async function startGenymotionAndWait() {
  if (!fs.existsSync(GMTOOL)) {
    log('Genymotion gmtool not found', { gmtool: GMTOOL });
    return null;
  }
  try {
    log('starting Genymotion device', { device: GENYMOTION_DEVICE });
    const child = spawn(GMTOOL, ['admin', 'start', GENYMOTION_DEVICE], { detached: true, stdio: 'ignore' });
    child.unref();
  } catch (err) {
    log('Genymotion start failed', { error: err.message });
    return null;
  }
  const deadline = Date.now() + 180_000;
  let connectTries = 0;
  while (Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 4000));
    let devices = listDevices().filter(device => device.state === 'device' && isGenymotion(device));
    if (!devices.length && connectTries < 6) {
      connectTries++;
      try { adb(['connect', GENYMOTION_SERIAL], 8_000); } catch { /* not ready */ }
      devices = listDevices().filter(device => device.state === 'device' && isGenymotion(device));
    }
    if (devices.length) {
      const serial = devices[0].serial;
      try {
        if (adb(['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], 10_000).trim() === '1') return serial;
      } catch { /* booting */ }
    }
  }
  return null;
}

/**
 * Only two test targets are allowed:
 *  1. an authorized physical phone (preferred when connected),
 *  2. Genymotion. Android AVD/emulator images are never launched.
 */
async function ensureDevice() {
  const devices = listDevices().filter(device => device.state === 'device');
  const physical = devices.find(device => !isGenymotion(device) && !device.serial.startsWith('emulator-'));
  if (physical) return physical.serial;
  const genymotion = devices.find(isGenymotion);
  if (genymotion) return genymotion.serial;
  return startGenymotionAndWait();
}

async function ensureEmulator() {
  const devices = listDevices().filter(device => device.state === 'device');
  const existing = devices.find(isGenymotion);
  if (existing) return existing.serial;
  return startGenymotionAndWait();
}

function cropForStore(source, target) {
  try {
    execFileSync(PYTHON, ['-c', `
from PIL import Image
import sys
im=Image.open(sys.argv[1]).convert('RGB')
w,h=im.size
# Exact 9:16 portrait store crop (1080x1920). Keep the top of the screen so
# the status bar and app header stay visible.
target_ratio=9/16
if w/h < target_ratio:
    tw=int(h*target_ratio)
    left=(w-tw)//2
    im=im.crop((left,0,left+tw,h))
elif w/h > target_ratio:
    th=int(w/target_ratio)
    im=im.crop((0,0,w,th))
if im.size != (1080,1920):
    im=im.resize((1080,1920), Image.LANCZOS)
im.save(sys.argv[2],'PNG',optimize=True)
print(im.size)
`, source, target], { encoding: 'utf8', timeout: 30_000 });
    return true;
  } catch (err) {
    log('crop failed', { error: err.message });
    try { fs.copyFileSync(source, target); return true; } catch { return false; }
  }
}
function capture(serial, target) {
  try {
    const buffer = execFileSync(ADB, ['-s', serial, 'exec-out', 'screencap', '-p'], { maxBuffer: 30 * 1024 * 1024, timeout: 30_000 });
    fs.writeFileSync(target, buffer);
    return fs.existsSync(target) && fs.statSync(target).size > 1000;
  } catch (err) {
    log('screenshot failed', { error: err.message });
    return false;
  }
}
function dumpUi(serial) {
  try {
    adb(['-s', serial, 'shell', 'uiautomator', 'dump', '/sdcard/window.xml'], 20_000);
    return adb(['-s', serial, 'shell', 'cat', '/sdcard/window.xml'], 20_000);
  } catch { return ''; }
}

function fileHash(file) {
  try { return crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex'); } catch { return ''; }
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

function decodeXml(value) {
  return String(value || '')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function isSystemLabel(label) {
  const text = String(label || '').trim();
  if (!text) return true;
  if (/^[\d۰-۹]+\s*[:：]?[\d۰-۹]*$/.test(text)) return true; // clock
  if (/شارژ باتری|در حال شارژ|باتری،?\s*[\d۰-۹]+\s*درصد|\bBattery\b|Charging|\bAndroid\b/i.test(text)) return true;
  if (/^(Wait|Close app|باشه|بستن|AppFactory|ساخته‌شده با AppFactory)$/i.test(text)) return true;
  return false;
}

function focusedWindow(serial) {
  try {
    const dump = adb(['-s', serial, 'shell', 'dumpsys', 'window'], 20_000);
    const match = dump.match(/mCurrentFocus=Window\{[^}]*?\s([^\s}]+)\}/);
    return match ? match[1] : '';
  } catch { return ''; }
}

async function unlockDevice(serial) {
  try { adb(['-s', serial, 'shell', 'svc', 'power', 'stayon', 'true'], 10_000); } catch { /* optional */ }
  try { adb(['-s', serial, 'shell', 'settings', 'put', 'system', 'screen_off_timeout', '1800000'], 10_000); } catch { /* optional */ }
  try { adb(['-s', serial, 'shell', 'input', 'keyevent', 'KEYCODE_WAKEUP'], 10_000); } catch { /* optional */ }
  await wait(300);
  try { adb(['-s', serial, 'shell', 'wm', 'dismiss-keyguard'], 10_000); } catch { /* optional */ }
  try { adb(['-s', serial, 'shell', 'input', 'keyevent', '82'], 10_000); } catch { /* optional */ }
  await wait(300);
  try {
    const dump = adb(['-s', serial, 'shell', 'dumpsys', 'window'], 20_000);
    if (/mDreamingLockscreen=true|isStatusBarKeyguard=true|mShowingLockscreen=true|KeyguardServiceDelegate[\s\S]{0,200}showing=true/.test(dump)) {
      try { adb(['-s', serial, 'shell', 'input', 'swipe', '540', '1850', '540', '450', '280'], 15_000); } catch { /* optional */ }
      await wait(700);
    }
  } catch { /* optional */ }
}

function startApp(serial, packageName, activity) {
  try {
    if (activity) adb(['-s', serial, 'shell', 'am', 'start', '-n', activity], 20_000);
    else adb(['-s', serial, 'shell', 'monkey', '-p', packageName, '-c', 'android.intent.category.LAUNCHER', '1'], 30_000);
  } catch { /* best effort */ }
}

async function ensureForeground(serial, packageName, activity, opts = {}) {
  const tries = opts.tries || 10;
  for (let i = 0; i < tries; i++) {
    if (focusedWindow(serial).includes(packageName)) return true;
    if (i === 0) await unlockDevice(serial);
    if (i === 2 || i === 5) {
      if (opts.relaunch) {
        try { adb(['-s', serial, 'shell', 'am', 'force-stop', packageName], 15_000); } catch { /* ignore */ }
        await wait(250);
      }
      startApp(serial, packageName, activity);
    }
    await wait(380);
  }
  return focusedWindow(serial).includes(packageName);
}

async function installAndLaunch(serial, apkPath, packageName) {
  await unlockDevice(serial);
  try { adb(['-s', serial, 'uninstall', packageName], 30_000); } catch { /* not installed */ }
  adb(['-s', serial, 'install', '-r', '-t', apkPath], 180_000);
  let activity = '';
  try {
    const resolved = adb(['-s', serial, 'shell', 'cmd', 'package', 'resolve-activity', '--brief', packageName], 20_000).trim();
    const line = resolved.split('\n').pop() || '';
    if (line.includes('/')) activity = line.trim();
  } catch { /* fall through */ }
  if (!activity) {
    try {
      const badging = execFileSync(newestBuildTool('aapt'), ['dump', 'badging', apkPath], { encoding: 'utf8', timeout: 20_000 });
      const match = badging.match(/launchable-activity: name='([^']+)'/);
      if (match) activity = `${packageName}/${match[1]}`;
    } catch { /* ignore */ }
  }
  adb(['-s', serial, 'shell', 'am', 'force-stop', packageName], 20_000);
  await wait(250);
  startApp(serial, packageName, activity);
  await wait(350);
  return activity;
}

async function captureScreen(serial, shotsDir, name, seen, packageName) {
  if (packageName && !focusedWindow(serial).includes(packageName)) return null;
  const raw = path.join(shotsDir, `raw-${name}`);
  if (!capture(serial, raw)) return null;
  const out = path.join(shotsDir, name);
  if (!cropForStore(raw, out)) { try { fs.rmSync(raw, { force: true }); } catch { /* ignore */ } return null; }
  const hash = fileHash(out);
  if (!hash || seen.has(hash)) {
    try { fs.rmSync(raw, { force: true }); fs.rmSync(out, { force: true }); } catch { /* ignore */ }
    return null;
  }
  seen.add(hash);
  try { fs.rmSync(raw, { force: true }); } catch { /* ignore */ }
  return out;
}

/** Parse uiautomator XML into wintext nodes (for overlap checks) and clickable targets. */
function parseUi(serial) {
  const xml = dumpUi(serial);
  if (!xml) return { texts: [], targets: [], labels: [] };
  const roots = [];
  const stack = [];
  const tagRe = /<node\b([^>]*?)(\/?)>|<\/node>/g;
  let match;
  while ((match = tagRe.exec(xml))) {
    if (match[0] === '</node>') { stack.pop(); continue; }
    const attrs = match[1] || '';
    const selfClosing = match[2] === '/' || /\/\s*>$/.test(match[0]);
    const get = (name) => {
      const m = attrs.match(new RegExp(`\\b${name}="([^"]*)"`));
      return m ? decodeXml(m[1]) : '';
    };
    const b = get('bounds').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
    const node = {
      text: get('text'), desc: get('content-desc'), pkg: get('package'), clickable: get('clickable') === 'true',
      bounds: b ? { x1: Number(b[1]), y1: Number(b[2]), x2: Number(b[3]), y2: Number(b[4]) } : null,
      children: [],
    };
    if (stack.length) stack[stack.length - 1].children.push(node);
    else roots.push(node);
    if (!selfClosing) stack.push(node);
  }
  const texts = [];
  const targets = [];
  const collectLabels = (node, out, depth = 0) => {
    if (depth > 12) return out;
    if (node.text) out.push(node.text.trim());
    if (node.desc) out.push(node.desc.trim());
    for (const child of node.children) collectLabels(child, out, depth + 1);
    return out;
  };
  const walk = (node) => {
    const pkg = node.pkg || '';
    const b = node.bounds;
    if (b && !/systemui|launcher/i.test(pkg)) {
      const label = (node.text || node.desc || '').trim();
      if (label && label.length >= 2 && b.x2 - b.x1 >= 20 && b.y2 - b.y1 >= 14 && b.y2 > 96 && !isSystemLabel(label)) {
        if (!texts.some(t => t.label === label && t.x1 === b.x1 && t.y1 === b.y1 && t.x2 === b.x2 && t.y2 === b.y2)) {
          texts.push({ label, x1: b.x1, y1: b.y1, x2: b.x2, y2: b.y2 });
        }
      }
      if (node.clickable && b.y2 > 96 && (b.x2 - b.x1) >= 30 && (b.y2 - b.y1) >= 30) {
        const area = (b.x2 - b.x1) * (b.y2 - b.y1);
        if (area < 1080 * 1920 * 0.85) {
          const labels = Array.from(new Set(collectLabels(node, []).filter(Boolean))).filter(item => !isSystemLabel(item));
          const label = labels.join(' ').trim();
          if (label) {
            const x = Math.round((b.x1 + b.x2) / 2);
            const y = Math.round((b.y1 + b.y2) / 2);
            if (!targets.some(t => Math.abs(t.x - x) < 14 && Math.abs(t.y - y) < 14 && t.label === label)) {
              targets.push({ label, x, y });
            }
          }
        }
      }
    }
    for (const child of node.children) walk(child);
  };
  for (const root of roots) walk(root);
  return { texts, targets, labels: texts.map(item => item.label) };
}

function uiSnapshot(serial) { return parseUi(serial); }
function uiNodes(serial) { return parseUi(serial).targets; }

function collectOverlaps(serial, sink) {
  try {
    const { texts } = parseUi(serial);
    for (let i = 0; i < texts.length; i++) {
      for (let j = i + 1; j < texts.length; j++) {
        const a = texts[i]; const b = texts[j];
        if (a.label === b.label) continue;
        const brandRe = /ARION \(Amiraligrr|ARION logo|^ARION$|Powered by ARION/i;
        if (brandRe.test(a.label) && brandRe.test(b.label)) continue;
        const ix = Math.max(0, Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1));
        const iy = Math.max(0, Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1));
        if (!ix || !iy) continue;
        const overlap = ix * iy;
        const minArea = Math.min((a.x2 - a.x1) * (a.y2 - a.y1), (b.x2 - b.x1) * (b.y2 - b.y1));
        if (minArea > 0 && overlap / minArea > 0.35) {
          const key = `${a.label.slice(0, 40)} ↔ ${b.label.slice(0, 40)}`;
          if (!sink.some(item => item.pair === key)) sink.push({ pair: key, overlapPercent: Math.round((overlap / minArea) * 100) });
        }
      }
    }
  } catch { /* best effort */ }
}

async function bringToFront(serial, packageName, activity) {
  try {
    adb(['-s', serial, 'shell', 'am', 'force-stop', packageName], 20_000);
    await wait(250);
    startApp(serial, packageName, activity);
  } catch { /* best effort */ }
  await ensureForeground(serial, packageName, activity, { tries: 8 });
  await wait(2300);
}

async function tapNode(serial, node) {
  try { adb(['-s', serial, 'shell', 'input', 'tap', String(node.x), String(node.y)], 20_000); return true; } catch { return false; }
}

function scorePrimaryLabel(label) {
  const text = String(label || '');
  if (/ثبت دارو|افزودن دارو|داروی جدید|ثبت هزینه|افزودن هزینه|یادداشت جدید|کار جدید|ساخت سفر|سفر جدید|افزودن مخاطب|افزودن شهر|دانلود بسته|شروع کنیم/.test(text)) return 5;
  if (/^(ثبت|افزودن|جدید|ساخت|ایجاد|شروع کنیم|شروع کنید|Start|Create|New|Add)$/.test(text.trim())) return 4;
  if (/(ثبت|افزودن|جدید|ساخت|ایجاد|Add|Create|Start|New)/i.test(text) && !/تنظیمات|گزارش|تاریخچه|حذف|بازگشت|لغو|انصراف/.test(text)) return 3;
  if (/(شروع|جستجو|جست‌وجو|مشاهدهٔ نقشه|مشاهده نقشه)/.test(text) && !/رد کردن|بعدی/.test(text)) return 2;
  return 0;
}

async function captureFlow(serial, shotsDir, prefix, seen, packageName, activity, maxShots = 10, overlapSink = []) {
  const shots = [];
  const interactions = { primaryTapped: false, primaryChanged: false, onboardingCompleted: false };
  // First frame: app intro/loading (AppIntro shows ARION branding for ~2s).
  const intro = await captureScreen(serial, shotsDir, `${prefix}00-intro.png`, seen, packageName);
  if (intro) shots.push(intro);
  await wait(2200);
  try {
    const xml = dumpUi(serial);
    if (/isn't responding|Wait|Close app|responding/i.test(xml) && !focusedWindow(serial).includes(packageName)) {
      await wait(800);
    }
  } catch { /* optional */ }
  // First-run onboarding: capture it as an important store shot, then complete it.
  let snap = uiSnapshot(serial);
  const onboarding = snap.targets.some(n => /^(رد کردن|بعدی|شروع کنیم|Skip|Next)$/.test(n.label))
    && (snap.labels.some(l => /از\s*[۰-۹0-9]+\s*از/.test(l)) || snap.targets.some(n => /رد کردن/.test(n.label)));
  if (onboarding) {
    const onb = await captureScreen(serial, shotsDir, `${prefix}01-onboarding.png`, seen, packageName);
    if (onb) { shots.push(onb); collectOverlaps(serial, overlapSink); }
    for (let step = 0; step < 6 && shots.length < maxShots; step++) {
      const current = uiSnapshot(serial);
      const action = current.targets.find(n => /^(بعدی|شروع کنیم|Skip|Next|Get started|رد کردن)$/.test(n.label))
        || current.targets.find(n => /(بعدی|شروع کنیم|رد کردن)/.test(n.label) && n.label.length < 30);
      if (!action) break;
      const wasFinish = /شروع کنیم|Get started/.test(action.label);
      const wasSkip = /رد کردن|Skip/.test(action.label);
      await tapNode(serial, action);
      await wait(wasFinish ? 1000 : 650);
      if (wasFinish || wasSkip) { interactions.onboardingCompleted = true; break; }
      if (step === 0 && shots.length < maxShots) {
        // A second onboarding step adds useful context to store screenshots.
        const second = await captureScreen(serial, shotsDir, `${prefix}01-onboarding-step2.png`, seen, packageName);
        if (second) { shots.push(second); collectOverlaps(serial, overlapSink); }
      }
    }
    await wait(900);
  }
  await ensureForeground(serial, packageName, activity, { tries: 4 });
  const home = await captureScreen(serial, shotsDir, `${prefix}02-home.png`, seen, packageName);
  if (home) { shots.push(home); collectOverlaps(serial, overlapSink); }
  const secondaryPattern = /(تنظیمات|گزارش|تاریخچه|آمار|پروفایل|بیشتر|درباره|Options|Settings|Reports|History|Profile)/i;
  let nodes = uiNodes(serial);
  const primaries = nodes
    .filter(node => scorePrimaryLabel(node.label) > 0)
    .sort((a, b) => scorePrimaryLabel(b.label) - scorePrimaryLabel(a.label));
  for (const primary of primaries.slice(0, 3)) {
    if (shots.length >= maxShots) break;
    interactions.primaryTapped = true;
    await tapNode(serial, primary);
    await wait(1900);
    const editor = await captureScreen(serial, shotsDir, `${prefix}03-action.png`, seen, packageName);
    if (editor) { shots.push(editor); collectOverlaps(serial, overlapSink); interactions.primaryChanged = true; break; }
    await wait(900);
  }
  if (shots.length < maxShots) {
    // Open a secondary screen (settings/history/report) without resetting onboarding state.
    await bringToFront(serial, packageName, activity);
    const fresh = uiSnapshot(serial);
    const secondaries = fresh.targets
      .filter(node => secondaryPattern.test(node.label) && !/بازگشت|close|حذف/i.test(node.label) && node.label.length < 60)
      .sort((a, b) => Number(/تنظیمات|settings/i.test(b.label)) - Number(/تنظیمات|settings/i.test(a.label)));
    for (const secondary of secondaries.slice(0, 3)) {
      if (shots.length >= maxShots) break;
      await tapNode(serial, secondary);
      await wait(2000);
      const detail = await captureScreen(serial, shotsDir, `${prefix}04-section.png`, seen, packageName);
      if (detail) { shots.push(detail); collectOverlaps(serial, overlapSink); break; }
    }
  }
  let guard = 0;
  let misses = 0;
  while (shots.length < maxShots && guard < 9 && misses < 3) {
    guard++;
    try { adb(['-s', serial, 'shell', 'input', 'swipe', '540', '1850', '540', '700', '380'], 20_000); } catch { break; }
    await wait(1400);
    const shot = await captureScreen(serial, shotsDir, `${prefix}0${shots.length + 1}-scroll.png`, seen, packageName);
    if (shot) { shots.push(shot); collectOverlaps(serial, overlapSink); misses = 0; }
    else misses += 1;
  }
  return { shots, interactions };
}

function crashLines(serial, packageName) {
  const out = [];
  try {
    const raw = adb(['-s', serial, 'logcat', '-d', '-t', '2500', '-v', 'brief'], 30_000);
    for (const line of raw.split('\n')) {
      if (!/FATAL EXCEPTION|AndroidRuntime|ANR in|has died|Process:\s/.test(line)) continue;
      if (!new RegExp(packageName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(line) && !/ANR in/.test(line)) continue;
      const clean = line.replace(/\s+/g, ' ').trim().slice(0, 300);
      if (clean && !out.includes(clean)) out.push(clean);
    }
  } catch { /* best effort */ }
  try {
    const pid = adb(['-s', serial, 'shell', 'pidof', packageName], 10_000).trim();
    if (!pid) out.push('پروسهٔ اپ پس از تست زنده نبود (احتمال کرش یا بسته‌شدن)');
  } catch { /* ignore */ }
  return out;
}

async function testOnDevice(workspace, apkPath, packageName) {
  const serial = await ensureDevice();
  if (!serial) return { ok: false, error: 'هیچ گوشی یا امولاتوری وصل نیست', screenshots: [], overlaps: [], crashes: [], interactions: {}, foregroundOk: false, device: null };
  const shotsDir = path.join(workspace, 'screenshots');
  fs.mkdirSync(shotsDir, { recursive: true });
  const seen = new Set();
  const overlaps = [];
  try {
    await unlockDevice(serial);
    try { adb(['-s', serial, 'shell', 'settings', 'put', 'global', 'hide_error_dialogs', '1'], 10_000); } catch { /* optional */ }
    try { adb(['-s', serial, 'shell', 'settings', 'put', 'global', 'show_first_crash_dialog', '0'], 10_000); } catch { /* optional */ }
    try { adb(['-s', serial, 'logcat', '-c'], 15_000); } catch { /* optional */ }
    let activeSerial = serial;
    let activeActivity = '';
    let fallbackNote = '';
    let foregroundOk = false;
    try {
      const activity = await installAndLaunch(serial, apkPath, packageName);
      activeActivity = activity;
      foregroundOk = await ensureForeground(serial, packageName, activity, { tries: 10, relaunch: true });
      if (!foregroundOk) throw new Error('اپ روی دستگاه به foreground نیامد (قفل صفحه یا کرش)');
    } catch (err) {
      fallbackNote = err.message.slice(-1200);
      const emulator = await ensureEmulator();
      if (!emulator) throw new Error(`اجرای اپ ممکن نشد: ${String(err.message || err).slice(0, 500)}`);
      activeActivity = await installAndLaunch(emulator, apkPath, packageName);
      activeSerial = emulator;
      foregroundOk = await ensureForeground(emulator, packageName, activeActivity, { tries: 10, relaunch: true });
      if (!foregroundOk) throw new Error('اپ روی امولاتور Genymotion هم به foreground نیامد.');
    }
    if (!foregroundOk) throw new Error('اپ در صفحهٔ foreground اجرا نشد');
    const flow = await captureFlow(activeSerial, shotsDir, activeSerial === serial ? '' : 'genymotion-', seen, packageName, activeActivity, 10, overlaps);
    let shots = flow.shots;
    if (shots.length < 5) {
      try {
        await bringToFront(activeSerial, packageName, activeActivity);
        const extraShot = await captureScreen(activeSerial, shotsDir, `${activeSerial === serial ? '' : 'genymotion-'}extra.png`, seen, packageName);
        if (extraShot) shots = shots.concat([extraShot]);
      } catch (err) { log('extra screenshot failed', { error: err.message }); }
    }
    const crashes = crashLines(activeSerial, packageName);
    return { ok: shots.length > 0 && crashes.length === 0, device: activeSerial, screenshots: shots, overlaps, crashes, interactions: flow.interactions, foregroundOk, error: crashes.length ? `کرش/خطای اجرا: ${crashes[0]}` : (shots.length === 0 ? 'هیچ اسکرین‌شات سالمی از اپ گرفته نشد' : (fallbackNote || null)) };
  } catch (err) {
    return { ok: false, device: serial, screenshots: [], overlaps, crashes: [], interactions: {}, foregroundOk: false, error: err.message };
  }
}

function runMyketPanel(payload) {
  return new Promise(resolve => {
    const script = path.join(SCRIPT_DIR, 'myket-publish.mjs');
    if (!fs.existsSync(script)) return resolve({ ok: false, stage: 'runner', message: 'myket-publish.mjs not found' });
    const env = { ...process.env };
    const extraRoots = ['/usr/lib/node_modules', '/usr/local/lib/node_modules', path.join(HOME, '.npm-global', 'lib', 'node_modules'), path.join(HOME, 'AppData', 'Roaming', 'npm', 'node_modules')];
    try {
      const root = (IS_WIN ? execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm root -g'], { encoding: 'utf8', timeout: 10_000 }) : execFileSync('npm', ['root', '-g'], { encoding: 'utf8', timeout: 10_000 })).trim();
      if (root) extraRoots.unshift(root);
    } catch { /* optional */ }
    env.NODE_PATH = [env.NODE_PATH, ...extraRoots].filter(Boolean).join(path.delimiter);
    const child = spawn(process.execPath, [script], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let done = false;
    const finish = result => { if (done) return; done = true; clearTimeout(timer); resolve(result); };
    const timer = setTimeout(() => {
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      finish({ ok: false, stage: 'timeout', message: 'عامل پنل مایکت بیش از زمان مجاز طول کشید' });
    }, 11 * 60_000);
    child.stdout.on('data', chunk => { stdout += String(chunk); if (stdout.length > 400_000) stdout = stdout.slice(-200_000); });
    child.stderr.on('data', chunk => { stderr += String(chunk); if (stderr.length > 200_000) stderr = stderr.slice(-100_000); });
    child.on('error', err => finish({ ok: false, stage: 'spawn', message: err.message }));
    child.on('close', () => {
      let parsed = null;
      try {
        const line = stdout.trim().split(/\n/).filter(Boolean).pop() || '';
        parsed = JSON.parse(line);
      } catch { /* fallback below */ }
      if (!parsed) parsed = { ok: false, stage: 'parse', message: (stderr || stdout || 'پاسخ نامعتبر از عامل پنل').slice(-500) };
      if (Array.isArray(parsed.log) && parsed.log.every(item => typeof item === 'object')) {
        parsed.log = parsed.log.filter(item => item && item.stage).map(item => String(item.stage)).slice(-20);
      }
      finish(parsed);
    });
    child.stdin.end(JSON.stringify(payload || {}));
  });
}

function httpProbe(port, path = '/api/info') {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port, path, timeout: 1800 }, res => { res.resume(); resolve(true); });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    req.on('error', () => resolve(false));
  });
}

function opencodeServicePort() {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(HOME, '.config', 'opencode', 'service.json'), 'utf8'));
    if (raw.port) return Number(raw.port);
  } catch { /* default */ }
  return 12483;
}

async function ensureOpencodeService() {
  const port = opencodeServicePort();
  if (await httpProbe(port)) return { ok: true, already: true, port };
  const opencodeCandidates = IS_WIN
    ? [path.join(HOME, '.opencode', 'bin', 'opencode.exe'), path.join(HOME, '.opencode', 'bin', 'opencode.cmd'), 'opencode.cmd', 'opencode.exe']
    : [path.join(HOME, '.opencode', 'bin', 'opencode'), 'opencode'];
  const bin = opencodeCandidates.find(candidate => { try { return path.isAbsolute(candidate) && fs.existsSync(candidate); } catch { return false; } }) || opencodeCandidates[opencodeCandidates.length - 1];
  try {
    const logFile = path.join(HOME, '.local', 'share', 'appfactory', 'logs', 'opencode.log');
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const out = fs.openSync(logFile, 'a');
    const child = spawn(bin, ['serve', '--service'], {
      cwd: HOME, env: { ...process.env, HOME, ANDROID_AVD_HOME: path.join(BUILDS_ROOT, '.no-avd') }, detached: true, stdio: ['ignore', out, out], shell: IS_WIN,
    });
    child.unref();
    log('opencode service restart requested', { port, bin, pid: child.pid });
  } catch (err) {
    return { ok: false, error: err.message, port };
  }
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 1000));
    if (await httpProbe(port)) return { ok: true, started: true, port };
  }
  return { ok: false, started: false, port, error: 'opencode did not become ready in time' };
}

async function freeMemoryNow() {
  let stopped = false;
  const killedAvds = killForbiddenAvds();
  if (busyTestQueue === 0) {
    try {
      if (fs.existsSync(GMTOOL)) {
        execFileSync(GMTOOL, ['admin', 'stop', GENYMOTION_DEVICE], { encoding: 'utf8', timeout: 45_000 });
        stopped = true;
      } else {
        try { adb(['-s', GENYMOTION_SERIAL, 'emu', 'kill'], 10_000); stopped = true; } catch { /* optional */ }
      }
    } catch { /* emulator was not running */ }
  }
  const stoppedGradle = stopIdleGradleDaemons();
  return { ok: true, stoppedEmulator: stopped, busyTests: busyTestQueue, killedAvds, stoppedGradle };
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/health') {
    const available = fs.existsSync(path.join(SDK, 'platforms'));
    return send(res, available ? 200 : 503, { ok: available, service: 'appfactory-build-runner', platform: process.platform, sdk: SDK, busy: activeBuilds > 0, activeBuilds, maxBuilds: MAX_CONCURRENT_BUILDS });
  }
  if (req.method !== 'POST' || !['/build', '/init', '/test', '/icon', '/install', '/myket/deploy', '/agent/keys', '/opencode/ensure', '/memory/free', '/capacity'].includes(req.url)) return send(res, 404, { ok: false, error: 'not found' });
  if (!authorized(req)) return send(res, 401, { ok: false, error: 'unauthorized' });
  let raw = '';
  req.setEncoding('utf8');
  req.on('data', chunk => { raw += chunk; if (raw.length > 100_000) req.destroy(); });
  req.on('end', async () => {
    let body;
    try { body = JSON.parse(raw); } catch { return send(res, 400, { ok: false, error: 'invalid json' }); }
    if (req.url === '/opencode/ensure') {
      const result = await ensureOpencodeService();
      log('opencode ensure', result);
      return send(res, result.ok ? 200 : 503, result);
    }
    if (req.url === '/memory/free') {
      const result = await freeMemoryNow();
      log('memory free requested', result);
      return send(res, 200, result);
    }
    if (req.url === '/capacity') {
      const requested = Number(body.maxConcurrentBuilds);
      if (Number.isFinite(requested) && requested >= 1) {
        MAX_CONCURRENT_BUILDS = Math.max(1, Math.min(16, Math.floor(requested)));
        log('build capacity updated', { maxBuilds: MAX_CONCURRENT_BUILDS });
      }
      return send(res, 200, { ok: true, maxBuilds: MAX_CONCURRENT_BUILDS, platform: process.platform });
    }
    if (req.url === '/agent/keys') {
      const result = await new Promise(resolve => {
        const script = path.join(SCRIPT_DIR, 'key-agent.mjs');
        const env = { ...process.env };
        const extraRoots = ['/usr/lib/node_modules', '/usr/local/lib/node_modules', path.join(HOME, '.npm-global', 'lib', 'node_modules'), path.join(HOME, 'AppData', 'Roaming', 'npm', 'node_modules')];
        try { const root = (IS_WIN ? execFileSync(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm root -g'], { encoding: 'utf8', timeout: 10_000 }) : execFileSync('npm', ['root', '-g'], { encoding: 'utf8', timeout: 10_000 })).trim(); if (root) extraRoots.unshift(root); } catch { /* optional */ }
        env.NODE_PATH = [env.NODE_PATH, ...extraRoots].filter(Boolean).join(path.delimiter);
        const child = spawn(process.execPath, [script], { env, stdio: ['pipe', 'pipe', 'pipe'] });
        let stdout = ''; let stderr = ''; let done = false;
        const finish = value => { if (done) return; done = true; clearTimeout(timer); resolve(value); };
        const timer = setTimeout(() => { try { child.kill('SIGTERM'); } catch { /* ignore */ } finish({ ok: false, stage: 'timeout', message: 'عامل وب بیش از زمان مجاز طول کشید' }); }, 9 * 60_000);
        child.stdout.on('data', c => { stdout += String(c); if (stdout.length > 300_000) stdout = stdout.slice(-150_000); });
        child.stderr.on('data', c => { stderr += String(c); if (stderr.length > 100_000) stderr = stderr.slice(-50_000); });
        child.on('error', err => finish({ ok: false, stage: 'spawn', message: err.message }));
        child.on('close', () => {
          let parsed = null;
          try { parsed = JSON.parse(stdout.trim().split(/\n/).filter(Boolean).pop() || ''); } catch { /* fallback */ }
          finish(parsed || { ok: false, stage: 'parse', message: (stderr || stdout || 'پاسخ نامعتبر از عامل وب').slice(-400) });
        });
        child.stdin.end(JSON.stringify(body || {}));
      });
      log('key agent finished', { requestId: body.requestId || null, provider: body.provider || null, ok: Boolean(result.ok), stage: result.stage || null });
      return send(res, 200, result);
    }
    if (req.url === '/myket/deploy') {
      log('myket deploy started', { buildId: body.buildId || null, packageName: body.packageName || null });
      const result = await runMyketPanel(body);
      log('myket deploy finished', { buildId: body.buildId || null, ok: Boolean(result.ok), stage: result.stage || null, needsOtp: Boolean(result.needsOtp) });
      return send(res, 200, result);
    }
    if (req.url === '/icon') {
      const workspace = validWorkspace(typeof body.workspace === 'string' ? body.workspace : '');
      if (!workspace) return send(res, 400, { ok: false, error: 'invalid workspace' });
      try {
        const iconPath = applyIcon(workspace, body.appName, body.colors, body.category);
        log('launcher icon generated', { workspace, iconPath });
        return send(res, 200, { ok: true, iconPath });
      } catch (err) {
        log('launcher icon failed', { workspace, error: err.message });
        return send(res, 500, { ok: false, error: err.message });
      }
    }
    if (req.url === '/install') {
      const apk = validApk(typeof body.apkPath === 'string' ? body.apkPath : '');
      if (!apk) return send(res, 400, { ok: false, error: 'APK must be inside the AppFactory builds or exports directory' });
      const serial = await ensureDevice();
      if (!serial) return send(res, 503, { ok: false, error: 'هیچ گوشی یا امولاتوری وصل نیست' });
      try {
        const install = adb(['-s', serial, 'install', '-r', '-t', apk], 180_000);
        log('APK installed on device', { serial, apk });
        return send(res, 200, { ok: true, device: serial, output: install.slice(-4000) });
      } catch (err) {
        log('APK install failed', { serial, error: err.message });
        return send(res, 200, { ok: false, device: serial, error: err.message });
      }
    }
    if (req.url === '/test') {
      const workspace = validWorkspace(typeof body.workspace === 'string' ? body.workspace : '');
      if (!workspace) return send(res, 400, { ok: false, error: 'invalid workspace' });
      const apk = typeof body.apkPath === 'string' ? body.apkPath : '';
      if (!apk || !fs.existsSync(apk)) return send(res, 400, { ok: false, error: 'APK not found' });
      if (emulatorStopTimer) { clearTimeout(emulatorStopTimer); emulatorStopTimer = null; }
      busyTestQueue += 1;
      const runTest = async () => {
        try { return await testOnDevice(workspace, apk, String(body.packageName || '')); }
        finally { busyTestQueue = Math.max(0, busyTestQueue - 1); if (busyTestQueue === 0) scheduleEmulatorShutdown(); }
      };
      const result = await (testChain = testChain.then(runTest, runTest));
      log('device test finished', { workspace, ok: result.ok, screenshots: result.screenshots.length, device: result.device, crashes: result.crashes?.length || 0, error: result.error });
      return send(res, 200, result);
    }
    const workspace = validWorkspace(typeof body.workspace === 'string' ? body.workspace : '');
    if (!workspace) return send(res, 400, { ok: false, error: 'workspace must be a Gradle project under the AppFactory builds directory' });
    if (req.url === '/init') {
      try {
        if (!fs.existsSync(path.join(workspace, '.git'))) {
          execFileSync('git', ['init', '-q'], { cwd: workspace, timeout: 30_000 });
          log('build workspace git initialized', { workspace });
        }
        return send(res, 200, { ok: true });
      } catch (err) {
        return send(res, 500, { ok: false, error: err.message });
      }
    }
    if (activeBuilds >= MAX_CONCURRENT_BUILDS) return send(res, 429, { ok: false, error: `${MAX_CONCURRENT_BUILDS} builds are already running` });
    activeBuilds += 1;
    log('build started', { workspace, release: body.release !== false, activeBuilds });
    try {
      const result = await runGradle(workspace, body.release !== false);
      log('build finished', { workspace, code: result.code, durationMs: result.durationMs, apk: Boolean(result.apkPath), buildType: result.buildType });
      return send(res, 200, { ok: result.code === 0 && Boolean(result.apkPath), ...result });
    } catch (err) {
      return send(res, 500, { ok: false, error: err.message, output: String(err.stack || ''), apkPath: '' });
    } finally {
      activeBuilds = Math.max(0, activeBuilds - 1);
    }
  });
});
fs.mkdirSync(BUILDS_ROOT, { recursive: true });
server.listen(PORT, HOST, () => log('ready', { url: `http://${HOST}:${PORT}`, platform: process.platform, buildsRoot: BUILDS_ROOT, sdk: SDK, genymotion: GENYMOTION_SERIAL, device: GENYMOTION_DEVICE, maxBuilds: MAX_CONCURRENT_BUILDS }));
try { killForbiddenAvds(); } catch { /* best effort */ }
setInterval(() => { try { killForbiddenAvds(); } catch { /* best effort */ } }, 15_000).unref?.();
