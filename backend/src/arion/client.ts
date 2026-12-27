import fs from 'node:fs';
import type { ConfigStore } from '../config/index.js';
import { logger } from '../lib/logger.js';

export interface ArionRegistrationInput {
  name: string;
  packageName: string;
  description?: string;
  category?: string;
  version?: string;
  iconPath?: string;
}

export interface ArionRegistration {
  appId: string;
  clientApiKey: string;
  baseUrl: string;
  redirectUri: string;
  packageName: string;
  name: string;
  reused: boolean;
  schemaName: string;
  oauthClientId?: string;
  enabledModules?: string[];
}

export interface ArionApp {
  app_id: string;
  name: string;
  package_name: string;
  status?: string;
  sdk_version?: string | null;
  connection_status?: string;
  first_connected_at?: string | null;
  last_connected_at?: string | null;
  oauth?: {
    enabled?: boolean;
    client_id?: string;
    redirect_uris?: string[];
    allowed_scopes?: string[];
    status?: string;
  };
  modules?: Array<{ key?: string; enabled?: boolean }>;
  verification?: Record<string, unknown>;
  [key: string]: unknown;
}

interface ArionModuleInfo {
  key?: string;
  enabled?: boolean;
}

interface ArionSchemaInfo {
  id?: number;
  name?: string;
  enabled?: boolean;
}

export interface ArionTestResult {
  ok: boolean;
  baseUrl: string;
  authenticated: boolean;
  owner: { username: string | null; name: string | null } | null;
  appCount: number | null;
  error: string | null;
}

export interface ArionAppSummary {
  connectionStatus: string;
  firstConnectedAt: string | null;
  lastConnectedAt: string | null;
  sdkVersion: string | null;
  appVersion: string | null;
  modulesVerified: boolean;
  reportedModules: string[];
  verifiedModules: string[];
  pendingModules: string[];
}

interface LoginSession {
  cookie: string;
  csrf: string;
  expiresAt: number;
  key: string;
}

const CATEGORIES = new Set(['game', 'utility', 'productivity', 'lifestyle', 'education', 'finance', 'health', 'social', 'entertainment', 'other']);

/** Modules a generated Android app depends on for its standard ARION wiring. */
const REQUIRED_MODULES = ['analytics', 'records', 'ads', 'remote_config', 'branding', 'error_reports', 'cloud_sync'] as const;
const HOUSE_AD_CAMPAIGN_NAME = 'ARION House Ad';

function conciseArionName(raw: string): string {
  let value = String(raw || '').replace(/["'“”]/g, '').replace(/\s+/g, ' ').trim();
  const head = value.split(/[:؛;–—|\-]/)[0].trim();
  if (head.length >= 2) value = head;
  const words = value.split(' ').filter(Boolean);
  if (words.length > 4) value = words.slice(0, 4).join(' ');
  if (value.length > 28) value = value.slice(0, 28).trim();
  return value.slice(0, 60) || 'AppFactory App';
}

function cleanCategory(value: string | undefined, fallback: string): string {
  const normalized = String(value || '').trim().toLowerCase();
  return CATEGORIES.has(normalized) ? normalized : (CATEGORIES.has(fallback) ? fallback : 'utility');
}

function parseUtc(value: unknown): number | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const iso = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const time = Date.parse(iso);
  return Number.isFinite(time) ? time : null;
}

function canonicalRedirectUri(packageName: string): string {
  return `arion-${packageName.trim().toLowerCase()}://oauth/callback`;
}

function safeBaseUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^\s/]+/i.test(trimmed)) {
    throw new Error('ARION base URL must start with http:// or https://');
  }
  return trimmed;
}

/**
 * Owner-side ARION connector for AppFactory.
 *
 * Uses the single ARION owner credentials stored encrypted in AppFactory
 * secrets, creates/reuses one ARION application per generated package name,
 * ensures OAuth redirect, required modules and the `app_action` record schema,
 * and returns only the public client key for embedding in the APK. Owner
 * credentials never leave this backend and are never written to a build.
 */
export class ArionClient {
  private session: LoginSession | null = null;

  constructor(private configStore: ConfigStore) {}

  private get baseUrl(): string {
    return safeBaseUrl(this.configStore.get().arion.baseUrl || 'https://arion.amiraligrr.ir/api/v1');
  }

  private storedCredentials(): { username: string; password: string } {
    const secrets = this.configStore.getSecrets();
    if (!secrets.arionOwnerUsername || !secrets.arionOwnerPassword) {
      throw new Error('ARION owner credentials are not configured in AppFactory secrets');
    }
    return { username: secrets.arionOwnerUsername, password: secrets.arionOwnerPassword };
  }

  private async authenticate(baseUrl: string, username: string, password: string): Promise<LoginSession> {
    const response = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ username, password }),
      signal: AbortSignal.timeout(25_000),
    });
    const text = await response.text();
    let parsed: { data?: { csrf_token?: string; expires_at?: string; owner?: { username?: string; name?: string } }; error?: { message?: string } } = {};
    try { parsed = text ? JSON.parse(text) : {}; } catch { /* handled below */ }
    if (!response.ok || !parsed.data?.csrf_token) {
      throw new Error(`ARION owner login failed (${response.status}): ${parsed.error?.message || text.slice(0, 200)}`);
    }
    const setCookies = typeof response.headers.getSetCookie === 'function'
      ? response.headers.getSetCookie()
      : [response.headers.get('set-cookie') || ''];
    const cookie = setCookies.map(item => item.split(';')[0]).filter(Boolean).join('; ');
    if (!cookie) throw new Error('ARION owner login did not return a session cookie');
    const expiry = parseUtc(parsed.data.expires_at) || (Date.now() + 60 * 60_000);
    return { cookie, csrf: parsed.data.csrf_token, expiresAt: expiry, key: `${baseUrl}|${username}` };
  }

  async login(force = false): Promise<void> {
    const baseUrl = this.baseUrl;
    const { username, password } = this.storedCredentials();
    const key = `${baseUrl}|${username}`;
    if (!force && this.session && this.session.key === key && Date.now() < this.session.expiresAt - 60_000) return;
    this.session = await this.authenticate(baseUrl, username, password);
    logger.info('ARION owner session established', { baseUrl });
  }

  private async authorizedGet<T>(baseUrl: string, session: LoginSession, path: string): Promise<T> {
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'GET',
      headers: { accept: 'application/json', cookie: session.cookie },
      signal: AbortSignal.timeout(20_000),
    });
    const text = await response.text();
    let parsed: { data?: T; error?: { message?: string } } = {};
    try { parsed = text ? JSON.parse(text) : {}; } catch { /* handled below */ }
    if (!response.ok) {
      throw new Error(`ARION GET ${path} failed (${response.status}): ${parsed.error?.message || text.slice(0, 200)}`);
    }
    return (parsed.data ?? (parsed as unknown)) as T;
  }

  private async request<T>(path: string, method = 'GET', body?: unknown, retry = true): Promise<T> {
    await this.login();
    if (!this.session) throw new Error('ARION session unavailable');
    const baseUrl = this.baseUrl;
    const headers: Record<string, string> = {
      accept: 'application/json',
      cookie: this.session.cookie,
    };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (method !== 'GET' && method !== 'HEAD') headers['X-CSRF-Token'] = this.session.csrf;
    let response: Response;
    try {
      response = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      // Idempotent reads are retried once on transient network errors.
      if (method === 'GET' || method === 'HEAD') {
        await new Promise(resolve => setTimeout(resolve, 500));
        response = await fetch(`${baseUrl}${path}`, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(30_000),
        });
      } else {
        throw new Error(`ARION ${method} ${path} network error: ${(err as Error).message}`);
      }
    }
    const text = await response.text();
    let parsed: { data?: T; error?: { code?: string; message?: string; details?: unknown } } = {};
    try { parsed = text ? JSON.parse(text) : {}; } catch { /* handled below */ }
    if (!response.ok) {
      const code = parsed.error?.code || '';
      if (retry && (response.status === 401 || code === 'csrf_invalid')) {
        this.session = null;
        await this.login(true);
        return this.request<T>(path, method, body, false);
      }
      const error = new Error(`ARION ${method} ${path} failed (${response.status}): ${parsed.error?.message || text.slice(0, 240)}`);
      (error as Error & { code?: string; status?: number }).code = code;
      (error as Error & { code?: string; status?: number }).status = response.status;
      throw error;
    }
    return (parsed.data ?? (parsed as unknown)) as T;
  }

  private iconDataUrl(iconPath: string | undefined): string | undefined {
    if (!iconPath || !fs.existsSync(iconPath)) return undefined;
    try {
      const buffer = fs.readFileSync(iconPath);
      if (buffer.length > 400_000) return undefined; // ARION limit is 512 KB raw image data.
      return `data:image/png;base64,${buffer.toString('base64')}`;
    } catch { return undefined; }
  }

  private async listApps(): Promise<ArionApp[]> {
    const list = await this.request<{ items?: ArionApp[] }>('/apps');
    return list.items || [];
  }

  private async appDetail(appId: string): Promise<ArionApp> {
    const detail = await this.request<ArionApp | { app?: ArionApp }>(`/apps/${encodeURIComponent(appId)}`);
    const app = ((detail as { app?: ArionApp }).app || detail) as ArionApp;
    if (!app?.app_id) throw new Error(`ARION app detail missing for ${appId}`);
    return app;
  }

  private async ensureOAuthRedirect(appId: string, packageName: string, detail: ArionApp): Promise<{ redirectUri: string; clientId?: string }> {
    const canonical = canonicalRedirectUri(packageName);
    const existing = Array.isArray(detail.oauth?.redirect_uris) ? detail.oauth!.redirect_uris! : [];
    if (existing.includes(canonical)) {
      return { redirectUri: canonical, clientId: detail.oauth?.client_id };
    }
    const next = [canonical, ...existing.filter(uri => uri && uri !== canonical)].slice(0, 10);
    const updated = await this.request<{ client_id?: string; redirect_uris?: string[] }>(
      `/identity/clients/${encodeURIComponent(appId)}`,
      'PUT',
      { redirect_uris: next },
    );
    logger.info('ARION OAuth redirect URI ensured', { appId, redirectUri: canonical });
    return {
      redirectUri: updated.redirect_uris?.includes(canonical) ? canonical : canonical,
      clientId: updated.client_id || detail.oauth?.client_id,
    };
  }

  private async ensureRequiredModules(appId: string, detail: ArionApp): Promise<string[]> {
    let modules: ArionModuleInfo[];
    if (Array.isArray(detail.modules) && detail.modules.length) {
      modules = detail.modules;
    } else {
      const result = await this.request<{ modules?: ArionModuleInfo[] }>(`/apps/${encodeURIComponent(appId)}/modules`);
      modules = result.modules || [];
    }
    const disabled = REQUIRED_MODULES.filter(key => {
      const found = modules.find(module => module.key === key);
      return found ? found.enabled === false : false;
    });
    let current = modules;
    if (disabled.length) {
      const patch: Record<string, boolean> = {};
      for (const key of disabled) patch[key] = true;
      const updated = await this.request<{ modules?: ArionModuleInfo[] }>(
        `/apps/${encodeURIComponent(appId)}/modules`,
        'PUT',
        { modules: patch },
      );
      current = updated.modules || modules;
      logger.warn('ARION required modules re-enabled for generated app', { appId, modules: disabled });
    }
    return current.filter(module => module.enabled !== false && typeof module.key === 'string').map(module => String(module.key));
  }

  /**
   * Add a newly generated app to the owner's ARION house promotion campaign when
   * one exists, so ARION internal ads are available across every generated app.
   * Safe to skip: ads are best-effort and never block app registration.
   */
  private async ensureHouseAdSource(appId: string): Promise<void> {
    try {
      const list = await this.request<{ items?: Array<{ id?: number; name?: string }> }>('/ads/campaigns');
      const house = (list.items || []).find(item => item.name === HOUSE_AD_CAMPAIGN_NAME && typeof item.id === 'number');
      if (!house?.id) return;
      const detail = await this.request<{ sources?: Array<{ app_id?: string }> }>(`/ads/campaigns/${house.id}`);
      const existing = Array.isArray(detail.sources)
        ? detail.sources.map(source => source.app_id).filter((value): value is string => typeof value === 'string' && value.length > 0)
        : [];
      if (existing.includes(appId)) return;
      await this.request(`/ads/campaigns/${house.id}`, 'PUT', { source_app_ids: [...existing, appId] });
      logger.info('ARION house ad campaign source ensured', { appId, campaignId: house.id });
    } catch (err) {
      logger.warn('ARION house ad campaign source update skipped', { appId, error: (err as Error).message });
    }
  }

  private async ensureActionSchema(appId: string): Promise<string> {
    const existing = await this.request<{ items?: ArionSchemaInfo[] }>(`/schemas?app_id=${encodeURIComponent(appId)}`);
    const found = (existing.items || []).find(item => item.name === 'app_action');
    if (found) {
      if (found.enabled === false && found.id) {
        await this.request(`/schemas/${found.id}`, 'PUT', { enabled: true });
      }
      return 'app_action';
    }
    try {
      await this.request('/schemas', 'POST', {
        application_id: appId,
        name: 'app_action',
        description: 'Key user actions recorded by the app for ARION monitoring',
        fields: [
          { name: 'action', type: 'string', required: true, indexed: true, max_length: 64, description: 'Stable action key, e.g. item_created' },
          { name: 'target', type: 'string', required: false, max_length: 120, description: 'Affected item, screen or entity' },
          { name: 'metadata', type: 'json', required: false, description: 'Optional structured context' },
        ],
      });
    } catch (err) {
      const status = (err as Error & { status?: number }).status;
      if (status === 409 || /already exists/i.test((err as Error).message)) return 'app_action';
      throw err;
    }
    return 'app_action';
  }

  /**
   * Test owner credentials (stored or supplied transiently without persisting).
   * Never returns cookies, CSRF tokens or passwords.
   */
  async testConnection(override?: { username?: string; password?: string; baseUrl?: string }): Promise<ArionTestResult> {
    let baseUrl = this.configStore.get().arion.baseUrl || 'https://arion.amiraligrr.ir/api/v1';
    try {
      baseUrl = safeBaseUrl(override?.baseUrl?.trim() || baseUrl);
    } catch (err) {
      return { ok: false, baseUrl, authenticated: false, owner: null, appCount: null, error: (err as Error).message };
    }
    let username = override?.username?.trim() || '';
    let password = override?.password || '';
    if (!(username && password)) {
      try {
        const stored = this.storedCredentials();
        username = stored.username;
        password = stored.password;
      } catch (err) {
        return { ok: false, baseUrl, authenticated: false, owner: null, appCount: null, error: (err as Error).message };
      }
    }
    try {
      const session = await this.authenticate(baseUrl, username, password);
      let owner: { username: string | null; name: string | null } | null = null;
      try {
        const me = await this.authorizedGet<{ owner?: { username?: string; name?: string } }>(baseUrl, session, '/auth/me');
        owner = {
          username: me.owner?.username ? String(me.owner.username) : null,
          name: me.owner?.name ? String(me.owner.name) : null,
        };
      } catch { /* login succeeded even if profile endpoint failed */ }
      let appCount: number | null = null;
      try {
        const apps = await this.authorizedGet<{ items?: ArionApp[] }>(baseUrl, session, '/apps');
        appCount = Array.isArray(apps.items) ? apps.items.length : null;
      } catch { /* optional */ }
      if (this.session && this.session.key === `${baseUrl}|${username}`) {
        // Keep the cached owner session fresh when testing the stored credentials.
        this.session = { ...session, expiresAt: Math.max(session.expiresAt, this.session.expiresAt) };
      }
      return { ok: true, baseUrl, authenticated: true, owner, appCount, error: null };
    } catch (err) {
      return { ok: false, baseUrl, authenticated: false, owner: null, appCount: null, error: (err as Error).message };
    }
  }

  async registerOrReuse(input: ArionRegistrationInput): Promise<ArionRegistration> {
    const category = cleanCategory(input.category, this.configStore.get().arion.defaultCategory);
    input = { ...input, name: conciseArionName(input.name) };
    const version = String(input.version || '1.0.0').slice(0, 40);
    const description = String(input.description || '').slice(0, 1800);
    const packageName = input.packageName.trim().toLowerCase();
    const icon = this.iconDataUrl(input.iconPath);
    let app: ArionApp | null = null;
    let clientApiKey = '';
    let reused = false;

    const findExisting = async (): Promise<ArionApp | undefined> => (await this.listApps()).find(item => item.package_name === packageName);

    const existing = await findExisting();
    if (existing) {
      reused = true;
      app = await this.updateExisting(existing, input, { category, version, description, icon });
      const key = await this.request<{ client_api_key?: string }>(`/apps/${encodeURIComponent(app.app_id)}/key`);
      clientApiKey = key.client_api_key || '';
    } else {
      try {
        const created = await this.request<{ app?: ArionApp; client_api_key?: string }>('/apps', 'POST', {
          name: input.name,
          package_name: packageName,
          description,
          category,
          current_version: version,
          ...(icon ? { icon } : {}),
        });
        if (!created.app?.app_id || !created.client_api_key) throw new Error('ARION did not return app_id/client_api_key');
        app = created.app;
        clientApiKey = created.client_api_key;
      } catch (err) {
        // Recover if a previous registration succeeded but its response was lost.
        const recovered = await findExisting().catch(() => undefined);
        if (!recovered) throw err;
        reused = true;
        app = await this.updateExisting(recovered, input, { category, version, description, icon });
        const key = await this.request<{ client_api_key?: string }>(`/apps/${encodeURIComponent(app.app_id)}/key`);
        clientApiKey = key.client_api_key || '';
      }
    }
    if (!clientApiKey) throw new Error('ARION public client key is missing');

    const detail = await this.appDetail(app.app_id);
    const oauth = await this.ensureOAuthRedirect(app.app_id, packageName, detail);
    const enabledModules = await this.ensureRequiredModules(app.app_id, detail);
    let schemaName = '';
    if (this.configStore.get().arion.autoSchema) {
      schemaName = await this.ensureActionSchema(app.app_id).catch(err => {
        logger.warn('ARION action schema setup failed', { appId: app!.app_id, error: (err as Error).message });
        return '';
      });
    }
    await this.ensureHouseAdSource(app.app_id);
    logger.info('ARION application ready', { appId: app.app_id, packageName, reused, schemaName, redirectUri: oauth.redirectUri });
    return {
      appId: app.app_id,
      clientApiKey,
      baseUrl: this.baseUrl,
      redirectUri: oauth.redirectUri,
      packageName,
      name: input.name,
      reused,
      schemaName,
      oauthClientId: oauth.clientId,
      enabledModules,
    };
  }

  private async updateExisting(
    existing: ArionApp,
    input: ArionRegistrationInput,
    meta: { category: string; version: string; description: string; icon?: string },
  ): Promise<ArionApp> {
    const updated = await this.request<{ app?: ArionApp } | ArionApp>(`/apps/${encodeURIComponent(existing.app_id)}`, 'PATCH', {
      name: input.name,
      description: meta.description,
      category: meta.category,
      current_version: meta.version,
      ...(meta.icon ? { icon: meta.icon } : {}),
    });
    const app = ((updated as { app?: ArionApp }).app || updated) as ArionApp;
    return app?.app_id ? app : existing;
  }

  /** Verify the OAuth client is active and exactly matches the APK redirect URI. */
  async verifyLoginReady(appId: string, redirectUri: string): Promise<{ ok: boolean; issue: string | null }> {
    try {
      const app = await this.appDetail(appId);
      const oauth = app.oauth || {};
      if (oauth.enabled === false) return { ok: false, issue: 'OAuth برای این اپ در ARION غیرفعال است' };
      if (oauth.status && oauth.status !== 'active') return { ok: false, issue: `وضعیت OAuth کلاینت «${oauth.status}» است` };
      if (!oauth.client_id) return { ok: false, issue: 'client_id برای OAuth ثبت نشده است' };
      const redirects = Array.isArray(oauth.redirect_uris) ? oauth.redirect_uris : [];
      if (!redirects.includes(redirectUri)) return { ok: false, issue: `redirect_uri در ARION با اپ یکی نیست (${redirectUri})` };
      return { ok: true, issue: null };
    } catch (err) {
      return { ok: false, issue: `بررسی OAuth ناموفق: ${(err as Error).message}` };
    }
  }

  async fetchAppSummary(appId: string): Promise<ArionAppSummary | null> {
    try {
      const app = await this.appDetail(appId);
      const verification = (app.verification || {}) as Record<string, unknown>;
      const reported = Array.isArray(verification.reported_modules) ? verification.reported_modules.map(String) : [];
      const verified = Array.isArray(verification.verified_modules) ? verification.verified_modules.map(String) : [];
      const pending = Array.isArray(verification.pending_modules) ? verification.pending_modules.map(String) : [];
      return {
        connectionStatus: String(app.connection_status || 'never'),
        firstConnectedAt: app.first_connected_at ? String(app.first_connected_at) : null,
        lastConnectedAt: app.last_connected_at ? String(app.last_connected_at) : null,
        sdkVersion: app.sdk_version ? String(app.sdk_version) : null,
        appVersion: app.current_version ? String(app.current_version) : null,
        modulesVerified: Boolean(verification.modules_verified),
        reportedModules: reported,
        verifiedModules: verified,
        pendingModules: pending,
      };
    } catch (err) {
      logger.debug('ARION app summary fetch failed', { appId, error: (err as Error).message });
      return null;
    }
  }
}
