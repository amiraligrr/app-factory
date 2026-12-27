import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { paths } from '../config/index.js';
import type { ConfigStore } from '../config/index.js';
import type { NetworkManager } from '../network/manager.js';
import type { OpencodeClient } from '../opencode/client.js';
import type { TelegramBot } from '../telegram/bot.js';
import type { ResourceManager } from '../resource/manager.js';
import type { BrowserManager } from '../research/browser.js';
import type { ArionClient } from '../arion/client.js';

export interface MachineInfo {
  generatedAt: string;
  hostname: string;
  platform: string;
  release: string;
  kernel: string;
  cpu: { model: string; cores: number };
  memory: { totalMb: number; availableMb: number; swapTotalMb: number; swapUsedMb: number };
  disk: { path: string; totalGb: number; freeGb: number; usedPercent: number };
  gpu: string[];
  node: string;
  opencode: { path: string; version: string };
  browsers: string[];
  psiphon: { processRunning: boolean; readableConfig: string | null; ports: Record<string, number> };
  display: { DISPLAY: string; WAYLAND_DISPLAY: string };
}

export interface DiagnosticCheck {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail' | 'skip';
  detail: string;
  durationMs?: number;
}

function readFirstMatch(file: string, pattern: RegExp): string {
  try {
    const m = fs.readFileSync(file, 'utf8').match(pattern);
    return m ? m[1].trim() : '';
  } catch { return ''; }
}

function findProcess(pattern: RegExp): boolean {
  try {
    for (const pid of fs.readdirSync('/proc').filter(p => /^\d+$/.test(p))) {
      try {
        const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
        if (pattern.test(cmd)) return true;
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  return false;
}

export function getMachineInfo(): MachineInfo {
  let totalMb = Math.round(os.totalmem() / (1024 * 1024));
  let availableMb = Math.round(os.freemem() / (1024 * 1024));
  let swapTotalMb = 0;
  let swapUsedMb = 0;
  if (process.platform === 'linux') {
    try {
      const mem = fs.readFileSync('/proc/meminfo', 'utf8');
      const kb = (name: string) => Number((mem.match(new RegExp(`^${name}:\\s+(\\d+)`, 'm')) || [])[1] || 0);
      totalMb = Math.round(kb('MemTotal') / 1024);
      availableMb = Math.round(kb('MemAvailable') / 1024);
      swapTotalMb = Math.round(kb('SwapTotal') / 1024);
      swapUsedMb = Math.round((kb('SwapTotal') - kb('SwapFree')) / 1024);
    } catch { /* use os fallback */ }
  }
  let disk = { path: paths.dataDir, totalGb: 0, freeGb: 0, usedPercent: 0 };
  try {
    const stats = fs.statfsSync(paths.dataDir);
    const total = Number(stats.blocks) * Number(stats.bsize);
    const free = Number(stats.bavail) * Number(stats.bsize);
    disk = { path: paths.dataDir, totalGb: Number((total / 1e9).toFixed(1)), freeGb: Number((free / 1e9).toFixed(1)), usedPercent: total ? Math.round((1 - free / total) * 100) : 0 };
  } catch { /* ignore */ }

  let gpu: string[] = [];
  try {
    gpu = execFileSync('lspci', [], { timeout: 4000, encoding: 'utf8' }).split('\n').filter(l => /vga|3d|display/i.test(l)).map(l => l.replace(/^[0-9a-f:.]+ /, '').trim());
  } catch { /* lspci may be unavailable */ }

  let opencodeVersion = '';
  let opencodePath = '';
  if (process.platform === 'linux') {
    try {
      opencodeVersion = execFileSync('bash', ['-lc', 'command -v opencode && opencode --version'], { timeout: 8000, encoding: 'utf8' }).trim().split('\n').pop() || '';
      opencodePath = execFileSync('bash', ['-lc', 'command -v opencode'], { timeout: 4000, encoding: 'utf8' }).trim();
    } catch { /* ignore */ }
  } else {
    try {
      opencodePath = execFileSync(process.platform === 'win32' ? 'where' : 'which', ['opencode'], { timeout: 4000, encoding: 'utf8' }).trim().split('\n')[0] || '';
      opencodeVersion = execFileSync('opencode', ['--version'], { shell: process.platform === 'win32', timeout: 8000, encoding: 'utf8' }).trim().split('\n').pop() || '';
    } catch { /* ignore */ }
  }

  const browserCandidates = [
    '/snap/bin/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/firefox', '/snap/bin/firefox',
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  const browsers = browserCandidates.filter(p => { try { return fs.existsSync(p); } catch { return false; } });

  const readableConfigs = [path.join(os.homedir(), 'PsiphonLinux', 'psiphon.config'), '/etc/psiphon/psiphon.config'];
  let readableConfig: string | null = null;
  let ports: Record<string, number> = {};
  for (const file of readableConfigs) {
    try {
      const raw = fs.readFileSync(file, 'utf8');
      const json = JSON.parse(raw) as Record<string, unknown>;
      readableConfig = file;
      if (typeof json.LocalHttpProxyPort === 'number') ports.http = json.LocalHttpProxyPort;
      if (typeof json.LocalSocksProxyPort === 'number') ports.socks5 = json.LocalSocksProxyPort;
      break;
    } catch { /* ignore unreadable root config */ }
  }

  return {
    generatedAt: new Date().toISOString(),
    hostname: os.hostname(),
    platform: `${os.type()} ${os.release()}`,
    release: readFirstMatch('/etc/os-release', /^PRETTY_NAME="?([^"\n]+)"?/m) || `${os.type()} ${os.release()}`,
    kernel: os.release(),
    cpu: { model: readFirstMatch('/proc/cpuinfo', /^model name\s*:\s*(.+)$/m) || os.cpus()[0]?.model || 'unknown', cores: typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length },
    memory: { totalMb, availableMb, swapTotalMb, swapUsedMb },
    disk,
    gpu,
    node: process.version,
    opencode: { path: opencodePath, version: opencodeVersion },
    browsers,
    psiphon: { processRunning: findProcess(/psiphon-tunnel-core|psiphon\.config/), readableConfig, ports },
    display: { DISPLAY: process.env.DISPLAY || '', WAYLAND_DISPLAY: process.env.WAYLAND_DISPLAY || '' },
  };
}

export interface DiagnosticsDeps {
  configStore: ConfigStore;
  network: NetworkManager;
  opencode: OpencodeClient;
  telegram: TelegramBot;
  resources: ResourceManager;
  browser: BrowserManager;
  arion?: ArionClient;
}

export async function runDiagnostics(deps: DiagnosticsDeps, options: { quick?: boolean } = {}): Promise<{ machine: MachineInfo; checks: DiagnosticCheck[]; summary: { pass: number; warn: number; fail: number }; generatedAt: string; writtenTo: string }> {
  const machine = getMachineInfo();
  const checks: DiagnosticCheck[] = [];
  const check = async (id: string, label: string, fn: () => Promise<Omit<DiagnosticCheck, 'id' | 'label' | 'durationMs'>> | Omit<DiagnosticCheck, 'id' | 'label' | 'durationMs'>) => {
    const started = Date.now();
    try {
      const result = await fn();
      checks.push({ id, label, ...result, durationMs: Date.now() - started });
    } catch (err) {
      checks.push({ id, label, status: 'fail', detail: (err as Error).message, durationMs: Date.now() - started });
    }
  };

  await check('node', 'Node.js runtime', () => ({ status: Number(process.versions.node.split('.')[0]) >= 22 ? 'pass' : 'fail', detail: `Node ${process.version}` }));
  await check('data-dir', 'Data directory writable', () => {
    fs.mkdirSync(paths.dataDir, { recursive: true, mode: 0o700 });
    const test = path.join(paths.tmpDir, `write-test-${Date.now()}`);
    fs.mkdirSync(paths.tmpDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(test, 'ok', { mode: 0o600 });
    fs.unlinkSync(test);
    return { status: 'pass', detail: paths.dataDir };
  });
  await check('opencode', 'OpenCode service + DeepSeek model', async () => {
    const result = await deps.opencode.testConnection();
    const cfg = deps.configStore.get().opencode;
    return {
      status: result.ok ? 'pass' : result.serviceOnline && result.authOk ? 'fail' : 'fail',
      detail: result.ok ? `${result.baseUrl} · ${cfg.provider}/${cfg.model} · ${result.modelsSeen} models` : (result.error || 'unavailable'),
    };
  });
  await check('proxy', 'Psiphon proxy health', async () => {
    const health = await deps.network.healthCheck(true);
    return { status: health.ok ? 'pass' : 'fail', detail: health.ok ? `${deps.network.proxyLabel} · ${health.latencyMs} ms · exit ${health.exitIp}` : (health.error || 'unavailable') };
  });
  if (!options.quick) {
    await check('leak', 'Proxy fail-closed verification', async () => {
      const result = await deps.network.leakTest();
      return {
        status: result.passed ? 'pass' : result.proxyCheckOk ? 'warn' : 'fail',
        detail: `proxy=${result.proxyCheckOk ? 'ok' : 'fail'} noFallback=${result.noSilentFallback ? 'ok' : 'fail'} distinctIP=${result.distinctExitIps === null ? 'unverified' : result.distinctExitIps ? 'yes' : 'no'}`,
      };
    });
  }
  await check('telegram', 'Telegram bot configuration', async () => {
    const secrets = deps.configStore.getSecrets();
    const owner = deps.configStore.get().telegram.ownerUserId;
    if (!secrets.telegramBotToken) return { status: 'warn', detail: 'Bot token not configured (optional; required for Telegram control)' };
    if (!owner) return { status: 'warn', detail: 'Authorized Telegram user ID is missing' };
    const result = await deps.telegram.testConnection();
    return { status: result.ok ? 'pass' : 'fail', detail: result.ok ? `Bot @${result.username || 'unknown'} authorized for owner ${owner.slice(0, 3)}…` : (result.error || 'failed') };
  });
  await check('browser', 'System browser for research', () => ({ status: deps.browser.isAvailable() ? 'pass' : 'warn', detail: deps.browser.isAvailable() ? `${deps.browser.getProfileDir()}` : 'Chromium not found; HTTP-only research remains available' }));
  await check('psiphon-process', 'Psiphon process', () => ({ status: machine.psiphon.processRunning ? 'pass' : 'warn', detail: machine.psiphon.processRunning ? 'psiphon tunnel core process detected (not modified)' : 'process not detected' }));
  await check('resources', 'Memory headroom', () => {
    const snapshot = deps.resources.getLatest() || deps.resources.sampleOnce();
    const thresholds = deps.configStore.get().resources;
    const status = snapshot.level === 'normal' ? 'pass' : snapshot.level === 'warning' ? 'warn' : 'fail';
    return { status, detail: `${snapshot.availableMb} MB available / ${snapshot.totalMb} MB; warning ${thresholds.warningAvailableMb} MB; critical ${thresholds.criticalAvailableMb} MB` };
  });
  await check('disk', 'Free disk space', () => ({ status: machine.disk.freeGb >= 2 ? 'pass' : 'warn', detail: `${machine.disk.freeGb} GB free of ${machine.disk.totalGb} GB (${machine.disk.usedPercent}% used)` }));
  await check('display', 'Graphical session', () => ({ status: machine.display.DISPLAY || machine.display.WAYLAND_DISPLAY ? 'pass' : 'warn', detail: machine.display.DISPLAY || machine.display.WAYLAND_DISPLAY || 'headless session' }));
  await check('arion', 'ARION integration', async () => {
    const cfg = deps.configStore.get().arion;
    if (!cfg.enabled) return { status: 'warn', detail: 'ARION integration is disabled in settings; generated apps will not be auto-registered.' };
    const secrets = deps.configStore.getSecrets();
    if (!secrets.arionOwnerUsername || !secrets.arionOwnerPassword) {
      return { status: cfg.autoRegister ? 'fail' : 'warn', detail: 'ARION owner credentials are missing; configure them in Settings → ARION before building.' };
    }
    if (!deps.arion) return { status: 'warn', detail: 'ARION client is not attached to diagnostics' };
    const result = await deps.arion.testConnection();
    if (!result.ok) return { status: 'fail', detail: `${result.baseUrl} · ${result.error || 'connection failed'}` };
    return {
      status: 'pass',
      detail: `${result.baseUrl} · owner ${result.owner?.username || 'authenticated'}${result.appCount != null ? ` · ${result.appCount} apps` : ''}`,
    };
  });

  const summary = { pass: checks.filter(c => c.status === 'pass').length, warn: checks.filter(c => c.status === 'warn').length, fail: checks.filter(c => c.status === 'fail').length };
  const generatedAt = new Date().toISOString();
  const payload = { generatedAt, machine, checks, summary, app: { configDir: paths.configDir, dataDir: paths.dataDir, database: paths.dbFile, version: '0.1.0' } };
  const writtenTo = path.join(paths.dataDir, 'machine-report.json');
  fs.mkdirSync(paths.dataDir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(writtenTo, JSON.stringify(payload, null, 2), { mode: 0o600 });
  return { machine, checks, summary, generatedAt, writtenTo };
}
