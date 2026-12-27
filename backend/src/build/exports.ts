import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config/index.js';
import { getBuild } from '../db/builds.js';
import { logger } from '../lib/logger.js';

export interface ArionExportMeta {
  appId?: string;
  baseUrl?: string;
  connectionStatus?: string;
  schemaName?: string;
  packageName?: string;
  redirectUri?: string;
  oauthClientId?: string;
  firstConnectedAt?: string | null;
  lastConnectedAt?: string | null;
  sdkVersion?: string | null;
  appVersion?: string | null;
  modulesVerified?: boolean;
  reportedModules?: string[];
  verifiedModules?: string[];
  pendingModules?: string[];
}

export interface StoreMeta {
  myketUrl?: string;
  bazaarUrl?: string;
  googlePlayUrl?: string;
  published?: boolean;
  publishedAt?: string | null;
  uploadStatus?: 'not_uploaded' | 'ready_to_upload' | 'uploading' | 'in_review' | 'published' | 'needs_update' | 'failed' | 'needs_attention';
  deployStage?: string;
  deployError?: string;
  deployAttempts?: number;
  nextRetryAt?: number;
  lastDeployAt?: string | null;
  lastUpgradeAt?: string | null;
  lastReviewScanAt?: string | null;
  lastAnalysis?: string;
  pendingUpdateBuildId?: string;
}

export interface ExportedApp {
  buildId: string;
  appName: string;
  packageName: string;
  version: string;
  builtAt: string;
  folder: string;
  apkPath: string;
  apkBytes: number;
  iconPath: string;
  screenshots: string[];
  descriptionPath: string;
  storeDescriptionPath: string;
  device: string | null;
  deviceTested: boolean;
  tagline: string;
  targetAudience: string;
  plan: Record<string, unknown>;
  arion: ArionExportMeta | null;
  store: StoreMeta;
  updateHistory: Array<Record<string, unknown>>;
}

interface MetadataFile {
  buildId?: string;
  appName?: string;
  packageName?: string;
  version?: string;
  builtAt?: string;
  folder?: string;
  apk?: string;
  screenshots?: string[];
  description?: string;
  storeDescription?: string;
  icon?: string;
  device?: string;
  deviceTested?: boolean;
  arion?: ArionExportMeta | null;
  store?: StoreMeta;
}

function readJson<T>(file: string): T | null {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; } catch { return null; }
}

function inside(root: string, candidate: string): boolean {
  try {
    const realRoot = fs.realpathSync(root);
    const realCandidate = fs.realpathSync(candidate);
    return realCandidate === realRoot || realCandidate.startsWith(realRoot + path.sep);
  } catch { return false; }
}

function screenshotList(folder: string, metadata: MetadataFile | null): string[] {
  const shotsDir = path.join(folder, 'screenshots');
  const fromDisk = (() => {
    try {
      return fs.readdirSync(shotsDir)
        .filter(name => /^\d{2}.*\.(png|jpg|jpeg|webp)$/i.test(name))
        .sort()
        .map(name => path.join(shotsDir, name));
    } catch { return []; }
  })();
  if (fromDisk.length) return fromDisk;
  return (metadata?.screenshots || []).filter(file => fs.existsSync(file));
}

function listFolders(root: string): string[] {
  try {
    return fs.readdirSync(root, { withFileTypes: true })
      .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
      .map(entry => path.join(root, entry.name));
  } catch { return []; }
}

export function listExportedApps(): ExportedApp[] {
  const apps: ExportedApp[] = [];
  for (const folder of listFolders(paths.exportsDir)) {
    try {
      const metadata = readJson<MetadataFile>(path.join(folder, 'metadata.json'));
      const apk = metadata?.apk && fs.existsSync(metadata.apk) ? metadata.apk : path.join(folder, 'app-release.apk');
      if (!fs.existsSync(apk)) continue;
      const buildId = metadata?.buildId || '';
      const build = buildId ? getBuild(buildId) : null;
      const plan = (build?.plan || {}) as Record<string, unknown>;
      const icon = metadata?.icon && fs.existsSync(metadata.icon) ? metadata.icon : path.join(folder, 'app-icon.png');
      const description = metadata?.description && fs.existsSync(metadata.description) ? metadata.description : path.join(folder, 'DESCRIPTION.md');
      const store = metadata?.storeDescription && fs.existsSync(metadata.storeDescription) ? metadata.storeDescription : path.join(folder, 'STORE_DESCRIPTION.md');
      const appName = metadata?.appName || String(plan.appName || path.basename(folder));
      const screenshots = screenshotList(folder, metadata);
      const updateHistory = (() => { try { return JSON.parse(fs.readFileSync(path.join(folder, 'updates.json'), 'utf8')) as Array<Record<string, unknown>>; } catch { return []; } })();
      apps.push({
        buildId: buildId || folder,
        appName,
        packageName: metadata?.packageName || String(plan.packageName || ''),
        version: metadata?.version || '1.0',
        builtAt: metadata?.builtAt || new Date(fs.statSync(apk).mtimeMs).toISOString(),
        folder,
        apkPath: apk,
        apkBytes: fs.statSync(apk).size,
        iconPath: fs.existsSync(icon) ? icon : '',
        screenshots,
        descriptionPath: fs.existsSync(description) ? description : '',
        storeDescriptionPath: fs.existsSync(store) ? store : '',
        device: metadata?.device || null,
        deviceTested: Boolean(metadata?.deviceTested),
        tagline: String(plan.tagline || ''),
        targetAudience: String(plan.targetAudience || ''),
        plan,
        arion: metadata?.arion || null,
        store: metadata?.store || {},
        updateHistory,
      });
    } catch (err) {
      logger.debug('exported app skipped', { folder, error: (err as Error).message });
    }
  }
  return apps.sort((a, b) => Date.parse(b.builtAt) - Date.parse(a.builtAt));
}

export function getExportedApp(buildId: string): ExportedApp | null {
  return listExportedApps().find(app => app.buildId === buildId) || null;
}

export function exportAsset(app: ExportedApp, kind: 'icon' | 'apk' | 'description' | 'store' | 'screenshot', index = 0): string | null {
  if (kind === 'icon') return app.iconPath && inside(app.folder, app.iconPath) ? app.iconPath : null;
  if (kind === 'apk') return inside(app.folder, app.apkPath) ? app.apkPath : null;
  if (kind === 'description') return app.descriptionPath && inside(app.folder, app.descriptionPath) ? app.descriptionPath : null;
  if (kind === 'store') return app.storeDescriptionPath && inside(app.folder, app.storeDescriptionPath) ? app.storeDescriptionPath : null;
  const shot = app.screenshots[index];
  return shot && inside(app.folder, shot) ? shot : null;
}

/** Move an exported app into the backup directory instead of deleting it. */
export function archiveExportedApp(buildId: string): { ok: boolean; backupPath: string } {
  const app = getExportedApp(buildId);
  if (!app) throw new Error('اپ ساخته‌شده پیدا نشد');
  if (!inside(paths.exportsDir, app.folder)) throw new Error('مسیر پوشهٔ اپ معتبر نیست');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const targetRoot = path.join(paths.backupsDir, 'apps');
  fs.mkdirSync(targetRoot, { recursive: true, mode: 0o700 });
  const target = path.join(targetRoot, `${stamp}-${path.basename(app.folder)}`);
  try {
    fs.renameSync(app.folder, target);
  } catch {
    fs.cpSync(app.folder, target, { recursive: true });
    fs.rmSync(app.folder, { recursive: true, force: true });
  }
  fs.writeFileSync(path.join(targetRoot, `${stamp}.json`), JSON.stringify({
    archivedAt: new Date().toISOString(), buildId, from: app.folder, to: target,
    files: { apk: app.apkPath, screenshots: app.screenshots.length, icon: app.iconPath },
  }, null, 2), { mode: 0o600 });
  return { ok: true, backupPath: target };
}

/** Update the exported ARION metadata after a live status refresh. */
export function updateExportedArionMeta(buildId: string, patch: ArionExportMeta): ArionExportMeta | null {
  const app = getExportedApp(buildId);
  if (!app) return null;
  const file = path.join(app.folder, 'metadata.json');
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>; } catch { /* rebuild minimal metadata */ }
  const nextArion = { ...(app.arion || {}), ...patch };
  raw.arion = nextArion;
  fs.writeFileSync(file, JSON.stringify(raw, null, 2), { mode: 0o600 });
  return nextArion;
}


export function updateExportedStoreMeta(buildId: string, patch: Partial<StoreMeta>): StoreMeta | null {
  const app = getExportedApp(buildId);
  if (!app) return null;
  const file = path.join(app.folder, 'metadata.json');
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>; } catch { /* rebuild */ }
  const next: StoreMeta = { ...(app.store || {}), ...patch };
  raw.store = next;
  fs.writeFileSync(file, JSON.stringify(raw, null, 2), { mode: 0o600 });
  return next;
}

export function appendExportedUpdate(buildId: string, entry: Record<string, unknown>): Array<Record<string, unknown>> {
  const app = getExportedApp(buildId);
  if (!app) return [];
  const file = path.join(app.folder, 'updates.json');
  let list: Array<Record<string, unknown>> = [];
  try { list = JSON.parse(fs.readFileSync(file, 'utf8')) as Array<Record<string, unknown>>; } catch { list = []; }
  list.unshift(entry);
  fs.writeFileSync(file, JSON.stringify(list.slice(0, 50), null, 2), { mode: 0o600 });
  return list;
}
