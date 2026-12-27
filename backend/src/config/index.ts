import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { z } from 'zod';

const CONFIG_DIR = process.env.APPFACTORY_CONFIG_DIR || path.join(os.homedir(), '.config', 'appfactory');
const DATA_DIR = process.env.APPFACTORY_DATA_DIR || path.join(os.homedir(), '.local', 'share', 'appfactory');

export const paths = {
  configDir: CONFIG_DIR,
  dataDir: DATA_DIR,
  configFile: path.join(CONFIG_DIR, 'config.json'),
  secretsFile: path.join(CONFIG_DIR, 'secrets.json'),
  masterKeyFile: path.join(CONFIG_DIR, 'master.key'),
  runtimeFile: path.join(CONFIG_DIR, 'runtime.json'),
  dbFile: process.env.APPFACTORY_DB_FILE || path.join(DATA_DIR, 'appfactory.db'),
  reportsDir: path.join(DATA_DIR, 'reports'),
  logsDir: path.join(DATA_DIR, 'logs'),
  workspaceDir: process.env.APPFACTORY_WORKSPACE_DIR || path.join(DATA_DIR, 'workspace'),
  browserDir: path.join(DATA_DIR, 'browser-profile'),
  buildsDir: process.env.APPFACTORY_BUILDS_DIR || path.join(os.homedir(), 'AppFactoryBuilds'),
  exportsDir: process.env.APPFACTORY_EXPORTS_DIR || path.join(os.homedir(), 'Desktop', 'AppFactoryApps'),
  templateDir: (() => {
    const candidates = [
      process.env.APPFACTORY_ANDROID_TEMPLATE,
      path.join(process.cwd(), 'templates', 'android'),
      path.join(process.cwd(), '..', 'templates', 'android'),
      '/app/templates/android',
    ].filter(Boolean) as string[];
    return candidates.find(candidate => { try { return fs.existsSync(candidate); } catch { return false; } }) || path.join(process.cwd(), 'templates', 'android');
  })(),
  backupsDir: path.join(DATA_DIR, 'backups'),
  tmpDir: path.join(DATA_DIR, 'tmp'),
};

const notifyPrefsSchema = z.object({
  progress: z.boolean().default(true),
  reports: z.boolean().default(true),
  errors: z.boolean().default(true),
  resources: z.boolean().default(false),
  network: z.boolean().default(true),
});

export const configSchema = z.object({
  version: z.number().int().default(1),
  app: z.object({
    setupComplete: z.boolean().default(false),
    setupStep: z.number().int().min(1).max(10).default(1),
    installedAt: z.number().int().default(() => Date.now()),
    ownerName: z.string().max(80).default(''),
    paused: z.boolean().default(false),
  }).prefault({}),
  server: z.object({
    host: z.literal('127.0.0.1').default('127.0.0.1'),
    port: z.number().int().min(1024).max(65535).default(4781),
  }).prefault({}),
  opencode: z.object({
    autoDiscover: z.boolean().default(true),
    baseUrl: z.string().default(''),
    username: z.string().default('opencode'),
    provider: z.string().default('opencode-go'),
    model: z.string().default('deepseek-v4.1-flash'),
    variant: z.string().default('max'),
    agent: z.string().default('appfactory-analyst'),
    timeoutMs: z.number().int().min(10_000).max(1_800_000).default(300_000),
    analysisTimeoutMs: z.number().int().min(30_000).max(1_800_000).default(600_000),
  }).prefault({}),
  telegram: z.object({
    enabled: z.boolean().default(false),
    ownerUserId: z.string().regex(/^\d*$/, 'Telegram user id must be numeric').default(''),
    notify: notifyPrefsSchema.prefault({}),
    pollTimeoutSec: z.number().int().min(5).max(50).default(25),
  }).prefault({}),
  network: z.object({
    protocol: z.enum(['http', 'socks5']).default('http'),
    host: z.string().min(1).default('127.0.0.1'),
    port: z.number().int().min(1).max(65535).default(8081),
    autoDetect: z.boolean().default(true),
    timeoutMs: z.number().int().min(1000).max(120_000).default(20_000),
    healthIntervalMs: z.number().int().min(15_000).max(3_600_000).default(120_000),
    proxyRequired: z.boolean().default(true),
    storePolicy: z.enum(['direct', 'proxy']).default('direct'),
    directDomains: z.array(z.string()).default(['myket.ir', 'cafebazaar.ir', 'localhost', '127.0.0.1']),
  }).prefault({}),
  resources: z.object({
    warningAvailableMb: z.number().int().min(100).default(1200),
    criticalAvailableMb: z.number().int().min(50).default(500),
    recoveryAvailableMb: z.number().int().min(100).default(1600),
    monitorIntervalMs: z.number().int().min(1000).max(60_000).default(5000),
    maxConcurrentResearch: z.number().int().min(1).max(3).default(1),
    browserIdleShutdownMs: z.number().int().min(30_000).default(600_000),
  }).prefault({}),
  research: z.object({
    maxQueries: z.number().int().min(1).max(30).default(12),
    maxSources: z.number().int().min(3).max(80).default(36),
    maxCandidates: z.number().int().min(1).max(10).default(4),
    cycleTimeoutMin: z.number().int().min(2).max(120).default(60),
    fastCycle: z.boolean().default(false),
    locales: z.array(z.enum(['en', 'fa'])).min(1).default(['en', 'fa']),
    niche: z.string().default(''),
    useBrowser: z.boolean().default(true),
  }).prefault({}),
  build: z.object({
    autoStartOnApprove: z.boolean().default(true),
    androidSdkPath: z.string().default(process.env.APPFACTORY_ANDROID_SDK || path.join(os.homedir(), 'Android', 'Sdk')),
    timeoutMs: z.number().int().min(120_000).max(3_600_000).default(1_800_000),
    maxAttempts: z.number().int().min(1).max(3).default(1),
    minSdk: z.number().int().min(21).max(40).default(26),
    proxyHost: z.string().default('127.0.0.1'),
    proxyPort: z.number().int().min(1).max(65535).default(8081),
    runnerUrl: z.string().default('http://127.0.0.1:4790'),
    maxFixRounds: z.number().int().min(0).max(3).default(2),
  }).prefault({}),
  arion: z.object({
    enabled: z.boolean().default(true),
    baseUrl: z.string().default('https://arion.amiraligrr.ir/api/v1'),
    autoRegister: z.boolean().default(true),
    autoSchema: z.boolean().default(true),
    defaultCategory: z.enum(['game', 'utility', 'productivity', 'lifestyle', 'education', 'finance', 'health', 'social', 'entertainment', 'other']).default('utility'),
  }).prefault({}),
  autopilot: z.object({
    enabled: z.boolean().default(true),
    minScore: z.number().int().min(1).max(100).default(50),
    autoResearch: z.boolean().default(true),
    autoApprove: z.boolean().default(true),
    maxConcurrentBuilds: z.number().int().min(1).max(16).default(2),
    autoScale: z.boolean().default(true),
    niche: z.string().default(''),
  }).prefault({}),
  evolution: z.object({
    enabled: z.boolean().default(true),
    intervalHours: z.number().min(1).max(48).default(4),
    researchTrends: z.boolean().default(true),
  }).prefault({}),
  myket: z.object({
    enabled: z.boolean().default(false),
    baseUrl: z.string().default('https://developer.myket.ir'),
    deployArm: z.boolean().default(true),
    autoSubmitForReview: z.boolean().default(true),
    autoSyncProducts: z.boolean().default(false),
  }).prefault({}),
  ui: z.object({
    theme: z.literal('midnight').default('midnight'),
    reduceMotion: z.boolean().default(false),
  }).prefault({}),
  distributed: z.object({
    enabled: z.boolean().default(true),
    autoSchedule: z.boolean().default(true),
    leaseMs: z.number().int().min(60_000).max(86_400_000).default(30 * 60_000),
    heartbeatTimeoutMs: z.number().int().min(15_000).max(600_000).default(75_000),
    safetyMarginPercent: z.number().int().min(0).max(45).default(15),
    enrollmentTokenTtlHours: z.number().int().min(1).max(720).default(24),
  }).prefault({}),
});

export type AppConfig = z.infer<typeof configSchema>;

export const secretsSchema = z.object({
  apiToken: z.string().min(20),
  telegramBotToken: z.string().default(''),
  opencodePassword: z.string().default(''),
  proxyUsername: z.string().default(''),
  proxyPassword: z.string().default(''),
  arionOwnerUsername: z.string().default(''),
  arionOwnerPassword: z.string().default(''),
  myketAppTokens: z.string().default('{}'),
  myketBillingKeys: z.string().default('{}'),
  myketPanelUsername: z.string().default(''),
  myketPanelPassword: z.string().default(''),
  providerSecrets: z.string().default('{}'),
});
export type AppSecrets = z.infer<typeof secretsSchema>;

function ensureDirs() {
  for (const dir of [paths.configDir, paths.dataDir, paths.reportsDir, paths.logsDir, paths.workspaceDir, paths.backupsDir, paths.tmpDir, paths.buildsDir, paths.exportsDir]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  try { fs.chmodSync(paths.configDir, 0o700); } catch { /* best effort */ }
}

function readMasterKey(): Buffer {
  ensureDirs();
  if (fs.existsSync(paths.masterKeyFile)) {
    const raw = fs.readFileSync(paths.masterKeyFile, 'utf8').trim();
    const key = Buffer.from(raw, 'base64');
    if (key.length !== 32) throw new Error(`Invalid master key at ${paths.masterKeyFile}`);
    return key;
  }
  const key = crypto.randomBytes(32);
  fs.writeFileSync(paths.masterKeyFile, key.toString('base64'), { mode: 0o600 });
  return key;
}

export function encryptSecret(plain: string, key?: Buffer): string {
  if (!plain) return '';
  const k = key || readMasterKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${Buffer.concat([iv, tag, ct]).toString('base64')}`;
}

export function decryptSecret(value: string, key?: Buffer): string {
  if (!value) return '';
  if (!value.startsWith('enc:v1:')) return value; // migration compatibility
  const k = key || readMasterKey();
  const raw = Buffer.from(value.slice('enc:v1:'.length), 'base64');
  const iv = raw.subarray(0, 12);
  const tag = raw.subarray(12, 28);
  const ct = raw.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', k, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function deepMerge<T>(base: T, patch: unknown): T {
  if (!isPlainObject(base) || !isPlainObject(patch)) return (patch === undefined ? base : patch) as T;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) continue;
    out[k] = isPlainObject(v) && isPlainObject(out[k]) ? deepMerge(out[k], v) : v;
  }
  return out as T;
}

export function maskConfig(config: AppConfig, secrets: AppSecrets) {
  return {
    ...config,
    opencode: { ...config.opencode, hasPassword: Boolean(secrets.opencodePassword) },
    telegram: {
      ...config.telegram,
      hasBotToken: Boolean(secrets.telegramBotToken),
      botTokenMasked: secrets.telegramBotToken ? `••••${secrets.telegramBotToken.slice(-4)}` : '',
    },
    network: {
      ...config.network,
      hasAuth: Boolean(secrets.proxyUsername || secrets.proxyPassword),
    },
    arion: {
      ...config.arion,
      hasCredentials: Boolean(secrets.arionOwnerUsername && secrets.arionOwnerPassword),
      ownerUsername: secrets.arionOwnerUsername || '',
    },
    myket: {
      ...config.myket,
      configuredApps: (() => { try { return Object.keys(JSON.parse(secrets.myketAppTokens || '{}')).length; } catch { return 0; } })(),
      billingKeys: (() => { try { return Object.keys(JSON.parse(secrets.myketBillingKeys || '{}')).length; } catch { return 0; } })(),
      hasPanelCredentials: Boolean(secrets.myketPanelUsername && secrets.myketPanelPassword),
      panelUsername: secrets.myketPanelUsername || '',
    },
  };
}

export class ConfigStore {
  private config!: AppConfig;
  private secrets!: AppSecrets;
  private listeners = new Set<(config: AppConfig, secrets: AppSecrets) => void>();

  load(): this {
    ensureDirs();
    const key = readMasterKey();

    if (fs.existsSync(paths.configFile)) {
      let parsed: unknown;
      try { parsed = JSON.parse(fs.readFileSync(paths.configFile, 'utf8')); }
      catch (err) {
        throw new Error(`Cannot parse ${paths.configFile}: ${(err as Error).message}`);
      }
      this.config = configSchema.parse(parsed);
    } else {
      this.config = configSchema.parse({});
      this.persistConfig();
    }

    if (fs.existsSync(paths.secretsFile)) {
      let raw: Record<string, string> = {};
      try { raw = JSON.parse(fs.readFileSync(paths.secretsFile, 'utf8')); }
      catch (err) { throw new Error(`Cannot parse ${paths.secretsFile}: ${(err as Error).message}`); }
      this.secrets = secretsSchema.parse({
        apiToken: decryptSecret(raw.apiToken || '', key),
        telegramBotToken: decryptSecret(raw.telegramBotToken || '', key),
        opencodePassword: decryptSecret(raw.opencodePassword || '', key),
        proxyUsername: decryptSecret(raw.proxyUsername || '', key),
        proxyPassword: decryptSecret(raw.proxyPassword || '', key),
        arionOwnerUsername: decryptSecret(raw.arionOwnerUsername || '', key),
        arionOwnerPassword: decryptSecret(raw.arionOwnerPassword || '', key),
        myketAppTokens: decryptSecret(raw.myketAppTokens || '', key) || '{}',
        myketBillingKeys: decryptSecret(raw.myketBillingKeys || '', key) || '{}',
        myketPanelUsername: decryptSecret(raw.myketPanelUsername || '', key),
        myketPanelPassword: decryptSecret(raw.myketPanelPassword || '', key),
        providerSecrets: decryptSecret(raw.providerSecrets || '', key) || '{}',
      });
    }

    if (!this.secrets || !this.secrets.apiToken) {
      this.secrets = secretsSchema.parse({ ...(this.secrets || {}), apiToken: crypto.randomBytes(32).toString('hex') });
      this.persistSecrets(key);
    }

    try { fs.chmodSync(paths.configFile, 0o600); fs.chmodSync(paths.secretsFile, 0o600); } catch { /* best effort */ }
    return this;
  }

  get(): AppConfig { return this.config; }
  getSecrets(): AppSecrets { return this.secrets; }

  update(patch: unknown, secretPatch: Partial<AppSecrets> = {}): void {
    const merged = deepMerge(this.config, patch);
    this.config = configSchema.parse(merged);
    const secretMerged = { ...this.secrets, ...secretPatch };
    this.secrets = secretsSchema.parse(secretMerged);
    this.persistConfig();
    this.persistSecrets();
    for (const listener of this.listeners) listener(this.config, this.secrets);
  }

  subscribe(listener: (config: AppConfig, secrets: AppSecrets) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  writeRuntime(): void {
    ensureDirs();
    const runtime = { port: this.config.server.port, host: this.config.server.host, token: this.secrets.apiToken, pid: process.pid, startedAt: Date.now() };
    fs.writeFileSync(paths.runtimeFile, JSON.stringify(runtime, null, 2), { mode: 0o600 });
    try { fs.chmodSync(paths.runtimeFile, 0o600); } catch { /* best effort */ }
  }

  private persistConfig(): void {
    fs.writeFileSync(paths.configFile, JSON.stringify(this.config, null, 2), { mode: 0o600 });
  }

  private persistSecrets(key?: Buffer): void {
    const k = key || readMasterKey();
    const enc = {
      apiToken: encryptSecret(this.secrets.apiToken, k),
      telegramBotToken: encryptSecret(this.secrets.telegramBotToken, k),
      opencodePassword: encryptSecret(this.secrets.opencodePassword, k),
      proxyUsername: encryptSecret(this.secrets.proxyUsername, k),
      proxyPassword: encryptSecret(this.secrets.proxyPassword, k),
      arionOwnerUsername: encryptSecret(this.secrets.arionOwnerUsername, k),
      arionOwnerPassword: encryptSecret(this.secrets.arionOwnerPassword, k),
      myketAppTokens: encryptSecret(this.secrets.myketAppTokens, k),
      myketBillingKeys: encryptSecret(this.secrets.myketBillingKeys, k),
      myketPanelUsername: encryptSecret(this.secrets.myketPanelUsername, k),
      myketPanelPassword: encryptSecret(this.secrets.myketPanelPassword, k),
      providerSecrets: encryptSecret(this.secrets.providerSecrets, k),
    };
    fs.writeFileSync(paths.secretsFile, JSON.stringify(enc, null, 2), { mode: 0o600 });
  }
}

export const configStore = new ConfigStore();
