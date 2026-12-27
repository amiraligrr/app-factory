import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import fetch, { type Response, type RequestInit } from 'node-fetch';
import FormData from 'form-data';
import { HttpProxyAgent } from 'http-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import { SocksProxyAgent } from 'socks-proxy-agent';
import type { AppConfig, AppSecrets } from '../config/index.js';
import { logger } from '../lib/logger.js';
import { parseInstallCount } from '../lib/text.js';

export type ProxyProtocol = 'http' | 'socks5';
export type Route = 'proxy' | 'direct';

export interface FetchOptions {
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
  maxBytes?: number;
  retries?: number;
  route?: Route;
}

export interface FetchResult {
  url: string;
  finalUrl: string;
  status: number;
  ok: boolean;
  text: string;
  contentType: string;
  route: Route;
  durationMs: number;
  bytes: number;
}

export interface ProxyHealth {
  ok: boolean;
  protocol: ProxyProtocol;
  host: string;
  port: number;
  checkedAt: number;
  latencyMs: number | null;
  exitIp: string | null;
  error: string | null;
  consecutiveFailures: number;
}

export interface LeakTestResult {
  passed: boolean;
  proxiedExitIp: string | null;
  directExitIp: string | null;
  proxyCheckOk: boolean;
  directCheckOk: boolean;
  distinctExitIps: boolean | null;
  noSilentFallback: boolean;
  proxyOnlyHosts: string[];
  checkedAt: number;
  notes: string[];
}

export interface DetectedProxy {
  protocol: ProxyProtocol;
  host: string;
  port: number;
  latencyMs: number | null;
  exitIp: string | null;
  source: string;
}

const BROWSER_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36 AppFactory/0.1';

export class NetworkPolicyError extends Error {
  code: 'proxy_failed' | 'invalid_url' | 'too_large' | 'http_error';
  route: Route;
  constructor(message: string, code: NetworkPolicyError['code'], route: Route) {
    super(message);
    this.name = 'NetworkPolicyError';
    this.code = code;
    this.route = route;
  }
}

function safeHost(url: string): string {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

function isLocalHost(host: string): boolean {
  return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host.endsWith('.local');
}

function domainMatches(host: string, domain: string): boolean {
  const d = domain.toLowerCase().trim();
  return host === d || host.endsWith(`.${d}`);
}

function psiphonRunning(): boolean {
  try {
    for (const pid of fs.readdirSync('/proc').filter(p => /^\d+$/.test(p))) {
      try {
        const cmd = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replace(/\0/g, ' ');
        if (/psiphon-tunnel-core|psiphon\.config/.test(cmd)) return true;
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  return false;
}

export class NetworkManager extends EventEmitter {
  private getConfig: () => AppConfig['network'];
  private getSecrets: () => AppSecrets;
  private health: ProxyHealth | null = null;
  private healthTimer: NodeJS.Timeout | null = null;
  private inflightHealth: Promise<ProxyHealth> | null = null;
  private lastEmittedState: boolean | null = null;

  constructor(getConfig: () => AppConfig['network'], getSecrets: () => AppSecrets) {
    super();
    this.getConfig = getConfig;
    this.getSecrets = getSecrets;
  }

  get proxyLabel(): string {
    const c = this.getConfig();
    return `${c.protocol}://${c.host}:${c.port}`;
  }

  getHealth(): ProxyHealth | null { return this.health; }
  isPsiphonProcessRunning(): boolean { return psiphonRunning(); }

  resolveRoute(url: string): { route: Route; reason: string } {
    const host = safeHost(url);
    if (!host) return { route: 'direct', reason: 'invalid-url (will fail validation)' };
    if (isLocalHost(host)) return { route: 'direct', reason: 'local host always bypasses proxy' };

    const c = this.getConfig();
    const storeHost = ['myket.ir', 'cafebazaar.ir'].some(d => domainMatches(host, d));
    if (storeHost && c.storePolicy === 'direct') return { route: 'direct', reason: 'Iranian store policy: direct' };
    if (storeHost && c.storePolicy === 'proxy') return { route: 'proxy', reason: 'Iranian store policy: proxy' };
    if (c.directDomains.some(d => domainMatches(host, d))) return { route: 'direct', reason: 'explicit direct-domain rule' };
    return { route: 'proxy', reason: 'default proxy-only policy' };
  }

  private proxyUrl(override?: { protocol: ProxyProtocol; host: string; port: number; username?: string; password?: string }): string {
    const c = this.getConfig();
    const s = this.getSecrets();
    const protocol = override?.protocol ?? c.protocol;
    const host = override?.host ?? c.host;
    const port = override?.port ?? c.port;
    const username = override?.username ?? s.proxyUsername;
    const password = override?.password ?? s.proxyPassword;
    const auth = username ? `${encodeURIComponent(username)}:${encodeURIComponent(password)}@` : '';
    return `${protocol}://${auth}${host}:${port}`;
  }

  private resolveAgent(override?: { protocol: ProxyProtocol; host: string; port: number; username?: string; password?: string }): NonNullable<RequestInit['agent']> {
    const proxyUrl = this.proxyUrl(override);
    const protocol = override?.protocol ?? this.getConfig().protocol;
    if (protocol === 'socks5') {
      const socksAgent = new SocksProxyAgent(proxyUrl);
      return (() => socksAgent) as NonNullable<RequestInit['agent']>;
    }
    const httpAgent = new HttpProxyAgent(proxyUrl);
    const httpsAgent = new HttpsProxyAgent(proxyUrl);
    return ((parsed: URL) => parsed.protocol === 'https:' ? httpsAgent : httpAgent) as NonNullable<RequestInit['agent']>;
  }

  private async request(url: string, options: FetchOptions, route: Route, agent?: RequestInit['agent']): Promise<FetchResult> {
    let parsed: URL;
    try { parsed = new URL(url); } catch { throw new NetworkPolicyError(`Invalid URL: ${url}`, 'invalid_url', route); }
    if (!/^https?:$/.test(parsed.protocol)) throw new NetworkPolicyError(`Unsupported protocol: ${parsed.protocol}`, 'invalid_url', route);
    const timeoutMs = options.timeoutMs ?? this.getConfig().timeoutMs;
    const maxBytes = options.maxBytes ?? 2_000_000;
    const started = Date.now();
    let response: Response;
    try {
      response = await fetch(parsed.toString(), {
        method: options.method || 'GET',
        headers: { 'user-agent': BROWSER_UA, 'accept-language': 'en-US,en;q=0.9,fa;q=0.8', accept: options.headers?.accept || 'text/html,application/json;q=0.9,*/*;q=0.8', ...options.headers },
        body: options.body,
        redirect: 'follow',
        agent,
        size: maxBytes,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const msg = (err as Error).message || 'network failure';
      throw new NetworkPolicyError(
        route === 'proxy' ? `Proxy request failed (${this.proxyLabel}): ${msg}` : `Direct request failed: ${msg}`,
        route === 'proxy' ? 'proxy_failed' : 'http_error',
        route,
      );
    }
    let text = '';
    try { text = await response.text(); }
    catch (err) {
      const e = err as Error & { type?: string };
      if (e.type === 'max-size' || /max-size|content size/i.test(e.message)) {
        throw new NetworkPolicyError(`Response exceeded ${maxBytes} bytes`, 'too_large', route);
      }
      throw new NetworkPolicyError(`Failed to read response: ${e.message}`, 'http_error', route);
    }
    return {
      url,
      finalUrl: response.url || url,
      status: response.status,
      ok: response.ok,
      text,
      contentType: response.headers.get('content-type') || '',
      route,
      durationMs: Date.now() - started,
      bytes: Buffer.byteLength(text),
    };
  }

  /**
   * Central egress function. A proxy-required request NEVER falls back to direct.
   * Retries reuse the same route and fail closed.
   */
  async fetchText(url: string, options: FetchOptions = {}): Promise<FetchResult> {
    const policy = this.resolveRoute(url);
    const route = options.route ?? policy.route;
    if (options.route === 'direct' && policy.route === 'proxy') {
      throw new NetworkPolicyError(`Refusing direct fetch for proxy-only destination ${safeHost(url)}`, 'proxy_failed', 'proxy');
    }
    const attempts = Math.max(1, Math.min(4, (options.retries ?? 0) + 1));
    let lastError: unknown = null;
    for (let attempt = 0; attempt < attempts; attempt++) {
      try {
        const agent = route === 'proxy' ? this.resolveAgent() : undefined;
        const result = await this.request(url, options, route, agent);
        return result;
      } catch (err) {
        lastError = err;
        const retriable = err instanceof NetworkPolicyError && (err.code === 'proxy_failed' || (err.code === 'http_error' && !/certificate/i.test(err.message)));
        if (!retriable || attempt === attempts - 1) break;
        await new Promise(resolve => setTimeout(resolve, 350 * Math.pow(3, attempt)));
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Network request failed');
  }

  async fetchJson<T>(url: string, options: FetchOptions = {}): Promise<{ data: T; result: FetchResult }> {
    const result = await this.fetchText(url, { ...options, headers: { accept: 'application/json', ...options.headers } });
    try { return { data: JSON.parse(result.text) as T, result }; }
    catch { throw new NetworkPolicyError(`Expected JSON from ${safeHost(url)} (HTTP ${result.status})`, 'http_error', result.route); }
  }

  /** Multipart POST through the same centralized proxy policy (Telegram photos). */
  async fetchForm(url: string, form: FormData, timeoutMs = 60_000): Promise<FetchResult> {
    const policy = this.resolveRoute(url);
    const route = policy.route;
    const started = Date.now();
    try {
      const agent = route === 'proxy' ? this.resolveAgent() : undefined;
      const response = await fetch(url, {
        method: 'POST',
        headers: form.getHeaders(),
        body: form as unknown as RequestInit['body'],
        redirect: 'follow',
        agent,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await response.text();
      return { url, finalUrl: response.url || url, status: response.status, ok: response.ok, text, contentType: response.headers.get('content-type') || '', route, durationMs: Date.now() - started, bytes: Buffer.byteLength(text) };
    } catch (err) {
      throw new NetworkPolicyError(`Multipart request failed (${route}): ${(err as Error).message}`, 'proxy_failed', route);
    }
  }

  /** Explicit direct diagnostic fetch. This is only for doctor/leak tests, never a silent fallback. */
  async directFetchText(url: string, options: FetchOptions = {}): Promise<FetchResult> {
    return this.request(url, options, 'direct', undefined);
  }

  private async checkViaProxy(override?: { protocol: ProxyProtocol; host: string; port: number }, timeoutMs?: number): Promise<{ ok: boolean; exitIp: string | null; latencyMs: number | null; error: string | null }> {
    const targets = [
      { url: 'https://api.ipify.org?format=json', json: true },
      { url: 'https://icanhazip.com', json: false },
      { url: 'https://ifconfig.me/ip', json: false },
    ];
    const started = Date.now();
    let lastError = 'No proxy target answered';
    for (const target of targets) {
      try {
        const agent = this.resolveAgent(override);
        const res = await this.request(target.url, { timeoutMs: timeoutMs ?? Math.min(this.getConfig().timeoutMs, 12_000), retries: 0, maxBytes: 100_000 }, 'proxy', agent);
        if (!res.ok) { lastError = `HTTP ${res.status}`; continue; }
        let exitIp: string | null = null;
        try { exitIp = target.json ? ((JSON.parse(res.text) as { ip?: string }).ip || null) : (res.text.trim().split(/\s+/)[0] || null); }
        catch { exitIp = res.text.trim().slice(0, 80) || null; }
        if (exitIp) return { ok: true, exitIp, latencyMs: Date.now() - started, error: null };
        lastError = 'No exit IP returned';
      } catch (err) {
        lastError = (err as Error).message;
      }
    }
    return { ok: false, exitIp: null, latencyMs: null, error: lastError };
  }

  async healthCheck(force = false): Promise<ProxyHealth> {
    if (!force && this.health && Date.now() - this.health.checkedAt < 15_000) return this.health;
    if (this.inflightHealth) return this.inflightHealth;
    this.inflightHealth = (async () => {
      const c = this.getConfig();
      const result = await this.checkViaProxy();
      const previousFailures = this.health?.consecutiveFailures || 0;
      const health: ProxyHealth = {
        ok: result.ok,
        protocol: c.protocol,
        host: c.host,
        port: c.port,
        checkedAt: Date.now(),
        latencyMs: result.latencyMs,
        exitIp: result.exitIp,
        error: result.error,
        consecutiveFailures: result.ok ? 0 : previousFailures + 1,
      };
      this.health = health;
      if (this.lastEmittedState === null || this.lastEmittedState !== health.ok) {
        this.lastEmittedState = health.ok;
        this.emit(health.ok ? 'up' : 'down', health);
        logger[health.ok ? 'info' : 'warn']('proxy health changed', { ok: health.ok, label: this.proxyLabel, latencyMs: health.latencyMs, error: health.error });
      }
      return health;
    })();
    try { return await this.inflightHealth; } finally { this.inflightHealth = null; }
  }

  async assertProxyAvailable(): Promise<ProxyHealth> {
    const health = await this.healthCheck(true);
    if (!health.ok) throw new NetworkPolicyError(`Psiphon proxy unavailable: ${health.error || 'unknown error'}`, 'proxy_failed', 'proxy');
    return health;
  }

  async detect(): Promise<{ candidates: DetectedProxy[]; psiphonProcess: boolean; inferredConfigPath: string | null }> {
    const ports = new Map<string, { protocol: ProxyProtocol; port: number; source: string; host: string }>();
    const configPaths = [path.join(os.homedir(), 'PsiphonLinux', 'psiphon.config'), '/etc/psiphon/psiphon.config'];
    let inferredConfigPath: string | null = null;
    for (const configPath of configPaths) {
      try {
        const raw = fs.readFileSync(configPath, 'utf8');
        const json = JSON.parse(raw) as Record<string, unknown>;
        inferredConfigPath = configPath;
        if (typeof json.LocalHttpProxyPort === 'number') ports.set(`http:${json.LocalHttpProxyPort}`, { protocol: 'http', port: json.LocalHttpProxyPort, source: configPath, host: '127.0.0.1' });
        if (typeof json.LocalSocksProxyPort === 'number') ports.set(`socks5:${json.LocalSocksProxyPort}`, { protocol: 'socks5', port: json.LocalSocksProxyPort, source: configPath, host: '127.0.0.1' });
      } catch { /* unreadable without root is expected */ }
    }
    for (const [protocol, port] of [['http', 8081], ['socks5', 1081], ['http', 8118], ['socks5', 9050], ['http', 1080]] as Array<[ProxyProtocol, number]>) {
      ports.set(`${protocol}:${port}`, { protocol, port, source: 'probe', host: '127.0.0.1' });
    }
    const candidates: DetectedProxy[] = [];
    for (const candidate of ports.values()) {
      if (candidates.some(c => c.port === candidate.port && c.protocol === candidate.protocol)) continue;
      const result = await this.checkViaProxy(candidate, 7000);
      if (result.ok) candidates.push({ ...candidate, latencyMs: result.latencyMs, exitIp: result.exitIp });
    }
    return { candidates, psiphonProcess: psiphonRunning(), inferredConfigPath };
  }

  async leakTest(): Promise<LeakTestResult> {
    const notes: string[] = [];
    const health = await this.healthCheck(true);
    const proxyCheckOk = health.ok;
    const proxiedExitIp = health.exitIp;
    let directExitIp: string | null = null;
    let directCheckOk = false;
    try {
      const direct = await this.directFetchText('https://api.ipify.org?format=json', { timeoutMs: 10_000, maxBytes: 50_000 });
      directCheckOk = direct.ok;
      try { directExitIp = (JSON.parse(direct.text) as { ip?: string }).ip || null; } catch { directExitIp = null; }
    } catch (err) {
      notes.push(`Direct exit-IP check failed (this can be expected on restricted networks): ${(err as Error).message}`);
    }
    const distinct = directCheckOk && proxiedExitIp && directExitIp ? proxiedExitIp !== directExitIp : null;
    if (distinct === false) notes.push('CRITICAL: proxy and direct requests report the same exit IP. Traffic may not be traversing Psiphon.');
    if (distinct === null) notes.push('Could not compare exit IPs; proxy-only enforcement was tested separately.');

    let noSilentFallback = false;
    const c = this.getConfig();
    try {
      const temp = new NetworkManager(
        () => ({ ...c, port: 9, host: '127.0.0.1', protocol: 'http' }),
        () => ({ ...this.getSecrets(), proxyUsername: '', proxyPassword: '' }),
      );
      try {
        await temp.fetchText('https://api.ipify.org?format=json', { timeoutMs: 2500, maxBytes: 50_000 });
        notes.push('CRITICAL: request with a dead proxy unexpectedly succeeded; silent fallback may exist.');
      } catch {
        noSilentFallback = true;
        notes.push('Dead-proxy test failed closed, as required (no direct fallback).');
      }
    } catch (err) {
      notes.push(`Unable to run dead-proxy test: ${(err as Error).message}`);
    }

    const proxyOnlyHosts = ['reddit.com', 'news.ycombinator.com', 'github.com', 'api.telegram.org']
      .filter(h => this.resolveRoute(`https://${h}/`).route === 'proxy');

    const passed = proxyCheckOk && noSilentFallback && distinct !== false;
    return {
      passed,
      proxiedExitIp,
      directExitIp,
      proxyCheckOk,
      directCheckOk,
      distinctExitIps: distinct,
      noSilentFallback,
      proxyOnlyHosts,
      checkedAt: Date.now(),
      notes,
    };
  }

  start(): void {
    if (this.healthTimer) return;
    const tick = async () => {
      try { await this.healthCheck(true); } catch (err) { logger.warn('proxy health check failed', { error: (err as Error).message }); }
    };
    void tick();
    this.healthTimer = setInterval(tick, this.getConfig().healthIntervalMs);
    this.healthTimer.unref?.();
  }

  stop(): void {
    if (this.healthTimer) clearInterval(this.healthTimer);
    this.healthTimer = null;
  }

  refreshInterval(): void {
    if (!this.healthTimer) return;
    this.stop();
    this.start();
  }

  static parseInstalls(raw: string) {
    return parseInstallCount(raw);
  }
}
