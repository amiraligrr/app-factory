#!/usr/bin/env node
/**
 * AppFactory AI — Distributed Worker Agent (Windows / Linux / macOS)
 *
 * Registers this machine with the central AppFactory server using a one-time
 * enrollment token, reports hardware/telemetry, probes OpenCode memory/CPU
 * capacity, claims role-based tasks from the adaptive scheduler, and executes
 * them locally with OpenCode and the host Android build environment.
 *
 * Credentials are stored only in ~/.config/appfactory/worker.json (0600) and
 * are never printed or logged.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const IS_WIN = process.platform === 'win32';
const HOME = os.homedir();
const CONFIG_FILE = process.env.APPFACTORY_WORKER_CONFIG || path.join(HOME, '.config', 'appfactory', 'worker.json');
const BUILDS_ROOT = path.resolve(process.env.APPFACTORY_BUILDS_DIR || path.join(HOME, 'AppFactoryBuilds'));
const EXPORTS_ROOT = path.resolve(process.env.APPFACTORY_EXPORTS_DIR || path.join(HOME, 'Desktop', 'AppFactoryApps'));
const WORKER_VERSION = '1.0.0';
const ALL_ROLES = [
  'market_research', 'idea_discovery', 'idea_validation', 'product_planning',
  'ui_ux_design', 'android_development', 'backend_development', 'content_generation',
  'qa_testing', 'screenshot_generation', 'monetization_setup', 'store_publishing', 'maintenance',
];
const CATEGORY_PALETTES = {
  finance: ['#0F766E', '#F59E0B'], health: ['#0EA5E9', '#22C55E'], travel: ['#2563EB', '#F97316'],
  productivity: ['#7C3AED', '#06B6D4'], education: ['#4F46E5', '#EC4899'], lifestyle: ['#DB2777', '#8B5CF6'],
  utility: ['#8B5CF6', '#00D9FF'], food: ['#EA580C', '#FACC15'], game: ['#9333EA', '#F43F5E'],
  entertainment: ['#E11D48', '#8B5CF6'], social: ['#2563EB', '#22D3EE'], other: ['#8B5CF6', '#00D9FF'],
};

function log(message, extra = {}) {
  try { console.log(JSON.stringify({ ts: new Date().toISOString(), service: 'appfactory-worker', message, ...extra })); } catch { /* ignore */ }
}
function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function clamp(n, min, max) { return Math.max(min, Math.min(max, n)); }
function safeJson(value, fallback = null) { try { return JSON.parse(value); } catch { return fallback; } }
function dirSizeFiles(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? dirSizeFiles(full) : [full];
    });
  } catch { return []; }
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) { out._.push(arg); continue; }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (next && !next.startsWith('--')) { out[key] = next; i++; } else out[key] = true;
  }
  return out;
}

function printHelp() {
  console.log(`AppFactory Worker Agent ${WORKER_VERSION}

Usage:
  node scripts/worker-agent.mjs --central https://your-server:8088 --enroll <ENROLL_TOKEN> --name "My PC"
  node scripts/worker-agent.mjs --start   # after the first registration

Options:
  --central <url>     Central AppFactory URL (e.g. http://192.168.1.20:8088 or https://factory.example.com)
  --enroll <token>    One-time enrollment token created from Dashboard -> Worker Network
  --name <name>       Friendly device name
  --model <model>     OpenCode model (default: opencode-go/deepseek-v4.1-flash#low)
  --probe             Force an OpenCode capacity probe on startup
  --no-probe          Skip the first-run capacity probe
  --once              Send heartbeat + sync once and exit (testing)
  --config <file>     Custom worker config path
  --help              Show this help

Environment:
  APPFACTORY_WORKER_MODEL     Override model
  APPFACTORY_OPENCODE_BIN     Override opencode executable
  APPFACTORY_ANDROID_SDK      Android SDK folder
  APPFACTORY_PYTHON           Python executable (default: python3 on Linux/macOS, python on Windows)
  APPFACTORY_WORKER_ROLES     Comma-separated roles to advertise (default: all)
  APPFACTORY_WORKER_NO_PROBE  Set to 1 to skip probe
`);
}

function loadWorkerConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8')); } catch { return null; }
}
function saveWorkerConfig(config) {
  fs.mkdirSync(path.dirname(CONFIG_FILE), { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), { mode: 0o600 });
  try { fs.chmodSync(CONFIG_FILE, 0o600); } catch { /* best effort */ }
}

function osName() {
  if (process.platform === 'win32') return 'Windows';
  if (process.platform === 'darwin') return 'macOS';
  if (process.platform === 'linux') return 'Linux';
  return process.platform;
}

function detectSdk() {
  const candidates = [
    process.env.APPFACTORY_ANDROID_SDK,
    process.env.ANDROID_HOME,
    process.env.ANDROID_SDK_ROOT,
    path.join(HOME, 'Android', 'Sdk'),
    path.join(HOME, 'AppData', 'Local', 'Android', 'Sdk'),
    path.join(HOME, 'Library', 'Android', 'sdk'),
    'C:\\Android\\Sdk',
  ].filter(Boolean);
  return candidates.find(c => { try { return fs.existsSync(path.join(c, 'platform-tools')); } catch { return false; } })
    || candidates.find(c => { try { return fs.existsSync(c); } catch { return false; } })
    || path.join(HOME, 'Android', 'Sdk');
}

function detectGenymotion() {
  const candidates = [
    process.env.APPFACTORY_GENYMOTION_DIR,
    path.join(HOME, 'genymotion', 'genymotion'),
    'C:\\Program Files\\Genymobile\\Genymotion',
    'C:\\Program Files\\Genymotion',
    'C:\\Program Files (x86)\\Genymobile\\Genymotion',
    '/Applications/Genymotion.app/Contents/MacOS',
  ].filter(Boolean);
  const dir = candidates.find(c => { try { return fs.existsSync(path.join(c, IS_WIN ? 'gmtool.exe' : 'gmtool')); } catch { return false; } });
  return dir || '';
}

function detectOpencodeBin() {
  if (process.env.APPFACTORY_OPENCODE_BIN) return process.env.APPFACTORY_OPENCODE_BIN;
  const candidates = [
    path.join(HOME, '.opencode', 'bin', IS_WIN ? 'opencode.exe' : 'opencode'),
    path.join(HOME, '.local', 'bin', 'opencode'),
    path.join(HOME, 'AppData', 'Roaming', 'npm', 'opencode.cmd'),
    '/usr/local/bin/opencode',
    IS_WIN ? 'opencode.cmd' : 'opencode',
  ];
  return candidates.find(c => { try { return path.isAbsolute(c) ? fs.existsSync(c) : true; } catch { return false; } }) || (IS_WIN ? 'opencode.cmd' : 'opencode');
}

function pythonBin() {
  return process.env.APPFACTORY_PYTHON || (IS_WIN ? 'python' : 'python3');
}

function readMemInfo() {
  if (process.platform === 'linux') {
    try {
      const raw = fs.readFileSync('/proc/meminfo', 'utf8');
      const values = new Map();
      for (const line of raw.split('\n')) {
        const m = line.match(/^(\w+):\s+(\d+)\s*kB/);
        if (m) values.set(m[1], Number(m[2]));
      }
      const kbToMb = (kb = 0) => Math.round(kb / 1024);
      const total = kbToMb(values.get('MemTotal') || os.totalmem() / 1024);
      const available = kbToMb(values.get('MemAvailable') || values.get('MemFree') || os.freemem() / 1024);
      const swapTotal = kbToMb(values.get('SwapTotal') || 0);
      const swapFree = kbToMb(values.get('SwapFree') || 0);
      return { totalMb: total, availableMb: available, usedMb: total - available, swapTotalMb: swapTotal, swapUsedMb: swapTotal - swapFree };
    } catch { /* fallthrough */ }
  }
  const totalMb = Math.round(os.totalmem() / (1024 * 1024));
  const availableMb = Math.round(os.freemem() / (1024 * 1024));
  return { totalMb, availableMb, usedMb: totalMb - availableMb, swapTotalMb: 0, swapUsedMb: 0 };
}

function readCpuSample() {
  if (process.platform === 'linux') {
    try {
      const parts = (fs.readFileSync('/proc/stat', 'utf8').split('\n')[0] || '').trim().split(/\s+/).slice(1).map(Number);
      return { idle: (parts[3] || 0) + (parts[4] || 0), total: parts.reduce((a, b) => a + (Number.isFinite(b) ? b : 0), 0) };
    } catch { /* fallthrough */ }
  }
  let idle = 0, total = 0;
  for (const cpu of os.cpus()) {
    const t = cpu.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

function listOpenCodeProcesses() {
  const result = { count: 0, rssMb: 0 };
  try {
    if (process.platform === 'linux') {
      for (const pid of fs.readdirSync('/proc').filter(p => /^\d+$/.test(p))) {
        try {
          const comm = fs.readFileSync(`/proc/${pid}/comm`, 'utf8').trim();
          const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
          if (!/opencode/i.test(comm) && !/(^|\s|\/)opencode(\s|$)/i.test(cmd)) continue;
          const status = fs.readFileSync(`/proc/${pid}/status`, 'utf8');
          const m = status.match(/^VmRSS:\s+(\d+)\s*kB/m);
          result.count++;
          result.rssMb += Math.round(Number(m ? m[1] : 0) / 1024);
        } catch { /* process exited */ }
      }
    } else if (IS_WIN) {
      try {
        const out = execFileSync('tasklist', ['/FI', 'IMAGENAME eq opencode.exe', '/FO', 'CSV', '/NH'], { encoding: 'utf8', timeout: 4000, windowsHide: true });
        for (const line of out.split('\n')) {
          if (!/opencode/i.test(line)) continue;
          const cols = line.split('","').map(c => c.replace(/^"|"$/g, ''));
          if (cols.length >= 5) {
            const mem = Number(String(cols[4]).replace(/[^0-9]/g, '')) / 1024; // KB -> MB
            result.count++; result.rssMb += Math.round(mem);
          }
        }
      } catch { /* ignore */ }
    } else {
      try {
        const out = execFileSync('ps', ['-axo', 'rss=,command='], { encoding: 'utf8', timeout: 4000 });
        for (const line of out.split('\n')) {
          if (!/opencode/i.test(line) || /worker-agent\.mjs/.test(line)) continue;
          const m = line.trim().match(/^(\d+)\s+/);
          if (m) { result.count++; result.rssMb += Math.round(Number(m[1]) / 1024); }
        }
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  return result;
}

function freeDiskGb() {
  try {
    const stats = fs.statfsSync(HOME);
    return Math.round((Number(stats.bavail) * Number(stats.bsize) / (1024 ** 3)) * 10) / 10;
  } catch { return null; }
}

const initialState = {
  cpuSample: null,
  cpuPercent: 0,
  telemetryCache: null,
  telemetryAt: 0,
  runningTasks: new Map(),
  stopping: false,
};

function collectHardware() {
  const threads = Math.max(1, typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length);
  const mem = readMemInfo();
  const agentsByRam = Math.max(1, Math.floor((mem.totalMb - 3072) / 2560));
  const agentsByCpu = Math.max(1, Math.floor(threads / 2));
  const recommendedAgents = clamp(Math.min(agentsByRam, agentsByCpu), 1, 16);
  return {
    platform: process.platform,
    osName: osName(),
    osVersion: os.release(),
    arch: process.arch,
    hostname: os.hostname(),
    cpuModel: os.cpus()[0]?.model?.trim() || 'Unknown CPU',
    cpuThreads: threads,
    totalMemMb: mem.totalMb,
    availableMemMb: mem.availableMb,
    freeDiskGb: freeDiskGb(),
    recommendedAgents,
    sdkPath: detectSdk(),
    genymotionDir: detectGenymotion(),
    python: pythonBin(),
    opencodeBin: detectOpencodeBin(),
    collectedAt: Date.now(),
  };
}

function collectTelemetry() {
  const now = Date.now();
  if (initialState.telemetryCache && now - initialState.telemetryAt < 1200) return initialState.telemetryCache;
  const mem = readMemInfo();
  const cpu = readCpuSample();
  if (initialState.cpuSample && cpu.total > initialState.cpuSample.total) {
    const totalDelta = cpu.total - initialState.cpuSample.total;
    const idleDelta = cpu.idle - initialState.cpuSample.idle;
    initialState.cpuPercent = clamp(Math.round((1 - idleDelta / totalDelta) * 100), 0, 100);
  }
  initialState.cpuSample = cpu;
  const oc = listOpenCodeProcesses();
  const load = os.loadavg();
  const currentTasks = [...initialState.runningTasks.entries()].map(([id, info]) => ({ id, role: info.role, title: info.title, status: 'running', progress: info.progress || 0 }));
  const telemetry = {
    cpuPercent: initialState.cpuPercent,
    totalMemMb: mem.totalMb,
    availableMemMb: mem.availableMb,
    usedMemMb: mem.usedMb,
    swapTotalMb: mem.swapTotalMb,
    swapUsedMb: mem.swapUsedMb,
    swapPercent: mem.swapTotalMb ? Math.round((mem.swapUsedMb / mem.swapTotalMb) * 100) : 0,
    opencodeRssMb: oc.rssMb,
    opencodeProcesses: oc.count,
    activeOpencode: initialState.runningTasks.size,
    nodeRssMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
    activeTasks: initialState.runningTasks.size,
    diskFreeGb: freeDiskGb(),
    load1: Number((load[0] || 0).toFixed(2)),
    load5: Number((load[1] || 0).toFixed(2)),
    networkOk: true,
    healthScore: initialState.stopping ? 40 : 100,
    currentTasks,
    queueDepth: 0,
  };
  initialState.telemetryCache = telemetry;
  initialState.telemetryAt = now;
  return telemetry;
}

async function postCentral(centralUrl, pathname, body, token, timeoutMs = 45_000) {
  const base = String(centralUrl || '').replace(/\/$/, '');
  try {
    const res = await fetch(`${base}${pathname}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { 'x-worker-token': token } : {}) },
      body: JSON.stringify(body || {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const text = await res.text();
    let json = {};
    try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text.slice(0, 500) }; }
    if (!res.ok) return { ok: false, status: res.status, error: json?.error?.message || json?.error || `HTTP ${res.status}`, data: json };
    return { ok: true, status: res.status, ...json };
  } catch (err) {
    return { ok: false, status: 0, error: (err && err.message) || String(err) };
  }
}

function collectTextFromJson(value, out = []) {
  if (typeof value === 'string') { out.push(value); return out; }
  if (Array.isArray(value)) { for (const item of value) collectTextFromJson(item, out); return out; }
  if (value && typeof value === 'object') {
    for (const [key, val] of Object.entries(value)) {
      if (['text', 'content', 'message', 'result', 'output', 'body'].includes(key)) collectTextFromJson(val, out);
      else if (typeof val === 'object') collectTextFromJson(val, out);
    }
  }
  return out;
}

function parseOpenCodeStdout(stdout) {
  const texts = [];
  for (const line of String(stdout || '').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === 'object') {
        const found = collectTextFromJson(obj, []);
        if (found.length) texts.push(found.join('\n'));
        else if (typeof obj.text === 'string') texts.push(obj.text);
      }
    } catch {
      if (!/^[\[{]/.test(trimmed) || trimmed.length < 4000) texts.push(trimmed);
    }
  }
  const combined = texts.join('\n').trim() || String(stdout || '').trim();
  return combined;
}

function extractJsonLoose(text) {
  const raw = String(text || '').trim();
  if (!raw) return null;
  const attempts = [raw];
  for (const fence of raw.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) attempts.push(fence[1].trim());
  for (const source of attempts) {
    try { return JSON.parse(source); } catch { /* continue */ }
    for (const openChar of ['{', '[']) {
      const closeChar = openChar === '{' ? '}' : ']';
      let start = source.indexOf(openChar);
      while (start !== -1) {
        let depth = 0; let inString = false; let escape = false; let end = -1;
        for (let i = start; i < source.length; i++) {
          const ch = source[i];
          if (inString) {
            if (escape) escape = false;
            else if (ch === '\\') escape = true;
            else if (ch === '"') inString = false;
            continue;
          }
          if (ch === '"') { inString = true; continue; }
          if (ch === openChar) depth++;
          else if (ch === closeChar) { depth--; if (depth === 0) { end = i; break; } }
        }
        if (end > start) {
          try { return JSON.parse(source.slice(start, end + 1)); } catch { /* try next */ }
        }
        start = source.indexOf(openChar, start + 1);
      }
    }
  }
  return null;
}

function runOpenCode({ prompt, message, cwd, model, agent, file, timeoutMs = 30 * 60_000, onProgress }) {
  return new Promise(resolve => {
    const bin = detectOpencodeBin();
    const args = ['run', '--standalone', '--format', 'json', '--auto'];
    if (model) args.push('--model', model);
    if (agent) args.push('--agent', agent);
    if (file) args.push('--file', file);
    args.push(message || prompt || '');
    const started = Date.now();
    let stdout = ''; let stderr = ''; let finished = false;
    let child;
    try {
      child = spawn(bin, args, {
        cwd: cwd || os.tmpdir(),
        env: { ...process.env },
        shell: IS_WIN && /\.(cmd|bat)$/i.test(bin),
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (err) {
      return resolve({ ok: false, text: '', parsed: null, error: err.message, durationMs: 0 });
    }
    const progressTimer = onProgress ? setInterval(() => { try { onProgress(); } catch { /* ignore */ } }, 15_000) : null;
    const timer = setTimeout(() => {
      if (finished) return;
      try { child.kill('SIGTERM'); } catch { /* ignore */ }
      setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } }, 5000).unref?.();
    }, timeoutMs);
    const finish = (result) => {
      if (finished) return; finished = true;
      clearTimeout(timer); if (progressTimer) clearInterval(progressTimer);
      resolve(result);
    };
    child.stdout.on('data', chunk => { stdout += String(chunk); if (stdout.length > 1_500_000) stdout = stdout.slice(-1_000_000); });
    child.stderr.on('data', chunk => { stderr += String(chunk); if (stderr.length > 400_000) stderr = stderr.slice(-200_000); });
    child.on('error', err => finish({ ok: false, text: '', parsed: null, error: err.message, durationMs: Date.now() - started }));
    child.on('close', code => {
      const text = parseOpenCodeStdout(stdout);
      const parsed = extractJsonLoose(text);
      if (code !== 0 && !text) {
        return finish({ ok: false, text, parsed, error: (stderr || stdout || `opencode exited with code ${code}`).slice(-1200), durationMs: Date.now() - started });
      }
      if (!text) return finish({ ok: false, text, parsed, error: (stderr || 'OpenCode returned no text').slice(-1200), durationMs: Date.now() - started });
      finish({ ok: true, text, parsed, error: '', stderr: stderr.slice(-1500), durationMs: Date.now() - started });
    });
  });
}

async function probeOpenCode(config, model) {
  const hardware = collectHardware();
  const before = listOpenCodeProcesses();
  let peakRss = before.rssMb;
  const timer = setInterval(() => {
    const current = listOpenCodeProcesses();
    peakRss = Math.max(peakRss, current.rssMb);
  }, 120);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'appfactory-probe-'));
  const started = Date.now();
  const result = await runOpenCode({ message: 'Reply with exactly: OK', cwd: tmpDir, model, timeoutMs: 75_000 });
  clearInterval(timer);
  try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
  const after = listOpenCodeProcesses();
  const peakDelta = Math.max(0, peakRss - before.rssMb);
  const measuredMb = peakDelta > 0 ? peakDelta : Math.max(0, after.rssMb - before.rssMb);
  const ok = result.ok;
  const usableMb = Math.max(0, hardware.availableMemMb - Math.max(512, Math.round(hardware.totalMemMb * 0.12)));
  const perSessionMb = Math.max(180, Math.round((measuredMb > 80 ? measuredMb : 320) * 1.35));
  const byMem = Math.max(1, Math.floor(usableMb / perSessionMb));
  const byCpu = Math.max(1, Math.floor(hardware.cpuThreads / 1.5));
  const testedMaxConcurrency = ok ? clamp(Math.min(byMem, byCpu), 1, 16) : 0;
  return {
    success: ok,
    testedMaxConcurrency,
    ramPerSessionMb: measuredMb,
    estimatedPerSessionMb: perSessionMb,
    cpuPercent: collectTelemetry().cpuPercent,
    durationMs: Date.now() - started,
    notes: ok ? `OpenCode OK; measured peak ${measuredMb} MB, safe concurrency ${testedMaxConcurrency}` : `Probe failed: ${result.error}`,
    error: ok ? '' : result.error,
  };
}

function findFreePort() {
  return 48000 + Math.floor(Math.random() * 1500);
}

async function startLocalRunner(hardware) {
  const port = findFreePort();
  const tokenValue = crypto.randomBytes(24).toString('hex');
  const env = {
    ...process.env,
    APPFACTORY_BUILD_RUNNER_PORT: String(port),
    APPFACTORY_RUNTIME_TOKEN: tokenValue,
    APPFACTORY_BUILDS_DIR: BUILDS_ROOT,
    APPFACTORY_EXPORTS_DIR: EXPORTS_ROOT,
    APPFACTORY_ANDROID_SDK: hardware.sdkPath || detectSdk(),
    APPFACTORY_GENYMOTION_DIR: hardware.genymotionDir || detectGenymotion(),
    APPFACTORY_GENYMOTION_DEVICE: process.env.APPFACTORY_GENYMOTION_DEVICE || 'Genymotion Phone',
    APPFACTORY_GENYMOTION_SERIAL: process.env.APPFACTORY_GENYMOTION_SERIAL || '127.0.0.1:6555',
  };
  const child = spawn(process.execPath, [path.join(SCRIPT_DIR, 'build-runner.mjs')], { env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let logs = '';
  child.stdout.on('data', c => { logs += String(c); if (logs.length > 60_000) logs = logs.slice(-30_000); });
  child.stderr.on('data', c => { logs += String(c); if (logs.length > 60_000) logs = logs.slice(-30_000); });
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 25_000;
  while (Date.now() < deadline) {
    await sleep(500);
    try {
      const res = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) {
        return {
          baseUrl, token: tokenValue,
          stop: () => { try { child.kill('SIGTERM'); } catch { /* ignore */ } setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } }, 3000).unref?.(); },
          logs: () => logs.slice(-4000),
        };
      }
    } catch { /* not ready */ }
  }
  try { child.kill('SIGKILL'); } catch { /* ignore */ }
  throw new Error(`Local build runner failed to start: ${logs.slice(-800)}`);
}

async function runnerPost(runner, pathname, body, timeoutMs = 30_000) {
  const res = await fetch(`${runner.baseUrl}${pathname}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-appfactory-token': runner.token },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  try { return JSON.parse(text); } catch { return { ok: false, error: text.slice(0, 500) }; }
}

function walkFiles(root, extensions) {
  const out = [];
  const walk = dir => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (['build', '.gradle', '.git', '.idea'].includes(entry.name)) continue;
        walk(full);
      } else if (extensions.has(path.extname(entry.name))) out.push(full);
    }
  };
  walk(root);
  return out;
}

function xmlSafe(value) { return String(value || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function kotlinString(value) { return String(value || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ').slice(0, 300); }
function colorArg(hex, fallback) {
  const value = /^#[0-9a-f]{6}$/i.test(String(hex || '')) ? String(hex).slice(1) : fallback.slice(1);
  return `0xFF${value.toUpperCase()}`;
}
function mixHex(a, b, t = 0.3) {
  const pa = /^#[0-9a-f]{6}$/i.test(String(a || '')) ? a.slice(1) : '8B5CF6';
  const pb = /^#[0-9a-f]{6}$/i.test(String(b || '')) ? b.slice(1) : '00D9FF';
  const mix = (i) => Math.round(parseInt(pa.slice(i, i + 2), 16) * (1 - t) + parseInt(pb.slice(i, i + 2), 16) * t).toString(16).padStart(2, '0');
  return `#${mix(0)}${mix(2)}${mix(4)}`;
}
function conciseName(raw) {
  let value = String(raw || '').replace(/["'“”]/g, '').replace(/\s+/g, ' ').trim();
  const head = value.split(/[:؛;–—|\-]/)[0].trim();
  if (head.length >= 2) value = head;
  const words = value.split(' ').filter(Boolean);
  if (words.length > 3) value = words.slice(0, 3).join(' ');
  if (value.length > 24) value = value.slice(0, 24).trim();
  return value || 'اپ تازه';
}
function validPackage(raw, taskId) {
  const pkg = String(raw || '').trim().toLowerCase();
  if (/^amiraligrr\.appfactory\.[a-z0-9_]+$/.test(pkg)) return pkg;
  const slug = String(raw || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (/^amiraligrr\.appfactory\.[a-z][a-z0-9_]*$/.test(`amiraligrr.appfactory.${slug}`) && slug.length >= 3) return `amiraligrr.appfactory.${slug}`;
  return `amiraligrr.appfactory.app${String(taskId || '').replace(/[^a-z0-9]/gi, '').slice(-8).toLowerCase() || 'app'}`;
}

function generateBrandKt(plan, pkg) {
  const category = String(plan.category || 'utility').toLowerCase();
  const fallback = CATEGORY_PALETTES[category] || CATEGORY_PALETTES.utility;
  const palette = Array.isArray(plan.palette) ? plan.palette : [];
  const primary = /^#[0-9a-f]{6}$/i.test(String(palette[0] || '')) ? palette[0] : fallback[0];
  const secondary = /^#[0-9a-f]{6}$/i.test(String(palette[1] || '')) ? palette[1] : fallback[1];
  const deep = mixHex(primary, '#000000', 0.25);
  const accent = mixHex(primary, secondary, 0.35);
  const dna = (plan.designDNA && typeof plan.designDNA === 'object') ? plan.designDNA : {};
  const corner = clamp(Math.round(Number(dna.cornerRadius) || 22), 14, 30);
  const themeId = plan.themeId === 'light' ? 'light' : 'dark-glass';
  const motif = String(dna.motif || 'aurora').replace(/[^a-z]/gi, '') || 'aurora';
  const cardStyle = String(dna.cardStyle || 'glass').replace(/[^a-z]/gi, '') || 'glass';
  const layout = String(dna.layout || 'simple').replace(/[^a-z]/gi, '') || 'simple';
  return `package ${pkg}.ui.theme

import androidx.compose.ui.unit.dp

/** Per-app Brand DNA generated by the AppFactory distributed worker. */
object AppBrand {
    const val DESIGN_NAME = "AppFactory"
    const val MOOD = "${kotlinString(dna.mood || 'آرام، مدرن و متناسب با محصول')}"
    const val PRIMARY = ${colorArg(primary, '#8B5CF6')}
    const val PRIMARY_DEEP = ${colorArg(deep, '#6D28D9')}
    const val ACCENT = ${colorArg(accent, '#A855F7')}
    const val SECONDARY = ${colorArg(secondary, '#00D9FF')}
    const val PRIMARY_LIGHT = ${colorArg(primary, '#8B5CF6')}
    const val SECONDARY_LIGHT = ${colorArg(secondary, '#00BFEA')}
    const val THEME_ID = "${themeId}"
    const val DEFAULT_DARK = ${themeId === 'light' ? 'false' : 'true'}
    const val MOTIF = "${motif}"
    const val CARD_STYLE = "${cardStyle}"
    const val LAYOUT = "${layout}"
    const val NAV_STYLE = "bottom_dock"
    const val ACTION_PLACEMENT = "hero"
    const val HEADER_STYLE = "editorial"
    const val DENSITY = "comfortable"
    val Corner = ${corner}.dp
    val CardRadius = ${corner}.dp
}
`;
}

function scaffoldWorkspace(workspace, plan, taskId, hardware) {
  const template = path.join(REPO_ROOT, 'templates', 'android');
  if (!fs.existsSync(template)) throw new Error(`Android template not found at ${template}`);
  const isExisting = fs.existsSync(path.join(workspace, 'app', 'build.gradle.kts'));
  if (!isExisting) {
    fs.rmSync(workspace, { recursive: true, force: true });
    fs.mkdirSync(workspace, { recursive: true, mode: 0o700 });
    fs.cpSync(template, workspace, {
      recursive: true,
      filter: source => !/(^|[\\/])(build|\.gradle|\.idea)$/.test(source) && !/[\\/]local\.properties$/.test(source),
    });
  }
  const pkg = validPackage(plan.packageName, taskId);
  const appName = conciseName(plan.appName || plan.title || 'اپ تازه');
  const tagline = String(plan.tagline || 'یک اپ فارسی، سریع و کاربردی').slice(0, 160);
  const replacements = [
    [/com\.example\.myapplication/g, pkg],
    [/My Application/g, appName],
    [/rootProject\.name = ".*"/g, `rootProject.name = "${appName.replace(/"/g, '')}"`],
  ];
  for (const file of walkFiles(workspace, new Set(['.kt', '.kts', '.xml', '.toml', '.properties', '.md', '.json']))) {
    let content = fs.readFileSync(file, 'utf8');
    for (const [pattern, replacement] of replacements) content = content.replace(pattern, replacement);
    content = content.replace(/minSdk\s*=\s*\d+/g, 'minSdk = 26').replace(/targetSdk\s*=\s*\d+/g, 'targetSdk = 35');
    if (file.endsWith('strings.xml')) {
      content = content.replace(/<string name="app_name">.*?<\/string>/, `<string name="app_name">${xmlSafe(appName)}</string>`);
      content = content.replace(/<string name="app_tagline">.*?<\/string>/, `<string name="app_tagline">${xmlSafe(tagline)}</string>`);
    }
    fs.writeFileSync(file, content);
  }
  const brandPath = path.join(workspace, 'app', 'src', 'main', 'java', ...pkg.split('.'), 'ui', 'theme', 'Brand.kt');
  fs.mkdirSync(path.dirname(brandPath), { recursive: true });
  fs.writeFileSync(brandPath, generateBrandKt(plan, pkg), { mode: 0o600 });
  fs.writeFileSync(path.join(workspace, 'local.properties'), `sdk.dir=${(hardware.sdkPath || detectSdk()).replace(/\\/g, '/')}\n`, { mode: 0o600 });
  for (const gradle of ['gradlew', 'gradlew.bat']) { try { fs.chmodSync(path.join(workspace, gradle), 0o755); } catch { /* ignore */ } }
  const builderConfig = {
    $schema: 'https://opencode.ai/config.json',
    agent: {
      'appfactory-builder': {
        description: 'AppFactory Android implementation agent',
        mode: 'primary',
        model: process.env.APPFACTORY_WORKER_MODEL || 'opencode-go/deepseek-v4.1-flash',
        steps: 42,
        prompt: 'You are the AppFactory Android build agent. Implement a complete, polished Kotlin + Jetpack Compose app in this workspace. Never leave the workspace, never use sudo, never launch Android emulators/AVDs, never start background daemons or device tests, and do not run Gradle yourself unless explicitly told. Work only on project source files, use the existing template components and follow BUILD_SPEC.md, DESIGN_DNA.md and BUILD_PROMPT.md. Do not ask questions.',
        permission: { read: 'allow', edit: 'allow', glob: 'allow', grep: 'allow', list: 'allow', bash: 'allow', webfetch: 'deny', websearch: 'deny', task: 'deny', external_directory: 'deny', skill: 'deny', question: 'deny' },
      },
    },
  };
  fs.writeFileSync(path.join(workspace, 'opencode.json'), JSON.stringify(builderConfig, null, 2), { mode: 0o600 });
  fs.writeFileSync(path.join(workspace, 'DESIGN_DNA.md'), `# Design DNA\n\n- Category: ${plan.category || 'utility'}\n- Theme: ${plan.themeId || 'dark-glass'}\n- Palette: ${JSON.stringify(plan.palette || [])}\n- Direction: ${plan.designDirection || ''}\n- DNA: ${JSON.stringify(plan.designDNA || {})}\n`, { mode: 0o600 });
  fs.writeFileSync(path.join(workspace, 'BUILD_SPEC.md'), `# ${appName}\n\n\`\`\`json\n${JSON.stringify({ plan, taskId, packageName: pkg, appName }, null, 2)}\n\`\`\`\n`, { mode: 0o600 });
  return { workspace, pkg, appName, tagline };
}

function buildAgentPrompt(plan, workspace, appName, pkg) {
  const promptText = String(plan.buildPrompt || '').trim();
  const fallback = `Build the complete Android Kotlin + Jetpack Compose app "${appName}" (${pkg}) in this workspace using the provided template.
Read BUILD_SPEC.md, DESIGN_DNA.md, AppContent.kt, MainActivity.kt, AppFactoryApp.kt, ui/theme/*, ui/components/* first.
Replace STARTER_PREVIEW entirely with a real, polished, category-appropriate product; implement every feature in the plan with persisted local data, honest empty/loading/error states, RTL Persian UI, two themes (dark-glass default + light), ThemeHeader/ThemeNavBar/ThemeActionHost/AppInfoHeader, real OpenStreetMap OsmMapView for map features, ARION init/login/analytics/records/cloud sync/maintenance/our-apps branding, ArionAdSlot("home_native") and TapsellAdSlot("home_native"), no dead buttons or placeholders.
Settings/About must include subtle attribution: «ساخته‌شده توسط خط تولید خودکار اپلیکیشن Amiraligrr».
Do not remove ARION wiring, AppIntro or the ad slots. Do not run Gradle or emulators.`;
  const core = promptText || fallback;
  return `${core}\n\nPLAN JSON SUMMARY:\n${JSON.stringify({
    appName, packageName: pkg, tagline: plan.tagline, problem: plan.problem, solution: plan.solution,
    targetAudience: plan.targetAudience, screens: plan.screens, mvpFeatures: plan.mvpFeatures, coreFeatures: plan.coreFeatures,
    dataStorage: plan.dataStorage, monetization: plan.monetization, acceptanceCriteria: plan.acceptanceCriteria,
    designDNA: plan.designDNA, palette: plan.palette, themeId: plan.themeId, designDirection: plan.designDirection,
  }).slice(0, 16000)}\n\nRewrite AppContent.kt and add up to 6 Kotlin files as needed. Keep package ${pkg}, keep ARION/Tapsell wiring, finish in one pass and reply with a short summary.`;
}

function analyzeWorkspaceQuality(workspace, pkg, appName, buildOk, testResult) {
  const files = walkFiles(workspace, new Set(['.kt', '.kts', '.xml', '.md', '.json']));
  let sources = '';
  for (const file of files) { try { sources += fs.readFileSync(file, 'utf8') + '\n'; } catch { /* ignore */ } }
  const checks = [];
  const add = (id, label, pass, detail = '') => checks.push({ id, label, pass: Boolean(pass), detail: detail.slice(0, 300) });
  add('compile', 'کامپایل موفق APK', buildOk, buildOk ? '' : 'کامپایل ناموفق بود');
  add('starter_removed', 'حذف صفحهٔ استارتر', !sources.includes('STARTER_PREVIEW'), 'STARTER_PREVIEW باقی مانده');
  add('arion_wiring', 'اتصال ARION در کد', sources.includes('ARION.initialize') && /arion-sdk|ARION_API_KEY/.test(sources), 'ARION initialization/config missing');
  add('arion_branding', 'برندینگ Powered by ARION', sources.includes('Powered by ARION'), '');
  add('arion_slot', 'جایگاه تبلیغات ARION', sources.includes('ArionAdSlot('), '');
  add('tapsell_slot', 'جایگاه تبلیغات تپسل', sources.includes('TapsellAdSlot('), '');
  add('attribution', 'اعتبار خط تولید Amiraligrr', sources.includes('ساخته‌شده توسط خط تولید خودکار اپلیکیشن Amiraligrr'), 'attribution missing from About/Settings');
  add('persian_rtl', 'محتوای فارسی', /[\u0600-\u06FF]/.test(sources), '');
  add('package', 'شناسهٔ بسته صحیح', sources.includes(pkg), pkg);
  add('app_name', 'نام کوتاه اپ', appName.length > 0 && appName.length <= 24, appName);
  if (testResult) {
    const shots = Array.isArray(testResult.screenshots) ? testResult.screenshots : [];
    const overlaps = Array.isArray(testResult.overlaps) ? testResult.overlaps : [];
    const crashes = Array.isArray(testResult.crashes) ? testResult.crashes : [];
    add('device_test', 'اجرا و تست روی دستگاه', Boolean(testResult.ok), String(testResult.error || '').slice(0, 200));
    add('screenshots', 'اسکرین‌شات‌های معتبر (حداقل ۵)', shots.length >= 5, `${shots.length} اسکرین‌شات`);
    add('no_crashes', 'بدون کرش', crashes.length === 0, crashes.slice(0, 2).join(' | '));
    add('no_overlap', 'بدون روی‌هم‌افتادگی متن', overlaps.length === 0, `${overlaps.length} مورد`);
  } else {
    add('device_test', 'اجرا و تست روی دستگاه', false, 'تست دستگاه انجام نشد');
    add('screenshots', 'اسکرین‌شات‌های معتبر (حداقل ۵)', false, '۰ اسکرین‌شات');
  }
  const failed = checks.filter(c => !c.pass);
  return { status: failed.length === 0 ? 'passed' : 'failed', checks, summary: failed.length === 0 ? 'همهٔ دروازه‌های کیفیت پاس شدند' : `${failed.length} بررسی ناموفق: ${failed.map(f => f.label).join('، ')}` };
}

async function executeAndroidBuild(task, report) {
  const project = task.project || {};
  const payload = task.payload || {};
  const hardware = collectHardware();
  let plan = (payload.plan && Object.keys(payload.plan).length ? payload.plan : project.plan && Object.keys(project.plan).length ? project.plan : null);
  const model = process.env.APPFACTORY_WORKER_MODEL || 'opencode-go/deepseek-v4.1-flash#low';
  if (!plan || !plan.appName) {
    report(15, 'برنامه‌ریزی محصول با OpenCode');
    const planningPrompt = `Create a complete Android Kotlin/Jetpack Compose product plan for this idea and return ONLY valid JSON:
{"appName":"short Persian name","packageName":"amiraligrr.appfactory.slug","tagline":"...","targetAudience":"...","problem":"...","solution":"...","designDirection":"...","palette":["#hex","#hex"],"themeId":"dark-glass","category":"utility","designDNA":{"mood":"...","motif":"aurora","cardStyle":"glass","layout":"simple","cornerRadius":22},"screens":[{"name":"...","purpose":"..."}],"mvpFeatures":["..."],"coreFeatures":["..."],"dataStorage":"...","permissions":[],"monetization":{"strategy":"freemium","premiumFeatures":["..."]},"acceptanceCriteria":["..."],"buildPrompt":"Persian build instructions"}
Title: ${project.title || task.title}\nProblem: ${project.problem || ''}\nSolution: ${project.improvedIdea || project.solution || ''}\nAudience: ${project.targetAudience || ''}\nFeatures: ${JSON.stringify(project.features || [])}`;
    const planned = await runOpenCode({ message: planningPrompt, cwd: os.tmpdir(), model, timeoutMs: 180_000, onProgress: () => report(20, 'برنامه‌ریزی محصول') });
    if (!planned.ok) throw new Error(`OpenCode planning failed: ${planned.error}`);
    const parsed = planned.parsed && typeof planned.parsed === 'object' ? planned.parsed : {};
    plan = { ...parsed, appName: parsed.appName || project.appName || conciseName(project.title || task.title), buildPrompt: parsed.buildPrompt || '' };
  }
  const appName = conciseName(plan.appName || project.appName || project.title || task.title || 'اپ تازه');
  const pkg = validPackage(plan.packageName, task.id);
  plan.appName = appName; plan.packageName = pkg;
  let workspace = path.join(BUILDS_ROOT, `worker_${task.id}`);
  const existingRef = String(project.workspaceRef || '');
  if (payload.workspacePath && fs.existsSync(payload.workspacePath)) workspace = String(payload.workspacePath);
  else if (existingRef && fs.existsSync(existingRef) && existingRef.startsWith(BUILDS_ROOT) && fs.existsSync(path.join(existingRef, 'app', 'build.gradle.kts'))) workspace = existingRef;
  report(25, 'آماده‌سازی ورک‌اسپیس');
  const scaffold = scaffoldWorkspace(workspace, plan, task.id, hardware);
  const promptText = buildAgentPrompt(plan, workspace, appName, pkg);
  fs.writeFileSync(path.join(workspace, 'BUILD_PROMPT.md'), promptText, { mode: 0o600 });

  let runner;
  let buildResult = null;
  let testResult = null;
  const maxFixRounds = clamp(Number(process.env.APPFACTORY_WORKER_MAX_FIX || 2), 0, 3);
  let fixRounds = 0;
  try {
    runner = await startLocalRunner(hardware);
    report(35, 'پیاده‌سازی اپ با OpenCode');
    let implementation = await runOpenCode({
      message: 'Read BUILD_PROMPT.md, BUILD_SPEC.md and DESIGN_DNA.md carefully, then implement the complete product in this workspace now. Replace STARTER_PREVIEW with the real app. Keep ARION/Tapsell wiring and the attribution. Reply briefly when finished.',
      file: path.join(workspace, 'BUILD_PROMPT.md'),
      cwd: workspace, model, agent: 'appfactory-builder', timeoutMs: 45 * 60_000,
      onProgress: () => report(45, 'پیاده‌سازی اپ با OpenCode'),
    });
    if (!implementation.ok) throw new Error(`OpenCode implementation failed: ${implementation.error}`);

    let icon = null;
    for (let attempt = 0; attempt <= maxFixRounds; attempt++) {
      report(65 + attempt * 5, attempt ? 'کامپایل مجدد پس از اصلاح' : 'کامپایل APK ریلیز');
      if (!icon) {
        const iconResult = await runnerPost(runner, '/icon', { workspace, appName, colors: (plan.palette || ['#8B5CF6', '#00D9FF']).join(','), category: plan.category || 'utility' }, 120_000);
        icon = iconResult?.iconPath || iconResult?.data?.iconPath || path.join(workspace, 'app-icon.png');
      }
      buildResult = await runnerPost(runner, '/build', { workspace, release: true }, 18 * 60_000);
      if (!buildResult.ok) {
        if (attempt < maxFixRounds) {
          fixRounds++;
          report(70, 'اصلاح خطای کامپایل با OpenCode');
          const fix = await runOpenCode({
            message: `The Gradle build failed. Fix ONLY project files so it compiles cleanly. Do not remove ARION/Tapsell wiring, AppIntro or features. Build errors:\n\n${String(buildResult.output || buildResult.error || '').slice(-9000)}`,
            cwd: workspace, model, agent: 'appfactory-builder', timeoutMs: 10 * 60_000,
            onProgress: () => report(72, 'اصلاح خطای کامپایل'),
          });
          if (!fix.ok) throw new Error(`OpenCode fix failed: ${fix.error}`);
          continue;
        }
        break;
      }
      report(86, 'تست روی دستگاه و گرفتن اسکرین‌شات');
      testResult = await runnerPost(runner, '/test', { workspace, apkPath: buildResult.apkPath, packageName: pkg }, 10 * 60_000);
      const crashes = Array.isArray(testResult?.crashes) ? testResult.crashes : [];
      const shots = Array.isArray(testResult?.screenshots) ? testResult.screenshots : [];
      const deviceMissing = /Genymotion|gmtool|دستگاه|device/i.test(String(testResult?.error || '')) && shots.length === 0;
      if (testResult?.ok && shots.length >= 5 && crashes.length === 0) break;
      if (attempt < maxFixRounds && !deviceMissing) {
        fixRounds++;
        report(88, 'اصلاح مشکلات اجرا/UI با OpenCode');
        const fix = await runOpenCode({
          message: `The app compiled but device QA found problems. Inspect the project and fix them without removing features or ARION/Tapsell wiring. Test error: ${String(testResult?.error || '').slice(0, 2000)}\nCrashes: ${crashes.slice(0, 3).join(' | ')}\nScreenshots: ${shots.length}.`,
          cwd: workspace, model, agent: 'appfactory-builder', timeoutMs: 8 * 60_000,
          onProgress: () => report(90, 'اصلاح مشکلات اجرا'),
        });
        if (!fix.ok) break;
        continue;
      }
      break;
    }
  } finally {
    try { runner?.stop(); } catch { /* ignore */ }
  }

  const buildOk = Boolean(buildResult?.ok && buildResult?.apkPath && fs.existsSync(buildResult.apkPath));
  const qa = analyzeWorkspaceQuality(workspace, pkg, appName, buildOk, testResult || null);
  const screenshots = (Array.isArray(testResult?.screenshots) ? testResult.screenshots : []).map((file, index) => {
    let bytes = 0; try { bytes = fs.statSync(file).size; } catch { /* ignore */ }
    return { index, name: path.basename(String(file)), path: String(file), bytes };
  });
  const iconPath = path.join(workspace, 'app-icon.png');
  const storeDesc = String(plan.storeDescription || plan.tagline || `اپ ${appName} ساخته‌شده با خط تولید خودکار AppFactory؛ سریع، فارسی و کاربردی.`).slice(0, 1400);
  fs.writeFileSync(path.join(workspace, 'STORE_DESCRIPTION.md'), storeDesc, { mode: 0o600 });
  fs.writeFileSync(path.join(workspace, 'QA_REPORT.json'), JSON.stringify({ qa, buildOk, test: testResult, generatedAt: new Date().toISOString() }, null, 2), { mode: 0o600 });
  report(98, qa.status === 'passed' ? 'تکمیل خروجی و گزارش کیفیت' : 'ثبت گزارش کیفیت ناموفق');
  return {
    ok: true,
    data: {
      appName, packageName: pkg, title: appName,
      plan,
      workspacePath: workspace,
      apkPath: buildResult?.apkPath || '',
      iconPath: fs.existsSync(iconPath) ? iconPath : '',
      screenshots,
      qa: { ...qa, buildOk, device: testResult?.device || null, overlaps: testResult?.overlaps || [], crashes: testResult?.crashes || [], fixRounds, testedBy: hardware.hostname },
      store: { storeDescription: storeDesc, description: storeDesc, version: plan.version || '1.0' },
      artifactRefs: [
        ...(buildResult?.apkPath ? [{ kind: 'apk', path: buildResult.apkPath, nodeId: 'worker' }] : []),
        ...(fs.existsSync(iconPath) ? [{ kind: 'icon', path: iconPath, nodeId: 'worker' }] : []),
        ...screenshots.map(s => ({ kind: 'screenshot', path: s.path, name: s.name, bytes: s.bytes, nodeId: 'worker' })),
      ],
      builtBy: { hostname: hardware.hostname, platform: hardware.osName, model },
    },
  };
}

async function executeTask(task, report) {
  const role = task.role;
  const payload = task.payload || {};
  const project = task.project || {};
  const model = process.env.APPFACTORY_WORKER_MODEL || 'opencode-go/deepseek-v4.1-flash#low';
  if (role === 'android_development') return executeAndroidBuild(task, report);
  if (role === 'monetization_setup') {
    report(60, 'محاسبهٔ طرح درآمد و قیمت‌گذاری');
    let pricing = null;
    try {
      const mod = await import(path.join(REPO_ROOT, 'backend', 'dist', 'monetization', 'pricing.js'));
      pricing = mod.pricingFromPlan(project.plan || {}, project.score || 60, { appName: project.appName || task.title });
    } catch {
      pricing = { strategy: 'freemium', priceToman: 99000, currency: 'IRT', reason: 'پیشنهاد پیش‌فرض بر اساس ارزش محصول', products: [{ skuId: 'premium_unlock', title: 'نسخهٔ کامل', titleEn: 'Premium Unlock', price: 99000, type: 'inapp' }], adSupported: true };
    }
    return { ok: true, data: { pricing, monetization: { strategy: pricing.strategy, adSupported: pricing.adSupported, premiumFeatures: pricing.premiumFeatures || [] } } };
  }
  if (role === 'store_publishing') {
    if (process.env.APPFACTORY_WORKER_ALLOW_PUBLISH !== '1') {
      return { ok: false, error: 'انتشار فروشگاهی روی Worker فعال نیست؛ از انتشار مرکزی AppFactory استفاده کنید.', retryable: false };
    }
    return { ok: false, error: 'Myket worker publishing requires local panel session configuration in this build.', retryable: false };
  }
  if (role === 'qa_testing' || role === 'screenshot_generation') {
    const workspace = String(payload.workspacePath || project.workspaceRef || '');
    const apkPath = String(payload.apkPath || (Array.isArray(project.artifactRefs) ? (project.artifactRefs.find(a => a.kind === 'apk')?.path || '') : ''));
    if (!workspace || !apkPath || !fs.existsSync(apkPath)) return { ok: false, error: 'ورک‌اسپیس یا APK محلی برای تست پیدا نشد' };
    report(50, 'تست دستگاه محلی');
    const hardware = collectHardware();
    const runner = await startLocalRunner(hardware);
    try {
      const result = await runnerPost(runner, '/test', { workspace, apkPath, packageName: String(project.packageName || payload.packageName || '') }, 10 * 60_000);
      const screenshots = (result.screenshots || []).map((file, index) => ({ index, name: path.basename(String(file)), path: String(file) }));
      return { ok: true, data: { status: result.ok ? 'passed' : 'failed', summary: result.ok ? 'تست دستگاه موفق' : String(result.error || ''), checks: [{ id: 'device_test', pass: Boolean(result.ok), detail: String(result.error || '') }], screenshots, device: result.device || '' } };
    } finally { try { runner.stop(); } catch { /* ignore */ } }
  }
  if (role === 'product_planning' || role === 'idea_validation' || role === 'market_research' || role === 'idea_discovery' || role === 'content_generation' || role === 'ui_ux_design' || role === 'backend_development' || role === 'maintenance') {
    report(40, `اجرای ${role} با OpenCode`);
    const prompt = String(task.prompt || buildRolePrompt(role, task));
    const result = await runOpenCode({ message: prompt, cwd: os.tmpdir(), model, timeoutMs: 15 * 60_000, onProgress: () => report(55, `اجرای ${role}`) });
    if (!result.ok) return { ok: false, error: result.error || 'OpenCode task failed' };
    const data = result.parsed && typeof result.parsed === 'object' ? result.parsed : { text: result.text };
    if (role === 'product_planning' && data.plan && typeof data.plan === 'object') return { ok: true, data };
    if (role === 'product_planning') return { ok: true, data: { plan: data } };
    return { ok: true, data };
  }
  return { ok: false, error: `نقش ناشناخته برای Worker: ${role}` };
}

function buildRolePrompt(role, task) {
  if (role === 'content_generation') return `Generate concise Persian store description (120-180 words, max 1400 chars) and short English title for this app. Return ONLY JSON: {"storeDescription":"...","titleEn":"..."}. App: ${task.title}. Plan: ${JSON.stringify(task.project?.plan || {}).slice(0, 4000)}`;
  if (role === 'ui_ux_design') return `Create a short design system spec for this app and return ONLY JSON: {"mood":"...","motif":"aurora|waves|mesh|orbs|grid","cardStyle":"glass|tinted|outlined","layout":"simple|editorial|compact","palette":["#hex","#hex"],"designDirection":"..."}. App: ${task.title}. Category: ${task.project?.plan?.category || 'utility'}`;
  return String(task.prompt || `Execute AppFactory task ${role} for project ${task.title}. Return concise JSON with your result.`);
}

async function syncLocalHistory(centralUrl, workerId, token) {
  if (process.env.APPFACTORY_WORKER_SYNC === '0') return;
  try {
    const dbFile = process.env.APPFACTORY_DB_FILE || path.join(HOME, '.local', 'share', 'appfactory', 'appfactory.db');
    if (!fs.existsSync(dbFile)) return;
    const { DatabaseSync } = await import('node:sqlite');
    const db = new DatabaseSync(dbFile, { open: true, readOnly: true });
    const sessions = db.prepare('SELECT id,title,query,status,phase,summary,counters_json,started_at,finished_at,created_at,updated_at FROM research_sessions ORDER BY created_at DESC LIMIT 80').all().map(r => ({
      id: String(r.id), title: String(r.title || ''), query: String(r.query || ''), status: String(r.status || 'completed'), phase: String(r.phase || 'completed'),
      summary: String(r.summary || ''), counters: safeJson(String(r.counters_json || '{}'), {}),
      startedAt: r.started_at ? Number(r.started_at) : null, finishedAt: r.finished_at ? Number(r.finished_at) : null, createdAt: Number(r.created_at), updatedAt: Number(r.updated_at),
    }));
    const candidates = db.prepare('SELECT * FROM candidates ORDER BY created_at DESC LIMIT 200').all().map(r => ({
      id: String(r.id), sessionId: String(r.session_id || ''), title: String(r.title || ''), normalized: String(r.normalized || ''),
      concept: String(r.concept || ''), problem: String(r.problem || ''), targetUsers: String(r.target_users || ''), solution: String(r.solution || ''),
      gaps: String(r.gaps || ''), differentiators: String(r.differentiators || ''), complexity: String(r.complexity || 'MEDIUM'),
      monetization: safeJson(String(r.monetization_json || '{}'), {}), score: safeJson(String(r.score_json || '{}'), {}), totalScore: Number(r.total_score || 0),
      confidence: String(r.confidence || 'medium'), evidence: safeJson(String(r.evidence_json || '[]'), []), status: String(r.status || 'new'),
      createdAt: Number(r.created_at || Date.now()), updatedAt: Number(r.updated_at || Date.now()),
    }));
    db.close();
    if (!sessions.length && !candidates.length) return;
    const res = await postCentral(centralUrl, `/api/worker/${workerId}/sync`, { deviceToken: token, sessions, candidates }, token, 60_000);
    log('legacy local history sync', { ok: Boolean(res.ok), sessions: sessions.length, candidates: candidates.length, accepted: res.accepted || null });
  } catch (err) {
    log('legacy sync skipped', { error: String(err?.message || err).slice(0, 200) });
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || args.h) { printHelp(); return; }
  fs.mkdirSync(BUILDS_ROOT, { recursive: true, mode: 0o700 });
  fs.mkdirSync(EXPORTS_ROOT, { recursive: true, mode: 0o700 });
  let config = loadWorkerConfig() || {};
  if (args.config) {
    try { config = JSON.parse(fs.readFileSync(String(args.config), 'utf8')); } catch { config = {}; }
  }
  if (args.central) config.centralUrl = String(args.central).replace(/\/$/, '');
  if (args.model) config.model = String(args.model);
  if (args.name) config.name = String(args.name).slice(0, 100);
  const rolesEnv = process.env.APPFACTORY_WORKER_ROLES ? process.env.APPFACTORY_WORKER_ROLES.split(',').map(s => s.trim()).filter(s => ALL_ROLES.includes(s)) : null;
  if (!config.roles || !config.roles.length) config.roles = rolesEnv && rolesEnv.length ? rolesEnv : [...ALL_ROLES];
  const hardware = collectHardware();
  if (!config.workerId || !config.deviceToken) {
    const enroll = args.enroll || process.env.APPFACTORY_ENROLL_TOKEN;
    const centralUrl = config.centralUrl || process.env.APPFACTORY_CENTRAL_URL;
    if (!centralUrl || !enroll) {
      console.error('Worker is not registered. Run with: --central <URL> --enroll <ENROLLMENT_TOKEN> --name "Device Name"');
      process.exitCode = 2; return;
    }
    config.centralUrl = String(centralUrl).replace(/\/$/, '');
    const res = await postCentral(config.centralUrl, '/api/worker/register', {
      enrollmentToken: String(enroll), name: config.name || hardware.hostname, hostname: hardware.hostname,
      platform: hardware.platform, osName: hardware.osName, osVersion: hardware.osVersion, arch: hardware.arch,
      agentVersion: WORKER_VERSION, roles: config.roles, hardware,
    });
    if (!res.ok || !res.workerId || !res.deviceToken) {
      console.error(`Registration failed: ${res.error || 'unknown error'}`);
      process.exitCode = 1; return;
    }
    config.workerId = res.workerId; config.deviceToken = res.deviceToken; config.registeredAt = Date.now();
    saveWorkerConfig(config);
    log('worker registered', { workerId: config.workerId, name: config.name || hardware.hostname, os: hardware.osName, threads: hardware.cpuThreads, totalMemMb: hardware.totalMemMb, recommendedAgents: hardware.recommendedAgents });
  }
  const centralUrl = config.centralUrl;
  const workerId = config.workerId;
  const token = config.deviceToken;
  const model = config.model || process.env.APPFACTORY_WORKER_MODEL || 'opencode-go/deepseek-v4.1-flash#low';

  // Capacity probe (real OpenCode measurement).
  if (args.probe || (!args['no-probe'] && !process.env.APPFACTORY_WORKER_NO_PROBE && !config.probe?.testedAt)) {
    log('running OpenCode capacity probe');
    const probe = await probeOpenCode(config, model);
    config.probe = { ...probe, testedAt: Date.now() };
    saveWorkerConfig(config);
    log('capacity probe finished', { success: probe.success, testedMaxConcurrency: probe.testedMaxConcurrency, ramPerSessionMb: probe.ramPerSessionMb, notes: probe.notes });
  }
  const pendingProbes = [];
  if (config.probe?.testedAt) {
    pendingProbes.push({ kind: 'opencode', concurrency: config.probe.testedMaxConcurrency, ramPerSessionMb: config.probe.ramPerSessionMb, cpuPercent: config.probe.cpuPercent || 0, success: config.probe.success, notes: config.probe.notes });
  }

  let lastSync = 0;
  const sendHeartbeat = async () => {
    const tel = collectTelemetry();
    const probes = pendingProbes.splice(0, pendingProbes.length);
    const res = await postCentral(centralUrl, `/api/worker/${workerId}/heartbeat`, {
      deviceToken: token, hardware, telemetry: tel, roles: config.roles,
      testedMaxConcurrency: config.probe?.testedMaxConcurrency || 0,
      probes,
    }, token, 20_000);
    if (!res.ok) {
      if (res.status === 401 || res.status === 403 || res.status === 404) {
        log('worker authentication failed; re-enrollment required', { status: res.status, error: res.error });
      } else {
        log('heartbeat failed', { error: res.error || `HTTP ${res.status}` });
      }
      return null;
    }
    if (!lastSync || Date.now() - lastSync > 10 * 60_000) {
      lastSync = Date.now();
      void syncLocalHistory(centralUrl, workerId, token);
    }
    return res;
  };

  if (args.once) {
    const hb = await sendHeartbeat();
    log('once heartbeat completed', { ok: Boolean(hb?.ok), workerId, capacity: hb?.capacity || null });
    return;
  }

  const claimTask = async () => {
    const res = await postCentral(centralUrl, `/api/worker/${workerId}/claim`, { deviceToken: token }, token, 20_000);
    if (!res.ok) { if (res.status === 401 || res.status === 403) log('claim auth failed', { status: res.status }); return null; }
    return res.task || null;
  };

  const runTask = async (task) => {
    const taskId = task.id;
    let progressValue = 5;
    initialState.runningTasks.set(taskId, { role: task.role, title: task.title, progress: progressValue });
    const report = (percent, message) => {
      progressValue = clamp(Math.floor(Number(percent) || progressValue), 0, 99);
      const info = initialState.runningTasks.get(taskId);
      if (info) info.progress = progressValue;
      initialState.telemetryCache = null;
      void postCentral(centralUrl, `/api/worker/${workerId}/tasks/${taskId}/progress`, { deviceToken: token, progress: progressValue, message }, token, 15_000);
    };
    const leaseTimer = setInterval(() => {
      void postCentral(centralUrl, `/api/worker/${workerId}/tasks/${taskId}/progress`, { deviceToken: token, progress: progressValue }, token, 15_000);
    }, 25_000);
    leaseTimer.unref?.();
    log('task started', { taskId, role: task.role, title: task.title, projectId: task.projectId || '' });
    try {
      const result = await executeTask(task, report);
      clearInterval(leaseTimer);
      if (result.ok) {
        const complete = await postCentral(centralUrl, `/api/worker/${workerId}/tasks/${taskId}/complete`, { deviceToken: token, ok: true, result: result.data || {} }, token, 45_000);
        log('task completed', { taskId, role: task.role, ok: Boolean(complete.ok), error: complete.error || '' });
      } else {
        const fail = await postCentral(centralUrl, `/api/worker/${workerId}/tasks/${taskId}/fail`, { deviceToken: token, ok: false, error: result.error || 'task failed', result: result.data || {} }, token, 30_000);
        log('task failed reported', { taskId, role: task.role, retry: fail.retry, error: String(result.error || '').slice(0, 200) });
      }
    } catch (err) {
      clearInterval(leaseTimer);
      const message = String(err?.message || err).slice(0, 800);
      await postCentral(centralUrl, `/api/worker/${workerId}/tasks/${taskId}/fail`, { deviceToken: token, ok: false, error: message }, token, 30_000);
      log('task crashed', { taskId, role: task.role, error: message });
    } finally {
      clearInterval(leaseTimer);
      initialState.runningTasks.delete(taskId);
      initialState.telemetryCache = null;
    }
  };

  const shutdown = (signal) => {
    if (initialState.stopping) return;
    initialState.stopping = true;
    log('worker shutting down', { signal, runningTasks: initialState.runningTasks.size });
    setTimeout(() => process.exit(0), 1500).unref?.();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  log('worker agent online', { centralUrl, workerId, name: config.name || hardware.hostname, roles: config.roles.length, testedMaxConcurrency: config.probe?.testedMaxConcurrency || 0, model });

  let nextHeartbeat = 0;
  while (!initialState.stopping) {
    try {
      if (Date.now() >= nextHeartbeat) {
        const hb = await sendHeartbeat();
        nextHeartbeat = Date.now() + 6000;
        if (hb && hb.ok === false && (hb.status === 401 || hb.status === 403)) {
          log('worker token rejected; stopping', { status: hb.status });
          break;
        }
      }
      let claimedAny = false;
      while (!initialState.stopping && initialState.runningTasks.size < 16) {
        const task = await claimTask();
        if (!task) break;
        claimedAny = true;
        void runTask(task);
        if (initialState.runningTasks.size >= 16) break;
      }
      await sleep(claimedAny ? 350 : 2200);
    } catch (err) {
      log('loop error', { error: String(err?.message || err).slice(0, 300) });
      await sleep(3000);
    }
  }
}

main().catch(err => {
  console.error(`Worker fatal error: ${err?.message || err}`);
  process.exit(1);
});
