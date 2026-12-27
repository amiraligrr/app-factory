import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import { paths } from '../config/index.js';
import { logger } from '../lib/logger.js';
import type { NetworkManager } from '../network/manager.js';
import { truncate } from '../lib/text.js';

interface CdpTarget { id: string; url: string; webSocketDebuggerUrl: string }

interface CdpMessage {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message?: string };
}

class CdpConnection {
  private ws: WebSocket;
  private nextId = 0;
  private pending = new Map<number, { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }>();
  private handlers = new Map<string, Set<(params: Record<string, unknown>) => void>>();
  closed = false;

  constructor(wsUrl: string) {
    const Impl = (globalThis as unknown as { WebSocket?: new (url: string) => WebSocket }).WebSocket;
    if (!Impl) throw new Error('This Node.js build does not provide a WebSocket client');
    this.ws = new Impl(wsUrl);
    this.ws.addEventListener('message', (event: MessageEvent) => {
      let msg: CdpMessage;
      try { msg = JSON.parse(String(event.data)) as CdpMessage; } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const item = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) item.reject(new Error(msg.error.message || 'CDP error'));
        else item.resolve(msg.result || {});
      } else if (msg.method) {
        for (const handler of this.handlers.get(msg.method) || []) handler(msg.params || {});
      }
    });
    this.ws.addEventListener('close', () => {
      this.closed = true;
      for (const item of this.pending.values()) item.reject(new Error('CDP connection closed'));
      this.pending.clear();
    });
  }

  async ready(timeoutMs = 10_000): Promise<void> {
    if (this.ws.readyState === 1) return;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP connection timeout')), timeoutMs);
      const onOpen = () => { clearTimeout(timer); this.ws.removeEventListener('error', onError); resolve(); };
      const onError = () => { clearTimeout(timer); reject(new Error('CDP connection failed')); };
      this.ws.addEventListener('open', onOpen, { once: true });
      this.ws.addEventListener('error', onError, { once: true });
    });
  }

  send(method: string, params: Record<string, unknown> = {}, timeoutMs = 30_000): Promise<Record<string, unknown>> {
    if (this.closed) return Promise.reject(new Error('CDP connection is closed'));
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error(`CDP ${method} timed out`)); }, timeoutMs);
      this.pending.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: err => { clearTimeout(timer); reject(err); },
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method: string, handler: (params: Record<string, unknown>) => void): () => void {
    if (!this.handlers.has(method)) this.handlers.set(method, new Set());
    this.handlers.get(method)!.add(handler);
    return () => this.handlers.get(method)?.delete(handler);
  }

  close(): void {
    this.closed = true;
    try { this.ws.close(); } catch { /* ignore */ }
  }
}

export interface PageResult {
  url: string;
  finalUrl: string;
  title: string;
  text: string;
  html: string;
  links: Array<{ text: string; href: string }>;
  jsonLd: string[];
  status: number | null;
  durationMs: number;
  via: 'browser';
}

function findChromium(): string | null {
  const candidates = ['/snap/bin/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/microsoft-edge', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'];
  for (const candidate of candidates) {
    try { if (fs.existsSync(candidate)) return candidate; } catch { /* ignore */ }
  }
  return null;
}

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function killOrphans(marker: string): void {
  try {
    for (const pid of fs.readdirSync('/proc').filter(p => /^\d+$/.test(p))) {
      if (Number(pid) === process.pid) continue;
      try {
        const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
        if (cmdline.includes(marker) && /chrom(e|ium)/i.test(cmdline)) {
          process.kill(Number(pid), 'SIGTERM');
          logger.warn('stopped orphaned research browser', { pid });
        }
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
}

export class BrowserManager {
  private chromiumPath: string | null = findChromium();
  private process: ChildProcess | null = null;
  private port = 0;
  private connection: CdpConnection | null = null;
  private targetId: string | null = null;
  private idleTimer: NodeJS.Timeout | null = null;
  private profileDir: string;
  private proxyUrl: string | null = null;
  private starting: Promise<void> | null = null;
  private pageBusy = false;

  constructor(private network: NetworkManager, private idleMs = 600_000) {
    const snapProfile = path.join(os.homedir(), 'snap', 'chromium', 'common', 'appfactory-browser');
    this.profileDir = this.chromiumPath === '/snap/bin/chromium' ? snapProfile : paths.browserDir;
  }

  isAvailable(): boolean { return Boolean(this.chromiumPath); }
  isRunning(): boolean { return Boolean(this.process && !this.process.killed); }
  getProfileDir(): string { return this.profileDir; }

  private buildProxyArg(): string {
    const label = this.network.proxyLabel;
    return label;
  }

  async start(): Promise<void> {
    if (this.isRunning() && this.connection && !this.connection.closed) return;
    if (this.starting) return this.starting;
    this.starting = this.startInternal().finally(() => { this.starting = null; });
    return this.starting;
  }

  private async startInternal(): Promise<void> {
    if (!this.chromiumPath) throw new Error('No Chromium-based system browser found. Install chromium or configure browser research as unavailable.');
    fs.mkdirSync(this.profileDir, { recursive: true, mode: 0o700 });
    killOrphans(this.profileDir);
    this.port = await freePort();
    const proxy = this.buildProxyArg();
    const args = [
      '--headless=new',
      '--no-sandbox',
      '--disable-gpu',
      '--disable-dev-shm-usage',
      '--disable-extensions',
      '--disable-sync',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-default-apps',
      '--disable-features=Translate,MediaRouter,OptimizationHints',
      '--mute-audio',
      '--disable-breakpad',
      '--disable-crash-reporter',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-blink-features=AutomationControlled',
      '--window-size=1280,900',
      `--user-data-dir=${this.profileDir}`,
      `--proxy-server=${proxy}`,
      `--remote-debugging-port=${this.port}`,
      'about:blank',
    ];
    logger.info('starting research browser', { chromium: this.chromiumPath, port: this.port, proxy });
    this.process = spawn(this.chromiumPath, args, { stdio: 'ignore', detached: false });
    this.process.on('exit', (code) => {
      logger.warn('research browser exited', { code });
      this.connection?.close();
      this.process = null;
      this.connection = null;
      this.targetId = null;
    });

    const deadline = Date.now() + 25_000;
    let version: { webSocketDebuggerUrl?: string } | null = null;
    while (Date.now() < deadline) {
      try {
        const res = await fetch(`http://127.0.0.1:${this.port}/json/version`, { signal: AbortSignal.timeout(1500) });
        if (res.ok) { version = await res.json() as { webSocketDebuggerUrl?: string }; break; }
      } catch { /* not ready */ }
      await new Promise(r => setTimeout(r, 400));
    }
    if (!version?.webSocketDebuggerUrl) {
      this.stop();
      throw new Error('Research browser started but its debugging endpoint did not become ready');
    }
    this.connection = new CdpConnection(version.webSocketDebuggerUrl);
    await this.connection.ready();
    this.scheduleIdleShutdown();
  }

  private scheduleIdleShutdown(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => {
      if (!this.pageBusy) void this.stop();
    }, this.idleMs);
    this.idleTimer.unref?.();
  }

  async fetchPage(url: string, opts: { timeoutMs?: number; waitMs?: number; blockAssets?: boolean } = {}): Promise<PageResult> {
    if (this.pageBusy) throw new Error('Research browser is busy with another page; only one heavy page at a time is allowed');
    this.pageBusy = true;
    const started = Date.now();
    try {
      await this.start();
      if (!this.connection) throw new Error('Research browser connection is not ready');
      if (this.idleTimer) clearTimeout(this.idleTimer);
      const parsed = new URL(url);
      if (!/^https?:$/.test(parsed.protocol)) throw new Error('Only http(s) URLs may be opened by the research browser');

      if (this.targetId) {
        try { await this.connection.send('Target.closeTarget', { targetId: this.targetId }, 5000); } catch { /* ignore */ }
        this.targetId = null;
      }
      const target = await this.connection.send('Target.createTarget', { url: 'about:blank' }, 10_000);
      const targetId = String(target.targetId || '');
      if (!targetId) throw new Error('Browser did not create a page target');
      this.targetId = targetId;
      const attach = await this.connection.send('Target.attachToTarget', { targetId, flatten: true }, 10_000);
      const sessionId = String(attach.sessionId || '');
      if (!sessionId) throw new Error('Could not attach to browser page target');

      const send = (method: string, params: Record<string, unknown> = {}, timeoutMs = 20_000) =>
        this.connection!.send(method, { ...params, sessionId }, timeoutMs);

      await send('Page.enable');
      await send('Runtime.enable');
      await send('Network.enable');
      if (opts.blockAssets !== false) {
        try {
          await send('Network.setBlockedURLs', { urls: ['*.png*', '*.jpg*', '*.jpeg*', '*.webp*', '*.gif*', '*.svg*', '*.woff*', '*.woff2*', '*.ttf*', '*.mp4*', '*.webm*'] });
        } catch { /* optional optimization */ }
      }
      try { await send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false }); } catch { /* optional */ }

      let status: number | null = null;
      const responseHandler = this.connection.on('Network.responseReceived', (params) => {
        const response = params.response as { status?: number; url?: string } | undefined;
        if (response?.url === url || response?.url === parsed.toString()) status = response.status ?? null;
      });

      const loaded = new Promise<void>((resolve) => {
        const timer = setTimeout(() => { off(); resolve(); }, opts.timeoutMs ?? 30_000);
        const off = this.connection!.on('Page.loadEventFired', () => { clearTimeout(timer); off(); resolve(); });
      });
      const nav = await send('Page.navigate', { url: parsed.toString() }, 20_000);
      if (nav.errorText) throw new Error(`Browser navigation failed: ${String(nav.errorText)}`);
      await loaded;
      responseHandler();
      await new Promise(r => setTimeout(r, opts.waitMs ?? 2500));

      const evaluation = await send('Runtime.evaluate', {
        expression: `(() => {
          const links = Array.from(document.querySelectorAll('a[href]')).slice(0, 300).map(a => ({text: (a.innerText || a.getAttribute('aria-label') || '').trim().slice(0, 160), href: a.href})).filter(l => l.href.startsWith('http'));
          const jsonLd = Array.from(document.querySelectorAll('script[type="application/ld+json"]')).slice(0, 12).map(s => s.textContent || '');
          return JSON.stringify({
            title: document.title || '',
            url: location.href,
            text: (document.body && document.body.innerText ? document.body.innerText : '').slice(0, 80000),
            html: (document.documentElement ? document.documentElement.outerHTML : '').slice(0, 400000),
            links,
            jsonLd
          });
        })()`,
        returnByValue: true,
        awaitPromise: true,
      }, 30_000);
      const raw = (evaluation.result as { value?: string } | undefined)?.value;
      if (!raw) throw new Error('Browser returned an empty page payload');
      const page = JSON.parse(raw) as { title: string; url: string; text: string; html: string; links: Array<{ text: string; href: string }>; jsonLd: string[] };
      return {
        url,
        finalUrl: page.url || url,
        title: page.title,
        text: truncate(page.text, 60_000),
        html: page.html,
        links: page.links,
        jsonLd: page.jsonLd,
        status,
        durationMs: Date.now() - started,
        via: 'browser',
      };
    } finally {
      this.pageBusy = false;
      if (this.connection) {
        if (this.targetId) {
          try { await this.connection.send('Target.closeTarget', { targetId: this.targetId }, 5000); } catch { /* ignore */ }
          this.targetId = null;
        }
      }
      this.scheduleIdleShutdown();
    }
  }

  async stop(): Promise<void> {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    this.connection?.close();
    this.connection = null;
    this.targetId = null;
    if (this.process) {
      try { this.process.kill('SIGTERM'); } catch { /* ignore */ }
      this.process = null;
      logger.info('research browser stopped');
    }
  }

  getMemoryHint(): string {
    return this.profileDir;
  }
}
