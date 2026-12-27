import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ConfigStore } from '../config/index.js';
import { paths } from '../config/index.js';
import { getDb, newId, now } from '../db/index.js';
import { audit } from '../db/research.js';
import { listBuilds } from '../db/builds.js';
import { listExportedApps, getExportedApp } from '../build/exports.js';
import { pricingFromPlan } from '../monetization/pricing.js';
import { detectSystemProfile, normalizeBuildAgents } from '../system/profile.js';
import { logger } from '../lib/logger.js';
import { bus } from '../lib/bus.js';

export const WORKER_ROLES = [
  'market_research', 'idea_discovery', 'idea_validation', 'product_planning',
  'ui_ux_design', 'android_development', 'backend_development', 'content_generation',
  'qa_testing', 'screenshot_generation', 'monetization_setup', 'store_publishing',
  'maintenance',
] as const;
export type WorkerRole = typeof WORKER_ROLES[number];

export type ResourceClass = 'light' | 'medium' | 'heavy';

export const ROLE_META: Record<string, { label: string; resourceClass: ResourceClass; role: WorkerRole }> = {
  market_research: { label: 'پژوهش بازار', resourceClass: 'light', role: 'market_research' },
  idea_discovery: { label: 'کشف ایده', resourceClass: 'light', role: 'idea_discovery' },
  idea_validation: { label: 'اعتبارسنجی ایده', resourceClass: 'light', role: 'idea_validation' },
  product_planning: { label: 'برنامه‌ریزی محصول', resourceClass: 'medium', role: 'product_planning' },
  ui_ux_design: { label: 'طراحی UI/UX', resourceClass: 'medium', role: 'ui_ux_design' },
  android_development: { label: 'توسعه اندروید', resourceClass: 'heavy', role: 'android_development' },
  backend_development: { label: 'توسعه بک‌اند', resourceClass: 'medium', role: 'backend_development' },
  content_generation: { label: 'تولید محتوا', resourceClass: 'light', role: 'content_generation' },
  qa_testing: { label: 'کنترل کیفیت', resourceClass: 'medium', role: 'qa_testing' },
  screenshot_generation: { label: 'گرفتن اسکرین‌شات', resourceClass: 'heavy', role: 'screenshot_generation' },
  monetization_setup: { label: 'تنظیم درآمد', resourceClass: 'light', role: 'monetization_setup' },
  store_publishing: { label: 'انتشار در فروشگاه', resourceClass: 'medium', role: 'store_publishing' },
  maintenance: { label: 'نگهداری و بهبود', resourceClass: 'light', role: 'maintenance' },
};

const SAFETY_MARGIN_DEFAULT = 15;

export interface WorkerRecord {
  id: string;
  name: string;
  hostname: string;
  platform: string;
  osName: string;
  osVersion: string;
  arch: string;
  agentVersion: string;
  tokenPrefix: string;
  status: string;
  roles: string[];
  hardware: Record<string, unknown>;
  telemetry: Record<string, unknown>;
  capacity: Record<string, unknown>;
  maxOpencode: number;
  testedMaxOpencode: number;
  activeOpencode: number;
  currentRole: string;
  currentTasks: Array<Record<string, unknown>>;
  error: string;
  registeredAt: number;
  lastHeartbeat: number | null;
  tokenRotatedAt: number | null;
  revokedAt: number | null;
  updatedAt: number;
  online: boolean;
}

export interface ProjectRecord {
  id: string;
  candidateId: string;
  buildId: string;
  packageName: string;
  appName: string;
  title: string;
  status: string;
  stage: string;
  sourceNodeId: string;
  originalIdea: string;
  improvedIdea: string;
  problem: string;
  solution: string;
  targetAudience: string;
  features: string[];
  design: Record<string, unknown>;
  plan: Record<string, unknown>;
  monetization: Record<string, unknown>;
  pricing: Record<string, unknown>;
  arion: Record<string, unknown>;
  myket: Record<string, unknown>;
  qa: Record<string, unknown>;
  store: Record<string, unknown>;
  screenshots: Array<Record<string, unknown>>;
  workers: string[];
  workspaceRef: string;
  artifactRefs: Array<Record<string, unknown>>;
  metadata: Record<string, unknown>;
  score: number;
  version: number;
  createdAt: number;
  updatedAt: number;
  syncedAt: number | null;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}
function jsonText(value: unknown): string {
  try { return JSON.stringify(value ?? {}); } catch { return '{}'; }
}
function clamp(n: number, min: number, max: number): number { return Math.max(min, Math.min(max, n)); }
function sha256(value: string): string { return crypto.createHash('sha256').update(value).digest('hex'); }
function token(prefix: string): string { return `${prefix}_${crypto.randomBytes(32).toString('hex')}`; }
function tokenPrefix(value: string): string { return value.slice(0, 14); }

export function mapProject(row: Record<string, unknown>): ProjectRecord {
  return {
    id: String(row.id),
    candidateId: String(row.candidate_id || ''),
    buildId: String(row.build_id || ''),
    packageName: String(row.package_name || ''),
    appName: String(row.app_name || ''),
    title: String(row.title || row.app_name || ''),
    status: String(row.status || 'idea'),
    stage: String(row.stage || ''),
    sourceNodeId: String(row.source_node_id || 'central'),
    originalIdea: String(row.original_idea || ''),
    improvedIdea: String(row.improved_idea || ''),
    problem: String(row.problem || ''),
    solution: String(row.solution || ''),
    targetAudience: String(row.target_audience || ''),
    features: parseJson<string[]>(row.features_json, []),
    design: parseJson(row.design_json, {}),
    plan: parseJson(row.plan_json, {}),
    monetization: parseJson(row.monetization_json, {}),
    pricing: parseJson(row.pricing_json, {}),
    arion: parseJson(row.arion_json, {}),
    myket: parseJson(row.myket_json, {}),
    qa: parseJson(row.qa_json, {}),
    store: parseJson(row.store_json, {}),
    screenshots: parseJson(row.screenshots_json, []),
    workers: parseJson(row.workers_json, []),
    workspaceRef: String(row.workspace_ref || ''),
    artifactRefs: parseJson(row.artifact_refs_json, []),
    metadata: parseJson(row.metadata_json, {}),
    score: Number(row.score || 0),
    version: Number(row.version || 1),
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
    syncedAt: row.synced_at == null ? null : Number(row.synced_at),
  };
}

function mapWorker(row: Record<string, unknown>, timeoutMs: number): WorkerRecord {
  const last = row.last_heartbeat == null ? null : Number(row.last_heartbeat);
  const revoked = row.revoked_at != null;
  const online = !revoked && last != null && Date.now() - last <= timeoutMs;
  const currentTasks = parseJson<Array<Record<string, unknown>>>(row.current_tasks_json, []);
  return {
    id: String(row.id),
    name: String(row.name || row.hostname || row.id),
    hostname: String(row.hostname || ''),
    platform: String(row.platform || ''),
    osName: String(row.os_name || ''),
    osVersion: String(row.os_version || ''),
    arch: String(row.arch || ''),
    agentVersion: String(row.agent_version || ''),
    tokenPrefix: String(row.token_prefix || ''),
    status: revoked ? 'revoked' : online ? String(row.status || 'online') : 'offline',
    roles: parseJson<string[]>(row.roles_json, []),
    hardware: parseJson(row.hardware_json, {}),
    telemetry: parseJson(row.telemetry_json, {}),
    capacity: parseJson(row.capacity_json, {}),
    maxOpencode: Number(row.max_opencode || 0),
    testedMaxOpencode: Number(row.tested_max_opencode || 0),
    activeOpencode: Number(row.active_opencode || 0),
    currentRole: String(row.current_role || ''),
    currentTasks,
    error: String(row.error || ''),
    registeredAt: Number(row.registered_at || 0),
    lastHeartbeat: last,
    tokenRotatedAt: row.token_rotated_at == null ? null : Number(row.token_rotated_at),
    revokedAt: row.revoked_at == null ? null : Number(row.revoked_at),
    updatedAt: Number(row.updated_at || 0),
    online,
  };
}

function mapTask(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    projectId: String(row.project_id || ''),
    role: String(row.role),
    title: String(row.title || ''),
    prompt: String(row.prompt || ''),
    payload: parseJson<Record<string, unknown>>(row.payload_json, {}),
    requiredRoles: parseJson<string[]>(row.required_roles_json, []),
    resourceClass: String(row.resource_class || 'light') as ResourceClass,
    priority: Number(row.priority || 50),
    status: String(row.status || 'queued'),
    workerId: String(row.worker_id || ''),
    leaseUntil: row.lease_until == null ? null : Number(row.lease_until),
    claimedAt: row.claimed_at == null ? null : Number(row.claimed_at),
    startedAt: row.started_at == null ? null : Number(row.started_at),
    finishedAt: row.finished_at == null ? null : Number(row.finished_at),
    progress: Number(row.progress || 0),
    result: parseJson<Record<string, unknown>>(row.result_json, {}),
    error: String(row.error || ''),
    attempts: Number(row.attempts || 0),
    maxAttempts: Number(row.max_attempts || 2),
    dependsOn: parseJson<string[]>(row.depends_on_json, []),
    idempotencyKey: row.idempotency_key == null ? null : String(row.idempotency_key),
    source: String(row.source || 'central'),
    createdAt: Number(row.created_at || 0),
    updatedAt: Number(row.updated_at || 0),
  };
}

export class NetworkService {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private lastResearchEnqueue = 0;
  private startedAt = Date.now();

  constructor(private configStore: ConfigStore) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, 10_000);
    this.timer.unref?.();
    setTimeout(() => { void this.tick(); }, 5_000).unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  private timeoutMs(): number {
    const cfg = (this.configStore.get() as unknown as { distributed?: { heartbeatTimeoutMs?: number } }).distributed;
    return Math.max(15_000, Number(cfg?.heartbeatTimeoutMs || 75_000));
  }

  private leaseMs(): number {
    const cfg = (this.configStore.get() as unknown as { distributed?: { leaseMs?: number } }).distributed;
    return Math.max(60_000, Number(cfg?.leaseMs || 30 * 60_000));
  }

  private safetyMargin(): number {
    const cfg = (this.configStore.get() as unknown as { distributed?: { safetyMarginPercent?: number } }).distributed;
    return clamp(Number(cfg?.safetyMarginPercent ?? SAFETY_MARGIN_DEFAULT), 0, 45);
  }

  // ---------- enrollment & workers ----------

  createEnrollmentToken(label = 'Worker enrollment', ttlHours = 24, createdBy = 'owner') {
    const cfg = (this.configStore.get() as unknown as { distributed?: { enrollmentTokenTtlHours?: number } }).distributed;
    const hours = Math.max(1, Math.min(720, Number(ttlHours || cfg?.enrollmentTokenTtlHours || 24)));
    const plain = token('enr');
    const id = newId('enr');
    const ts = now();
    getDb().prepare(`INSERT INTO worker_enrollment_tokens(id, token_hash, label, created_at, expires_at) VALUES(?,?,?,?,?)`)
      .run(id, sha256(plain), String(label || '').slice(0, 120), ts, ts + hours * 3600_000);
    audit(createdBy, 'network.enrollment_created', `${id} · ${label} · ${hours}h`);
    return { id, token: plain, label: String(label || ''), expiresAt: ts + hours * 3600_000, hours };
  }

  listEnrollmentTokens() {
    return (getDb().prepare(`SELECT id,label,created_at,expires_at,used_at,used_by,revoked_at FROM worker_enrollment_tokens ORDER BY created_at DESC LIMIT 100`).all() as Array<Record<string, unknown>>).map(row => ({
      id: String(row.id), label: String(row.label || ''), createdAt: Number(row.created_at), expiresAt: Number(row.expires_at),
      usedAt: row.used_at == null ? null : Number(row.used_at), usedBy: String(row.used_by || ''),
      revokedAt: row.revoked_at == null ? null : Number(row.revoked_at),
      active: row.revoked_at == null && row.used_at == null && Number(row.expires_at) > now(),
    }));
  }

  revokeEnrollmentToken(id: string): boolean {
    const res = getDb().prepare(`UPDATE worker_enrollment_tokens SET revoked_at=? WHERE id=? AND revoked_at IS NULL`).run(now(), id);
    return Number(res.changes) > 0;
  }

  registerWorker(input: Record<string, unknown>, remoteAddr = '') {
    const enrollmentToken = String(input.enrollmentToken || input.token || '');
    if (!enrollmentToken) throw Object.assign(new Error('کد ثبت‌نام Worker لازم است'), { statusCode: 400 });
    const row = getDb().prepare(`SELECT * FROM worker_enrollment_tokens WHERE token_hash=?`).get(sha256(enrollmentToken)) as Record<string, unknown> | undefined;
    if (!row) throw Object.assign(new Error('کد ثبت‌نام نامعتبر است'), { statusCode: 401 });
    if (row.revoked_at != null) throw Object.assign(new Error('کد ثبت‌نام لغو شده است'), { statusCode: 401 });
    if (row.used_at != null) throw Object.assign(new Error('کد ثبت‌نام قبلاً استفاده شده است؛ از داشبورد کد جدید بگیر'), { statusCode: 409 });
    if (Number(row.expires_at) < now()) throw Object.assign(new Error('کد ثبت‌نام منقضی شده است'), { statusCode: 410 });

    const id = newId('wrk');
    const deviceToken = token('wkt');
    const ts = now();
    const name = String(input.name || input.hostname || `Worker-${id.slice(-4)}`).slice(0, 100);
    const hostname = String(input.hostname || os.hostname()).slice(0, 120);
    const platform = String(input.platform || process.platform).slice(0, 40);
    const osName = String(input.osName || platform).slice(0, 80);
    const osVersion = String(input.osVersion || '').slice(0, 120);
    const arch = String(input.arch || process.arch).slice(0, 40);
    const agentVersion = String(input.agentVersion || '1.0.0').slice(0, 40);
    const roles = Array.isArray(input.roles) && input.roles.length ? input.roles.map(String).filter(r => (WORKER_ROLES as readonly string[]).includes(r)) : [...WORKER_ROLES];
    const hardware = input.hardware && typeof input.hardware === 'object' ? input.hardware as Record<string, unknown> : detectSystemProfile() as unknown as Record<string, unknown>;
    const db = getDb();
    db.transaction(() => {
      db.prepare(`INSERT INTO workers(id,name,hostname,platform,os_name,os_version,arch,agent_version,token_hash,token_prefix,status,roles_json,hardware_json,remote_addr,registered_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, name, hostname, platform, osName, osVersion, arch, agentVersion, sha256(deviceToken), tokenPrefix(deviceToken), 'online', jsonText(roles), jsonText(hardware), remoteAddr.slice(0, 80), ts, ts);
      db.prepare(`UPDATE worker_enrollment_tokens SET used_at=?, used_by=? WHERE id=?`).run(ts, id, String(row.id));
    });
    audit('worker', 'network.worker_registered', `${id} · ${name} · ${hostname} · ${platform}`);
    bus.emit('worker:registered', { id, name });
    return { ok: true, workerId: id, deviceToken, worker: this.getWorker(id), centralTime: ts };
  }

  authenticateWorker(workerId: string, suppliedToken: string): WorkerRecord {
    if (!workerId || !suppliedToken) throw Object.assign(new Error('Worker credentials missing'), { statusCode: 401 });
    const row = getDb().prepare(`SELECT * FROM workers WHERE id=?`).get(workerId) as Record<string, unknown> | undefined;
    if (!row) throw Object.assign(new Error('Worker not found'), { statusCode: 404 });
    if (row.revoked_at != null) throw Object.assign(new Error('Worker revoked'), { statusCode: 403 });
    const a = Buffer.from(sha256(suppliedToken), 'hex');
    const b = Buffer.from(String(row.token_hash), 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw Object.assign(new Error('Invalid worker token'), { statusCode: 401 });
    return mapWorker(row, this.timeoutMs());
  }

  rotateWorkerToken(workerId: string) {
    const newToken = token('wkt');
    const ts = now();
    const res = getDb().prepare(`UPDATE workers SET token_hash=?, token_prefix=?, token_rotated_at=?, updated_at=? WHERE id=? AND revoked_at IS NULL`).run(sha256(newToken), tokenPrefix(newToken), ts, ts, workerId);
    if (Number(res.changes) !== 1) throw Object.assign(new Error('Worker not found'), { statusCode: 404 });
    audit('owner', 'network.worker_token_rotated', workerId);
    return { ok: true, workerId, deviceToken: newToken };
  }

  revokeWorker(workerId: string) {
    const ts = now();
    const res = getDb().prepare(`UPDATE workers SET revoked_at=?, status='revoked', updated_at=? WHERE id=?`).run(ts, ts, workerId);
    if (Number(res.changes) !== 1) throw Object.assign(new Error('Worker not found'), { statusCode: 404 });
    // Recover tasks owned by the revoked worker.
    this.recoverWorkerTasks(workerId, 'Worker revoked by owner');
    audit('owner', 'network.worker_revoked', workerId);
    return { ok: true };
  }

  removeWorker(workerId: string) {
    const db = getDb();
    this.recoverWorkerTasks(workerId, 'Worker removed');
    db.prepare(`UPDATE network_tasks SET worker_id='' WHERE worker_id=? AND status IN ('done','failed','cancelled')`).run(workerId);
    db.prepare(`DELETE FROM worker_heartbeats WHERE worker_id=?`).run(workerId);
    db.prepare(`DELETE FROM workers WHERE id=?`).run(workerId);
    audit('owner', 'network.worker_removed', workerId);
    return { ok: true };
  }

  updateWorker(workerId: string, patch: { name?: string; roles?: string[]; maxAgents?: number }) {
    const row = getDb().prepare(`SELECT * FROM workers WHERE id=?`).get(workerId) as Record<string, unknown> | undefined;
    if (!row) throw Object.assign(new Error('Worker not found'), { statusCode: 404 });
    const hardware = parseJson<Record<string, unknown>>(row.hardware_json, {});
    if (patch.maxAgents != null) hardware.maxAgentsOverride = clamp(Math.floor(Number(patch.maxAgents) || 1), 1, 16);
    const sets: string[] = ['hardware_json=?', 'updated_at=?'];
    const values: Array<string | number> = [jsonText(hardware), now()];
    if (patch.name != null) { sets.push('name=?'); values.push(String(patch.name).slice(0, 100)); }
    if (Array.isArray(patch.roles)) {
      const roles = patch.roles.map(String).filter(r => (WORKER_ROLES as readonly string[]).includes(r));
      if (roles.length) { sets.push('roles_json=?'); values.push(jsonText(roles)); }
    }
    values.push(workerId);
    getDb().prepare(`UPDATE workers SET ${sets.join(', ')} WHERE id=?`).run(...values);
    return { ok: true, worker: this.getWorker(workerId) };
  }

  getWorker(workerId: string): WorkerRecord | null {
    const row = getDb().prepare(`SELECT * FROM workers WHERE id=?`).get(workerId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const worker = mapWorker(row, this.timeoutMs());
    const tasks = getDb().prepare(`SELECT id,role,title,status,progress,project_id FROM network_tasks WHERE worker_id=? AND status IN ('claimed','running') ORDER BY created_at ASC`).all(workerId) as Array<Record<string, unknown>>;
    worker.currentTasks = tasks.map(t => ({ id: String(t.id), role: String(t.role), title: String(t.title), status: String(t.status), progress: Number(t.progress || 0), projectId: String(t.project_id || '') }));
    return worker;
  }

  listWorkers(): WorkerRecord[] {
    const rows = getDb().prepare(`SELECT * FROM workers ORDER BY (revoked_at IS NOT NULL), last_heartbeat DESC, registered_at DESC LIMIT 200`).all() as Array<Record<string, unknown>>;
    return rows.map(row => {
      const worker = mapWorker(row, this.timeoutMs());
      const tasks = getDb().prepare(`SELECT id,role,title,status,progress,project_id FROM network_tasks WHERE worker_id=? AND status IN ('claimed','running') ORDER BY created_at ASC`).all(worker.id) as Array<Record<string, unknown>>;
      worker.currentTasks = tasks.map(t => ({ id: String(t.id), role: String(t.role), title: String(t.title), status: String(t.status), progress: Number(t.progress || 0), projectId: String(t.project_id || '') }));
      return worker;
    });
  }

  onlineWorkers(): WorkerRecord[] {
    return this.listWorkers().filter(w => w.online && w.status !== 'revoked');
  }

  hasOnlineWorkers(): boolean {
    return this.onlineWorkers().length > 0;
  }

  getWorkerHistory(workerId: string, limit = 60) {
    return getDb().prepare(`SELECT * FROM worker_heartbeats WHERE worker_id=? ORDER BY ts DESC LIMIT ?`).all(workerId, clamp(limit, 1, 300)).reverse()
      .map((row: Record<string, unknown>) => ({
        ts: Number(row.ts), cpuPercent: Number(row.cpu_percent || 0), totalMb: Number(row.total_mb || 0),
        availableMb: Number(row.available_mb || 0), opencodeRssMb: Number(row.opencode_rss_mb || 0),
        activeOpencode: Number(row.active_opencode || 0), diskFreeGb: row.disk_free_gb == null ? null : Number(row.disk_free_gb),
        load: parseJson(row.load_json, {}),
      }));
  }

  private computeCapacity(hardware: Record<string, unknown>, telemetry: Record<string, unknown>, testedMax = 0): Record<string, unknown> {
    const cfgProfile = detectSystemProfile();
    const threads = Number(hardware.cpuThreads || telemetry.cpuThreads || cfgProfile.cpuThreads || 4);
    const totalMb = Number(hardware.totalMemMb || telemetry.totalMemMb || cfgProfile.totalMemMb || 8192);
    const availableMb = Number(telemetry.availableMemMb ?? Math.round(os.freemem() / (1024 * 1024)));
    const cpuPercent = Number(telemetry.cpuPercent || 0);
    const activeOpencode = Number(telemetry.activeOpencode ?? telemetry.opencodeProcesses ?? 0);
    const opencodeRssMb = Number(telemetry.opencodeRssMb || 0);
    const measuredPerSession = activeOpencode > 0 && opencodeRssMb > 0 ? opencodeRssMb / activeOpencode : 0;
    const perSessionEstimate = measuredPerSession > 150 ? Math.round(measuredPerSession * 1.2) : 650;
    const override = Number(hardware.maxAgentsOverride || 0);
    const formulaAgents = Math.min(
      Math.max(1, Math.floor((totalMb - 3072) / 2560)),
      Math.max(1, Math.floor(threads / 2)),
      16,
    );
    const recommendedAgents = clamp(override > 0 ? override : Number(hardware.recommendedAgents || formulaAgents), 1, 16);
    const maxBuilds = recommendedAgents;
    const systemReserve = Math.max(512, Math.round(totalMb * 0.12));
    const usableForLight = Math.max(0, availableMb - systemReserve);
    const ramLightSlots = Math.floor(usableForLight / perSessionEstimate);
    const estimatedOpenCode = clamp(Math.min(ramLightSlots, Math.max(2, Math.floor(threads / 1.5))), 1, 16);
    const tested = clamp(Number(testedMax || hardware.testedMaxConcurrency || 0), 0, 16);
    const maxOpenCode = tested > 0 ? clamp(Math.min(tested, Math.max(estimatedOpenCode, 1)), 1, 16) : estimatedOpenCode;
    const margin = this.safetyMargin();
    const safeFactor = 1 - margin / 100;
    return {
      threads, totalMb, availableMb, cpuPercent,
      systemReserveMb: systemReserve,
      perSessionEstimateMb: perSessionEstimate,
      measuredPerSessionMb: Math.round(measuredPerSession),
      safetyMarginPercent: margin,
      hardwareRecommendedAgents: recommendedAgents,
      maxBuilds,
      maxOpenCode,
      testedMaxConcurrency: tested,
      estimatedOpenCode,
      capacitySource: tested > 0 ? 'measured-probe' : 'hardware-estimate',
      safeFactor,
      heavyRequiresMb: Math.max(1400, Math.round(recommendedAgents > 1 ? 1800 * safeFactor : 1400)),
      lightRequiresMb: Math.round(380 * safeFactor),
      computedAt: now(),
    };
  }

  heartbeat(workerId: string, suppliedToken: string, payload: Record<string, unknown>) {
    const worker = this.authenticateWorker(workerId, suppliedToken);
    const db = getDb();
    const ts = now();
    const telemetry = (payload.telemetry && typeof payload.telemetry === 'object') ? payload.telemetry as Record<string, unknown> : payload;
    const hardware = (payload.hardware && typeof payload.hardware === 'object') ? payload.hardware as Record<string, unknown> : worker.hardware;
    const roles = Array.isArray(payload.roles) ? payload.roles.map(String).filter(r => (WORKER_ROLES as readonly string[]).includes(r)) : worker.roles;
    const testedMax = Number(payload.testedMaxConcurrency ?? payload.testedMaxOpencode ?? telemetry.testedMaxConcurrency ?? telemetry.testedMaxOpencode ?? worker.testedMaxOpencode ?? 0);
    const activeTasks = Number((db.prepare(`SELECT COUNT(*) AS c FROM network_tasks WHERE worker_id=? AND status IN ('claimed','running')`).get(workerId) as { c: number }).c);
    const capacity = this.computeCapacity(hardware, telemetry, testedMax);
    const activeOpencode = Number(telemetry.activeOpencode ?? telemetry.opencodeProcesses ?? 0);
    const status = Number(telemetry.healthScore ?? 100) < 30 || telemetry.error ? 'error' : activeTasks > 0 ? 'busy' : 'online';
    db.transaction(() => {
      db.prepare(`UPDATE workers SET status=?, roles_json=?, hardware_json=?, telemetry_json=?, capacity_json=?, max_opencode=?, tested_max_opencode=?, active_opencode=?, error=?, last_heartbeat=?, updated_at=? WHERE id=?`)
        .run(status, jsonText(roles), jsonText(hardware), jsonText(telemetry), jsonText(capacity), Number(capacity.maxOpenCode || 0), testedMax, activeOpencode, String(payload.error || telemetry.error || '').slice(0, 400), ts, ts, workerId);
      db.prepare(`INSERT INTO worker_heartbeats(worker_id,ts,cpu_percent,total_mb,available_mb,opencode_rss_mb,active_opencode,disk_free_gb,load_json) VALUES(?,?,?,?,?,?,?,?,?)`)
        .run(workerId, ts, Number(telemetry.cpuPercent || 0), Number(telemetry.totalMemMb || hardware.totalMemMb || 0), Number(telemetry.availableMemMb || 0), Number(telemetry.opencodeRssMb || 0), activeOpencode, telemetry.diskFreeGb == null ? null : Number(telemetry.diskFreeGb), jsonText({ load1: telemetry.load1 ?? null, load5: telemetry.load5 ?? null, networkOk: telemetry.networkOk !== false, activeTasks }));
      const count = (db.prepare(`SELECT COUNT(*) AS c FROM worker_heartbeats WHERE worker_id=?`).get(workerId) as { c: number }).c;
      if (count > 360) db.prepare(`DELETE FROM worker_heartbeats WHERE worker_id=? AND id NOT IN (SELECT id FROM worker_heartbeats WHERE worker_id=? ORDER BY ts DESC LIMIT 300)`).run(workerId, workerId);
    });
    if (Array.isArray(payload.probes)) this.recordProbes(workerId, payload.probes as Array<Record<string, unknown>>);
    return { ok: true, serverTime: ts, capacity, currentTasks: activeTasks, nextPollMs: 3000 };
  }

  recordProbes(workerId: string, probes: Array<Record<string, unknown>>) {
    const db = getDb();
    for (const probe of probes.slice(0, 20)) {
      db.prepare(`INSERT INTO worker_probes(id,worker_id,ts,kind,concurrency,ram_per_session_mb,cpu_percent,success,notes) VALUES(?,?,?,?,?,?,?,?,?)`)
        .run(newId('probe'), workerId, now(), String(probe.kind || 'opencode'), Number(probe.concurrency || 0), Number(probe.ramPerSessionMb || 0), Number(probe.cpuPercent || 0), probe.success ? 1 : 0, String(probe.notes || '').slice(0, 400));
    }
  }

  // ---------- projects ----------

  upsertProject(input: Record<string, unknown>, opts: { nodeId?: string; eventMessage?: string; eventType?: string } = {}): ProjectRecord {
    const db = getDb();
    const ts = now();
    const candidateId = String(input.candidateId || '').slice(0, 120);
    const buildId = String(input.buildId || '').slice(0, 120);
    const packageName = String(input.packageName || '').trim().toLowerCase().slice(0, 150);
    let existing: Record<string, unknown> | undefined;
    if (input.id) existing = db.prepare(`SELECT * FROM projects WHERE id=?`).get(String(input.id)) as Record<string, unknown> | undefined;
    if (!existing && buildId) existing = db.prepare(`SELECT * FROM projects WHERE build_id=?`).get(buildId) as Record<string, unknown> | undefined;
    if (!existing && candidateId) existing = db.prepare(`SELECT * FROM projects WHERE candidate_id=?`).get(candidateId) as Record<string, unknown> | undefined;
    if (!existing && packageName) existing = db.prepare(`SELECT * FROM projects WHERE package_name=? LIMIT 1`).get(packageName) as Record<string, unknown> | undefined;
    const base = existing ? mapProject(existing) : null;
    const id = String(input.id || base?.id || (candidateId ? `prj_${candidateId.replace(/^cand_/, '')}` : buildId ? `prj_${buildId.replace(/^build_/, '')}` : newId('prj')));
    const pick = <T>(next: unknown, fallback: T): T => {
      if (next === undefined || next === null) return fallback;
      if (typeof next === 'string' && !next.trim()) return fallback;
      if (Array.isArray(next) && next.length === 0) return fallback;
      if (typeof next === 'object' && !Array.isArray(next) && Object.keys(next as object).length === 0) return fallback;
      return next as T;
    };
    const project: ProjectRecord = {
      id,
      candidateId: String(input.candidateId ?? base?.candidateId ?? ''),
      buildId: String(input.buildId ?? base?.buildId ?? ''),
      packageName: String(input.packageName ?? base?.packageName ?? '').toLowerCase(),
      appName: String(pick(input.appName, base?.appName || '')),
      title: String(pick(input.title, base?.title || '')),
      status: String(input.status ?? base?.status ?? 'idea'),
      stage: String(input.stage ?? base?.stage ?? ''),
      sourceNodeId: String(opts.nodeId || input.sourceNodeId || base?.sourceNodeId || 'central'),
      originalIdea: String(pick(input.originalIdea, base?.originalIdea || '')),
      improvedIdea: String(pick(input.improvedIdea, base?.improvedIdea || '')),
      problem: String(pick(input.problem, base?.problem || '')),
      solution: String(pick(input.solution, base?.solution || '')),
      targetAudience: String(pick(input.targetAudience, base?.targetAudience || '')),
      features: pick(input.features, base?.features || []),
      design: pick(input.design, base?.design || {}),
      plan: pick(input.plan, base?.plan || {}),
      monetization: pick(input.monetization, base?.monetization || {}),
      pricing: pick(input.pricing, base?.pricing || {}),
      arion: pick(input.arion, base?.arion || {}),
      myket: pick(input.myket, base?.myket || {}),
      qa: pick(input.qa, base?.qa || {}),
      store: pick(input.store, base?.store || {}),
      screenshots: pick(input.screenshots, base?.screenshots || []),
      workers: Array.from(new Set([...(base?.workers || []), ...(Array.isArray(input.workers) ? input.workers.map(String) : [])])),
      workspaceRef: String(pick(input.workspaceRef, base?.workspaceRef || '')),
      artifactRefs: pick(input.artifactRefs, base?.artifactRefs || []),
      metadata: { ...(base?.metadata || {}), ...(input.metadata && typeof input.metadata === 'object' ? input.metadata as Record<string, unknown> : {}) },
      score: Number(input.score ?? base?.score ?? 0),
      version: base ? base.version + 1 : 1,
      createdAt: base?.createdAt || Number(input.createdAt || ts),
      updatedAt: ts,
      syncedAt: ts,
    };
    if (!project.title) project.title = project.appName;
    if (!project.appName && project.title) project.appName = project.title;
    db.transaction(() => {
      db.prepare(`INSERT INTO projects(id,candidate_id,build_id,package_name,app_name,title,status,stage,source_node_id,original_idea,improved_idea,problem,solution,target_audience,features_json,design_json,plan_json,monetization_json,pricing_json,arion_json,myket_json,qa_json,store_json,screenshots_json,workers_json,workspace_ref,artifact_refs_json,metadata_json,score,version,created_at,updated_at,synced_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET candidate_id=excluded.candidate_id, build_id=excluded.build_id, package_name=excluded.package_name, app_name=excluded.app_name, title=excluded.title, status=excluded.status, stage=excluded.stage, source_node_id=excluded.source_node_id, original_idea=excluded.original_idea, improved_idea=excluded.improved_idea, problem=excluded.problem, solution=excluded.solution, target_audience=excluded.target_audience, features_json=excluded.features_json, design_json=excluded.design_json, plan_json=excluded.plan_json, monetization_json=excluded.monetization_json, pricing_json=excluded.pricing_json, arion_json=excluded.arion_json, myket_json=excluded.myket_json, qa_json=excluded.qa_json, store_json=excluded.store_json, screenshots_json=excluded.screenshots_json, workers_json=excluded.workers_json, workspace_ref=excluded.workspace_ref, artifact_refs_json=excluded.artifact_refs_json, metadata_json=excluded.metadata_json, score=excluded.score, version=excluded.version, updated_at=excluded.updated_at, synced_at=excluded.synced_at`)
        .run(project.id, project.candidateId, project.buildId, project.packageName, project.appName, project.title, project.status, project.stage, project.sourceNodeId, project.originalIdea, project.improvedIdea, project.problem, project.solution, project.targetAudience, jsonText(project.features), jsonText(project.design), jsonText(project.plan), jsonText(project.monetization), jsonText(project.pricing), jsonText(project.arion), jsonText(project.myket), jsonText(project.qa), jsonText(project.store), jsonText(project.screenshots), jsonText(project.workers), project.workspaceRef, jsonText(project.artifactRefs), jsonText(project.metadata), project.score, project.version, project.createdAt, project.updatedAt, project.syncedAt);
      const statusChanged = !base || base.status !== project.status || base.stage !== project.stage;
      if (!base || statusChanged || opts.eventMessage) {
        this.addProjectEvent(project.id, opts.eventType || 'status', project.stage || project.status, opts.eventMessage || (base ? `وضعیت پروژه: ${project.status}${project.stage ? ` · ${project.stage}` : ''}` : 'پروژه در شبکهٔ مرکزی ثبت شد'), { status: project.status, stage: project.stage }, opts.nodeId || project.sourceNodeId);
      }
    });
    return this.getProject(project.id) as ProjectRecord;
  }

  addProjectEvent(projectId: string, type: string, stage: string, message: string, data: Record<string, unknown> = {}, nodeId = 'central'): void {
    if (!projectId) return;
    getDb().prepare(`INSERT INTO project_events(project_id,ts,type,stage,message,data_json,node_id) VALUES(?,?,?,?,?,?,?)`)
      .run(projectId, now(), type.slice(0, 40), stage.slice(0, 80), message.slice(0, 1000), jsonText(data), nodeId.slice(0, 80));
  }

  getProject(projectId: string) {
    const row = getDb().prepare(`SELECT * FROM projects WHERE id=?`).get(projectId) as Record<string, unknown> | undefined;
    if (!row) return null;
    const project = mapProject(row);
    const events = getDb().prepare(`SELECT * FROM project_events WHERE project_id=? ORDER BY id DESC LIMIT 120`).all(projectId) as Array<Record<string, unknown>>;
    const tasks = getDb().prepare(`SELECT * FROM network_tasks WHERE project_id=? ORDER BY created_at DESC LIMIT 40`).all(projectId) as Array<Record<string, unknown>>;
    const qa = getDb().prepare(`SELECT * FROM qa_reports WHERE project_id=? ORDER BY created_at DESC LIMIT 20`).all(projectId) as Array<Record<string, unknown>>;
    return {
      ...project,
      events: events.map(e => ({ id: Number(e.id), ts: Number(e.ts), type: String(e.type), stage: String(e.stage || ''), message: String(e.message || ''), data: parseJson(e.data_json, {}), nodeId: String(e.node_id || 'central') })),
      tasks: tasks.map(mapTask),
      qaReports: qa.map(r => ({ id: String(r.id), buildId: String(r.build_id || ''), workerId: String(r.worker_id || ''), status: String(r.status), summary: String(r.summary || ''), checks: parseJson(r.checks_json, []), screenshots: parseJson(r.screenshots_json, []), createdAt: Number(r.created_at) })),
    };
  }

  listProjects(filters: { limit?: number; status?: string; search?: string; offset?: number } = {}): ProjectRecord[] {
    const limit = clamp(Number(filters.limit || 200), 1, 1000);
    const offset = Math.max(0, Number(filters.offset || 0));
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (filters.status) { where.push('status=?'); params.push(filters.status); }
    if (filters.search) {
      where.push('(app_name LIKE ? OR title LIKE ? OR package_name LIKE ? OR original_idea LIKE ? OR improved_idea LIKE ?)');
      const q = `%${filters.search}%`;
      params.push(q, q, q, q, q);
    }
    const sql = `SELECT * FROM projects ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY updated_at DESC LIMIT ? OFFSET ?`;
    params.push(limit, offset);
    return (getDb().prepare(sql).all(...params) as Array<Record<string, unknown>>).map(mapProject);
  }

  addQaReport(input: { projectId?: string; buildId?: string; workerId?: string; status: string; summary?: string; checks?: unknown[]; screenshots?: unknown[] }) {
    const id = newId('qa');
    getDb().prepare(`INSERT INTO qa_reports(id,project_id,build_id,worker_id,status,summary,checks_json,screenshots_json,created_at) VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(id, String(input.projectId || ''), String(input.buildId || ''), String(input.workerId || ''), String(input.status || 'pending'), String(input.summary || '').slice(0, 1000), jsonText(input.checks || []), jsonText(input.screenshots || []), now());
    if (input.projectId) {
      this.addProjectEvent(input.projectId, input.status === 'passed' ? 'qa_passed' : 'qa_failed', 'qa', `گزارش تضمین کیفیت: ${input.status}${input.summary ? ` — ${String(input.summary).slice(0, 160)}` : ''}`, { qaId: id, status: input.status }, input.workerId ? `worker:${input.workerId}` : 'central');
      this.upsertProject({ id: input.projectId, qa: { status: input.status, summary: input.summary || '', checks: input.checks || [], updatedAt: now() }, stage: 'qa', status: input.status === 'passed' ? 'qa_passed' : 'needs_repair' });
    }
    return { ok: true, id };
  }

  // ---------- migration / reconciliation ----------

  migrateLegacyData(): { projects: number; updated: number; total: number } {
    const db = getDb();
    const builds = listBuilds(500);
    const exported = new Map(listExportedApps().map(app => [app.buildId, app]));
    const candidateById = new Map<string, Record<string, unknown>>();
    for (const cand of db.prepare(`SELECT * FROM candidates`).all() as Array<Record<string, unknown>>) candidateById.set(String(cand.id), cand);
    const handledCandidates = new Set<string>();
    let created = 0;
    let updated = 0;
    for (const build of builds) {
      if (!build.candidateId || handledCandidates.has(build.candidateId)) continue;
      const cand = candidateById.get(build.candidateId);
      if (!cand) continue;
      handledCandidates.add(build.candidateId);
      const plan = (build.plan || {}) as Record<string, unknown>;
      const exp = exported.get(build.id) || null;
      const store = (exp?.store || {}) as Record<string, unknown>;
      const arionMeta = (exp?.arion || {}) as Record<string, unknown>;
      const uploadStatus = String(store.uploadStatus || '');
      let status = 'planned';
      if (uploadStatus === 'published') status = 'published';
      else if (uploadStatus === 'in_review') status = 'under_review';
      else if (uploadStatus === 'uploading') status = 'publishing';
      else if (uploadStatus === 'failed') status = 'needs_repair';
      else if (uploadStatus === 'needs_attention') status = 'needs_attention';
      else if (build.status === 'completed') status = 'qa_passed';
      else if (build.status === 'failed') status = 'failed';
      else if (['queued', 'planning', 'scaffolding'].includes(build.status)) status = 'planned';
      else status = 'building';
      const pricing = pricingFromPlan(plan, Number(cand.total_score || 0), { appName: exp?.appName || String(plan.appName || cand.title || '') });
      const screenshots = (exp?.screenshots || []).map((file, index) => ({ index, name: path.basename(file), path: file, kind: 'screenshot' }));
      const existing = db.prepare(`SELECT id, status, stage FROM projects WHERE candidate_id=? OR build_id=? LIMIT 1`).get(build.candidateId, build.id) as Record<string, unknown> | undefined;
      const before = existing ? String(existing.id) : '';
      const project = this.upsertProject({
        id: existing ? before : `prj_${String(cand.id).replace(/^cand_/, '')}`,
        candidateId: build.candidateId,
        buildId: build.id,
        packageName: exp?.packageName || String(plan.packageName || ''),
        appName: exp?.appName || String(plan.appName || cand.title || ''),
        title: exp?.appName || String(plan.appName || cand.title || ''),
        status,
        stage: build.phase || build.status,
        sourceNodeId: 'central',
        originalIdea: [cand.title, cand.concept, cand.problem].filter(Boolean).join(' — ').slice(0, 2000),
        improvedIdea: String(plan.solution || cand.solution || ''),
        problem: String(cand.problem || plan.problem || ''),
        solution: String(plan.solution || cand.solution || ''),
        targetAudience: String(cand.target_users || plan.targetAudience || ''),
        features: Array.isArray(plan.mvpFeatures) ? plan.mvpFeatures : (Array.isArray(plan.coreFeatures) ? plan.coreFeatures : parseJson(cand.evolution, [])),
        design: { themeId: plan.themeId || '', palette: plan.palette || [], designDNA: plan.designDNA || {}, designDirection: plan.designDirection || '' },
        plan,
        monetization: { strategy: pricing.strategy, adSupported: pricing.adSupported, source: 'pricing-engine', planText: typeof plan.monetization === 'string' ? plan.monetization : plan.monetization || '' },
        pricing,
        arion: arionMeta,
        myket: { ...store, pendingUpdateBuildId: store.pendingUpdateBuildId || '' },
        qa: { status: exp?.deviceTested ? 'passed' : build.status === 'completed' ? 'not_tested' : 'pending', screenshots: exp?.screenshots?.length || 0 },
        store,
        screenshots,
        workers: ['central'],
        workspaceRef: build.workspacePath || '',
        artifactRefs: [
          ...(exp?.apkPath ? [{ kind: 'apk', path: exp.apkPath, bytes: exp.apkBytes || 0, nodeId: 'central' }] : []),
          ...(exp?.iconPath ? [{ kind: 'icon', path: exp.iconPath, nodeId: 'central' }] : []),
        ],
        metadata: { migratedFrom: 'legacy-db+exports', candidateId: build.candidateId, buildStatus: build.status, buildPhase: build.phase, buildError: build.error || '', exportFolder: exp?.folder || '' },
        score: Number(cand.total_score || 0),
        createdAt: build.createdAt,
      }, { nodeId: 'central', eventMessage: existing ? undefined : 'پروژه از داده‌های قبلی AppFactory بازیابی و ادغام شد' });
      if (before) updated++; else created++;
    }
    // Also attach exported apps that exist without a DB build/candidate.
    for (const exp of exported.values()) {
      const existing = db.prepare(`SELECT id FROM projects WHERE build_id=? OR package_name=? LIMIT 1`).get(exp.buildId, exp.packageName) as { id: string } | undefined;
      if (existing) continue;
      const plan = (exp.plan || {}) as Record<string, unknown>;
      const pricing = pricingFromPlan(plan, 55, { appName: exp.appName });
      const store = (exp.store || {}) as Record<string, unknown>;
      const uploadStatus = String(store.uploadStatus || '');
      const status = uploadStatus === 'published' ? 'published' : uploadStatus === 'in_review' ? 'under_review' : uploadStatus === 'failed' ? 'needs_repair' : 'qa_passed';
      this.upsertProject({
        id: `prj_${exp.buildId.replace(/^build_/, '')}`,
        buildId: exp.buildId, packageName: exp.packageName, appName: exp.appName, title: exp.appName,
        status, stage: 'legacy-export', originalIdea: exp.tagline || exp.appName, improvedIdea: String(plan.solution || exp.tagline || ''),
        problem: String(plan.problem || ''), solution: String(plan.solution || ''), targetAudience: String(plan.targetAudience || ''),
        features: Array.isArray(plan.mvpFeatures) ? plan.mvpFeatures : [], plan, design: { themeId: plan.themeId || '', palette: plan.palette || [], designDNA: plan.designDNA || {} },
        pricing, monetization: { strategy: pricing.strategy, adSupported: pricing.adSupported },
        arion: exp.arion || {}, myket: store, qa: { status: exp.deviceTested ? 'passed' : 'unknown' }, store,
        screenshots: exp.screenshots.map((file, index) => ({ index, name: path.basename(file), path: file })),
        workers: ['central'], workspaceRef: '', artifactRefs: [{ kind: 'apk', path: exp.apkPath }, { kind: 'icon', path: exp.iconPath }],
        metadata: { migratedFrom: 'export-folder' }, createdAt: Date.parse(exp.builtAt) || now(),
      }, { nodeId: 'central', eventMessage: 'اپ صادرشده به مرکز شبکه اضافه شد' });
      created++;
    }
    db.setMeta('network_migrated_at', String(now()));
    return { projects: created, updated, total: created + updated };
  }

  // ---------- network tasks & adaptive scheduler ----------

  createTask(input: {
    projectId?: string; role: string; title?: string; prompt?: string; payload?: Record<string, unknown>;
    priority?: number; resourceClass?: ResourceClass; requiredRoles?: string[]; idempotencyKey?: string;
    dependsOn?: string[]; maxAttempts?: number; source?: string;
  }) {
    const role = String(input.role || '').trim();
    if (!role) throw Object.assign(new Error('Task role required'), { statusCode: 400 });
    const meta = ROLE_META[role];
    const resourceClass = input.resourceClass || meta?.resourceClass || 'light';
    const idem = input.idempotencyKey ? String(input.idempotencyKey).slice(0, 200) : null;
    const db = getDb();
    if (idem) {
      const existing = db.prepare(`SELECT * FROM network_tasks WHERE idempotency_key=?`).get(idem) as Record<string, unknown> | undefined;
      if (existing) return { task: mapTask(existing), created: false };
    }
    const id = newId('ntask');
    const ts = now();
    try {
      db.prepare(`INSERT INTO network_tasks(id,project_id,role,title,prompt,payload_json,required_roles_json,resource_class,priority,status,max_attempts,depends_on_json,idempotency_key,source,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
        .run(id, String(input.projectId || ''), role, String(input.title || meta?.label || role).slice(0, 200), String(input.prompt || ''), jsonText(input.payload || {}), jsonText(input.requiredRoles || (meta ? [meta.role] : [])), resourceClass, Number(input.priority ?? 50), 'queued', Number(input.maxAttempts || 2), jsonText(input.dependsOn || []), idem, String(input.source || 'central'), ts, ts);
    } catch (err) {
      if (idem) {
        const existing = db.prepare(`SELECT * FROM network_tasks WHERE idempotency_key=?`).get(idem) as Record<string, unknown> | undefined;
        if (existing) return { task: mapTask(existing), created: false };
      }
      throw err;
    }
    if (input.projectId) this.addProjectEvent(input.projectId, 'task_queued', role, `تسک «${String(input.title || meta?.label || role)}» در صف شبکه قرار گرفت`, { taskId: id, role, resourceClass }, String(input.source || 'central'));
    bus.emit('network:task', { action: 'queued', id, role, projectId: input.projectId || '' });
    return { task: this.getTask(id), created: true };
  }

  getTask(id: string) {
    const row = getDb().prepare(`SELECT * FROM network_tasks WHERE id=?`).get(id) as Record<string, unknown> | undefined;
    if (!row) return null;
    const task = mapTask(row);
    const project = task.projectId ? mapProject(getDb().prepare(`SELECT * FROM projects WHERE id=?`).get(task.projectId) as Record<string, unknown> || {}) : null;
    const worker = task.workerId ? this.getWorker(task.workerId) : null;
    return { ...task, project, worker };
  }

  listTasks(filters: { status?: string; workerId?: string; projectId?: string; role?: string; limit?: number } = {}) {
    const where: string[] = [];
    const params: Array<string | number> = [];
    if (filters.status) { where.push('t.status=?'); params.push(filters.status); }
    if (filters.workerId) { where.push('t.worker_id=?'); params.push(filters.workerId); }
    if (filters.projectId) { where.push('t.project_id=?'); params.push(filters.projectId); }
    if (filters.role) { where.push('t.role=?'); params.push(filters.role); }
    const limit = clamp(Number(filters.limit || 200), 1, 1000);
    params.push(limit);
    const rows = getDb().prepare(`SELECT t.*, p.app_name AS project_name, w.name AS worker_name FROM network_tasks t LEFT JOIN projects p ON p.id=t.project_id LEFT JOIN workers w ON w.id=t.worker_id ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY t.created_at DESC LIMIT ?`).all(...params) as Array<Record<string, unknown>>;
    return rows.map(row => ({ ...mapTask(row), projectName: String(row.project_name || ''), workerName: String(row.worker_name || '') }));
  }

  taskStats() {
    const rows = getDb().prepare(`SELECT status, COUNT(*) AS c FROM network_tasks GROUP BY status`).all() as Array<{ status: string; c: number }>;
    const byStatus: Record<string, number> = {};
    for (const row of rows) byStatus[row.status] = Number(row.c);
    const byRoleRows = getDb().prepare(`SELECT role, status, COUNT(*) AS c FROM network_tasks GROUP BY role, status`).all() as Array<{ role: string; status: string; c: number }>;
    return {
      total: Object.values(byStatus).reduce((a, b) => a + b, 0),
      byStatus,
      queued: byStatus.queued || 0,
      running: (byStatus.running || 0) + (byStatus.claimed || 0),
      done: byStatus.done || 0,
      failed: byStatus.failed || 0,
      byRole: byRoleRows.map(r => ({ role: r.role, status: r.status, count: Number(r.c) })),
    };
  }

  cancelTask(taskId: string, reason = 'لغو توسط مالک') {
    const task = this.getTask(taskId);
    if (!task) throw Object.assign(new Error('Task not found'), { statusCode: 404 });
    if (!['queued', 'claimed', 'running'].includes(task.status)) throw Object.assign(new Error('Task already finished'), { statusCode: 409 });
    getDb().prepare(`UPDATE network_tasks SET status='cancelled', error=?, finished_at=?, updated_at=? WHERE id=?`).run(reason, now(), now(), taskId);
    if (task.projectId) this.addProjectEvent(task.projectId, 'task_cancelled', task.role, `تسک لغو شد: ${reason}`, { taskId }, 'central');
    return { ok: true };
  }

  claimTask(workerId: string, suppliedToken: string, payload: Record<string, unknown> = {}) {
    const worker = this.authenticateWorker(workerId, suppliedToken);
    const ts = now();
    const db = getDb();
    // Wake the worker record with a fresh capacity computation using latest telemetry.
    const cap = (worker.capacity || {}) as Record<string, unknown>;
    const telemetry = (worker.telemetry || {}) as Record<string, unknown>;
    const hardware = (worker.hardware || {}) as Record<string, unknown>;
    const roles = worker.roles.length ? worker.roles : [...WORKER_ROLES];
    const active = db.prepare(`SELECT resource_class, COUNT(*) AS c FROM network_tasks WHERE worker_id=? AND status IN ('claimed','running') GROUP BY resource_class`).all(workerId) as Array<{ resource_class: string; c: number }>;
    const counts: Record<string, number> = { light: 0, medium: 0, heavy: 0 };
    for (const row of active) counts[row.resource_class] = Number(row.c || 0);
    const activeAll = counts.light + counts.medium + counts.heavy;
    const maxOpenCode = Math.max(1, Number(cap.maxOpenCode || 2));
    const maxBuilds = Math.max(1, Number(cap.maxBuilds || 1));
    const availableMb = Number(telemetry.availableMemMb ?? hardware.totalMemMb ?? 0);
    const cpuPercent = Number(telemetry.cpuPercent || 0);
    const lightRequiresMb = Number(cap.lightRequiresMb || 380);
    const heavyRequiresMb = Number(cap.heavyRequiresMb || 1800);
    const canRun = (resourceClass: ResourceClass): boolean => {
      if (resourceClass === 'heavy') return counts.heavy < maxBuilds && availableMb >= heavyRequiresMb && cpuPercent < 94;
      if (resourceClass === 'medium') return (counts.light + counts.medium) < (maxOpenCode + maxBuilds) && availableMb >= lightRequiresMb * 1.6 && cpuPercent < 96;
      return (counts.light + counts.medium) < (maxOpenCode + maxBuilds) && availableMb >= lightRequiresMb;
    };
    const candidates = db.prepare(`SELECT * FROM network_tasks WHERE status='queued' AND run_after <= ? ORDER BY priority DESC, created_at ASC LIMIT 30`).all(ts) as Array<Record<string, unknown>>;
    const chosenRow = candidates.find(row => {
      const task = mapTask(row);
      if (task.dependsOn.length) {
        for (const dep of task.dependsOn) {
          const depRow = db.prepare(`SELECT status FROM network_tasks WHERE id=?`).get(dep) as { status: string } | undefined;
          if (!depRow || depRow.status !== 'done') return false;
        }
      }
      if (task.requiredRoles.length && !task.requiredRoles.some(r => roles.includes(r))) return false;
      if (!canRun(task.resourceClass)) return false;
      return true;
    });
    if (!chosenRow) {
      return { ok: true, task: null, capacity: cap, active: counts, serverTime: ts, message: 'no eligible tasks for current capacity' };
    }
    const chosen = mapTask(chosenRow);
    const lease = ts + this.leaseMs();
    db.transaction(() => {
      db.prepare(`UPDATE network_tasks SET status='running', worker_id=?, attempts=attempts+1, claimed_at=?, started_at=COALESCE(started_at, ?), lease_until=?, error='', updated_at=? WHERE id=? AND status='queued'`)
        .run(workerId, ts, ts, lease, ts, chosen.id);
      db.prepare(`UPDATE workers SET status='busy', current_role=?, last_heartbeat=?, updated_at=? WHERE id=?`).run(chosen.role, ts, ts, workerId);
    });
    const projectRow = chosen.projectId ? db.prepare(`SELECT * FROM projects WHERE id=?`).get(chosen.projectId) as Record<string, unknown> | undefined : undefined;
    const project = projectRow ? mapProject(projectRow) : null;
    if (chosen.projectId) this.addProjectEvent(chosen.projectId, 'task_claimed', chosen.role, `تسک «${chosen.title}» توسط ${worker.name} دریافت شد`, { taskId: chosen.id, workerId, workerName: worker.name }, `worker:${workerId}`);
    bus.emit('network:task', { action: 'claimed', id: chosen.id, workerId, role: chosen.role, projectId: chosen.projectId });
    return { ok: true, task: { ...this.getTask(chosen.id), project }, leaseUntil: lease, serverTime: ts, capacity: cap };
  }

  updateTaskProgress(workerId: string, suppliedToken: string, taskId: string, payload: Record<string, unknown>) {
    this.authenticateWorker(workerId, suppliedToken);
    const row = getDb().prepare(`SELECT * FROM network_tasks WHERE id=?`).get(taskId) as Record<string, unknown> | undefined;
    if (!row) throw Object.assign(new Error('Task not found'), { statusCode: 404 });
    if (String(row.worker_id) !== workerId) throw Object.assign(new Error('Task belongs to another worker'), { statusCode: 403 });
    const status = String(row.status);
    if (!['claimed', 'running'].includes(status)) throw Object.assign(new Error('Task is not active'), { statusCode: 409 });
    const ts = now();
    const progress = clamp(Math.floor(Number(payload.progress ?? row.progress ?? 0)), 0, 100);
    const note = String(payload.message || payload.stage || '').slice(0, 240);
    getDb().prepare(`UPDATE network_tasks SET progress=?, lease_until=?, updated_at=? WHERE id=?`).run(progress, ts + this.leaseMs(), ts, taskId);
    getDb().prepare(`UPDATE workers SET last_heartbeat=?, updated_at=? WHERE id=?`).run(ts, ts, workerId);
    if (note && String(row.project_id || '')) {
      const last = getDb().prepare(`SELECT ts,message FROM project_events WHERE project_id=? ORDER BY id DESC LIMIT 1`).get(String(row.project_id)) as { ts: number; message: string } | undefined;
      if (!last || last.message !== note || ts - Number(last.ts) > 15_000) {
        this.addProjectEvent(String(row.project_id), 'progress', String(row.role), note, { taskId, progress }, `worker:${workerId}`);
      }
    }
    return { ok: true, progress, leaseUntil: ts + this.leaseMs() };
  }

  completeTask(workerId: string, suppliedToken: string, taskId: string, payload: Record<string, unknown>) {
    this.authenticateWorker(workerId, suppliedToken);
    const row = getDb().prepare(`SELECT * FROM network_tasks WHERE id=?`).get(taskId) as Record<string, unknown> | undefined;
    if (!row) throw Object.assign(new Error('Task not found'), { statusCode: 404 });
    if (String(row.worker_id) !== workerId) throw Object.assign(new Error('Task belongs to another worker'), { statusCode: 403 });
    if (!['claimed', 'running'].includes(String(row.status))) throw Object.assign(new Error('Task is not active'), { statusCode: 409 });
    const task = mapTask(row);
    const ok = payload.ok !== false;
    if (!ok) return this.failTaskInternal(task, workerId, String(payload.error || payload.message || 'Worker reported failure'), payload.result);
    const ts = now();
    const result = (payload.result && typeof payload.result === 'object') ? payload.result as Record<string, unknown> : payload;
    const db = getDb();
    db.transaction(() => {
      db.prepare(`UPDATE network_tasks SET status='done', progress=100, result_json=?, error='', finished_at=?, updated_at=?, lease_until=NULL WHERE id=?`).run(jsonText(result), ts, ts, taskId);
    });
    this.applyTaskResult(task, result, workerId);
    if (task.projectId) this.addProjectEvent(task.projectId, 'task_done', task.role, `تسک «${task.title}» کامل شد`, { taskId, workerId }, `worker:${workerId}`);
    this.refreshWorkerStatus(workerId);
    bus.emit('network:task', { action: 'done', id: taskId, workerId, role: task.role, projectId: task.projectId });
    return { ok: true, task: this.getTask(taskId) };
  }

  failTask(workerId: string, suppliedToken: string, taskId: string, payload: Record<string, unknown>) {
    this.authenticateWorker(workerId, suppliedToken);
    const row = getDb().prepare(`SELECT * FROM network_tasks WHERE id=?`).get(taskId) as Record<string, unknown> | undefined;
    if (!row) throw Object.assign(new Error('Task not found'), { statusCode: 404 });
    if (String(row.worker_id) !== workerId) throw Object.assign(new Error('Task belongs to another worker'), { statusCode: 403 });
    const task = mapTask(row);
    return this.failTaskInternal(task, workerId, String(payload.error || payload.message || 'Worker reported failure'), payload.result);
  }

  private failTaskInternal(task: ReturnType<typeof mapTask>, workerId: string, error: string, result?: unknown) {
    const db = getDb();
    const ts = now();
    const retry = task.attempts < task.maxAttempts;
    db.transaction(() => {
      if (retry) {
        db.prepare(`UPDATE network_tasks SET status='queued', worker_id='', lease_until=NULL, claimed_at=NULL, started_at=NULL, progress=0, error=?, updated_at=? WHERE id=?`).run(error.slice(0, 1000), ts, task.id);
      } else {
        db.prepare(`UPDATE network_tasks SET status='failed', error=?, result_json=?, finished_at=?, updated_at=?, lease_until=NULL WHERE id=?`).run(error.slice(0, 1000), jsonText(result || {}), ts, ts, task.id);
      }
    });
    if (task.projectId) {
      this.addProjectEvent(task.projectId, retry ? 'task_retry' : 'task_failed', task.role, retry ? `تسک ناموفق بود و برای تلاش مجدد در صف قرار گرفت: ${error}` : `تسک ناموفق شد: ${error}`, { taskId: task.id, workerId, retry }, `worker:${workerId}`);
      if (!retry && ['android_development', 'qa_testing'].includes(task.role)) {
        this.upsertProject({ id: task.projectId, status: 'needs_repair', stage: 'repair', metadata: { lastError: error } });
      }
    }
    this.refreshWorkerStatus(workerId, error);
    bus.emit('network:task', { action: retry ? 'retry' : 'failed', id: task.id, workerId, role: task.role, projectId: task.projectId });
    return { ok: true, retry, task: this.getTask(task.id) };
  }

  private refreshWorkerStatus(workerId: string, error = ''): void {
    const db = getDb();
    const active = Number((db.prepare(`SELECT COUNT(*) AS c FROM network_tasks WHERE worker_id=? AND status IN ('claimed','running')`).get(workerId) as { c: number }).c);
    const worker = db.prepare(`SELECT * FROM workers WHERE id=?`).get(workerId) as Record<string, unknown> | undefined;
    if (!worker || worker.revoked_at != null) return;
    db.prepare(`UPDATE workers SET status=?, error=?, updated_at=? WHERE id=?`).run(active > 0 ? 'busy' : 'online', error.slice(0, 400), now(), workerId);
  }

  private applyTaskResult(task: ReturnType<typeof mapTask>, result: Record<string, unknown>, workerId: string): void {
    if (!task.projectId) return;
    const db = getDb();
    const projectRow = db.prepare(`SELECT * FROM projects WHERE id=?`).get(task.projectId) as Record<string, unknown> | undefined;
    const project = projectRow ? mapProject(projectRow) : null;
    if (!project) return;
    const worker = this.getWorker(workerId);
    const workerName = worker?.name || workerId;
    const nodeId = `worker:${workerId}`;
    const data = (result.data && typeof result.data === 'object') ? result.data as Record<string, unknown> : result;

    if (task.role === 'idea_validation') {
      const pricing = decidePricingSafe({ ...data, appName: project.appName || data.improvedName, category: data.category || project.plan.category, score: project.score });
      this.upsertProject({
        id: project.id,
        appName: String(data.improvedName || data.appName || project.appName || ''),
        title: String(data.improvedName || data.appName || project.title || ''),
        improvedIdea: String(data.improvedIdea || data.solution || project.improvedIdea),
        targetAudience: String(data.targetAudience || project.targetAudience),
        features: Array.isArray(data.features) ? data.features : project.features,
        design: { ...project.design, ...(data.design && typeof data.design === 'object' ? data.design : {}) },
        monetization: { ...project.monetization, ...(data.monetization && typeof data.monetization === 'object' ? data.monetization : {}) },
        pricing,
        status: 'validated', stage: 'validated', workers: [workerId],
        metadata: { validation: data, validatedBy: workerName },
      }, { nodeId, eventMessage: `ایده توسط ${workerName} اعتبارسنجی و بهبود داده شد` });
      this.createTask({ projectId: project.id, role: 'product_planning', title: `برنامه‌ریزی محصول: ${project.appName || project.title}`, priority: 70, idempotencyKey: `planning:${project.id}`, source: nodeId, payload: { projectId: project.id } });
      return;
    }
    if (task.role === 'product_planning') {
      const plan = (data.plan && typeof data.plan === 'object') ? data.plan as Record<string, unknown> : data;
      const pricing = pricingFromPlan(plan, project.score, { appName: project.appName });
      this.upsertProject({
        id: project.id, appName: String(plan.appName || project.appName || project.title || ''), title: String(plan.appName || project.title || ''),
        packageName: String(plan.packageName || project.packageName || ''),
        improvedIdea: String(plan.solution || project.improvedIdea), problem: String(plan.problem || project.problem), solution: String(plan.solution || project.solution),
        targetAudience: String(plan.targetAudience || project.targetAudience),
        features: Array.isArray(plan.mvpFeatures) ? plan.mvpFeatures as unknown[] : (Array.isArray(plan.coreFeatures) ? plan.coreFeatures as unknown[] : project.features),
        design: { themeId: plan.themeId || '', palette: plan.palette || [], designDNA: plan.designDNA || {}, designDirection: plan.designDirection || '' },
        plan, pricing, monetization: { ...project.monetization, strategy: pricing.strategy, adSupported: pricing.adSupported },
        status: 'planned', stage: 'planned', workers: [workerId],
      }, { nodeId, eventMessage: `برنامهٔ محصول و هویت طراحی توسط ${workerName} آماده شد` });
      this.createTask({ projectId: project.id, role: 'android_development', title: `ساخت اپ اندروید: ${String(plan.appName || project.appName || project.title)}`, priority: 80, idempotencyKey: `development:${project.id}:${Date.now().toString(36)}`, source: nodeId, payload: { projectId: project.id, plan } });
      return;
    }
    if (task.role === 'android_development') {
      const qaStatus = String((data.qa as Record<string, unknown> | undefined)?.status || (data.qaPassed ? 'passed' : data.qaPassed === false ? 'failed' : 'pending'));
      this.upsertProject({
        id: project.id, appName: String(data.appName || project.appName), title: String(data.appName || project.title),
        packageName: String(data.packageName || project.packageName),
        workspaceRef: String(data.workspacePath || project.workspaceRef || ''),
        artifactRefs: Array.isArray(data.artifactRefs) ? data.artifactRefs as unknown[] : project.artifactRefs,
        screenshots: Array.isArray(data.screenshots) ? data.screenshots as unknown[] : project.screenshots,
        qa: data.qa && typeof data.qa === 'object' ? data.qa as Record<string, unknown> : project.qa,
        store: data.store && typeof data.store === 'object' ? data.store as Record<string, unknown> : project.store,
        plan: data.plan && typeof data.plan === 'object' ? { ...project.plan, ...(data.plan as Record<string, unknown>) } : project.plan,
        status: qaStatus === 'failed' ? 'needs_repair' : 'qa_passed', stage: qaStatus === 'failed' ? 'repair' : 'ready_for_store',
        workers: [workerId], metadata: { build: data, builtBy: workerName },
      }, { nodeId, eventMessage: `اپ توسط ${workerName} ساخته و تست شد (QA: ${qaStatus})` });
      this.createTask({ projectId: project.id, role: 'monetization_setup', title: `تنظیم درآمد و قیمت‌گذاری: ${project.appName}`, priority: 60, idempotencyKey: `monetization:${project.id}`, source: nodeId, payload: { projectId: project.id } });
      return;
    }
    if (task.role === 'monetization_setup') {
      const pricing = data.pricing && typeof data.pricing === 'object' ? data.pricing as Record<string, unknown> : pricingFromPlan(project.plan, project.score, { appName: project.appName });
      this.upsertProject({ id: project.id, pricing, monetization: { ...project.monetization, ...(data.monetization && typeof data.monetization === 'object' ? data.monetization as Record<string, unknown> : {}), strategy: pricing.strategy, adSupported: pricing.adSupported }, status: 'ready_for_publish', stage: 'ready_for_publish', workers: [workerId] }, { nodeId, eventMessage: `طرح درآمد و قیمت‌گذاری توسط ${workerName} نهایی شد` });
      return;
    }
    if (task.role === 'store_publishing') {
      const status = String(data.status || 'submitted');
      const map: Record<string, string> = { submitted: 'under_review', under_review: 'under_review', published: 'published', approved: 'approved', rejected: 'rejected', failed: 'needs_repair', needs_repair: 'needs_repair' };
      this.upsertProject({ id: project.id, myket: { ...project.myket, ...(data.myket && typeof data.myket === 'object' ? data.myket as Record<string, unknown> : {}), status, updatedAt: now() }, status: map[status] || project.status, stage: status, workers: [workerId] }, { nodeId, eventMessage: `وضعیت انتشار مایکت: ${status}` });
      return;
    }
    if (task.role === 'qa_testing' || task.role === 'screenshot_generation' || task.role === 'ui_ux_design' || task.role === 'content_generation' || task.role === 'market_research' || task.role === 'idea_discovery' || task.role === 'maintenance') {
      if (task.role === 'qa_testing') {
        this.addQaReport({ projectId: project.id, buildId: project.buildId, workerId, status: String(data.status || 'passed'), summary: String(data.summary || ''), checks: Array.isArray(data.checks) ? data.checks as unknown[] : [], screenshots: project.screenshots });
      } else if (task.role === 'market_research' || task.role === 'idea_discovery') {
        this.importRemoteResearchResult(task, data, workerId, workerName);
      }
      this.upsertProject({
        id: project.id,
        screenshots: Array.isArray(data.screenshots) ? data.screenshots as unknown[] : project.screenshots,
        design: data.design && typeof data.design === 'object' ? { ...project.design, ...(data.design as Record<string, unknown>) } : project.design,
        metadata: { [task.role]: data },
        workers: [workerId],
      }, { nodeId, eventMessage: `تسک ${task.role} توسط ${workerName} تکمیل شد` });
    }
  }

  private importRemoteResearchResult(task: ReturnType<typeof mapTask>, data: Record<string, unknown>, workerId: string, workerName: string): void {
    const candidates = Array.isArray(data.candidates) ? data.candidates as Array<Record<string, unknown>> : [];
    if (!candidates.length) return;
    const db = getDb();
    const ts = now();
    const sessionId = String(data.sessionId || `ses_net_${workerId}_${ts.toString(36)}`);
    db.prepare(`INSERT INTO research_sessions(id,title,query,status,phase,phase_index,options_json,counters_json,summary,created_at,updated_at,source_node_id)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`)
      .run(sessionId, String(data.title || `پژوهش توزیع‌شده توسط ${workerName}`).slice(0, 200), String(data.query || ''), 'completed', 'completed', 0, '{}', jsonText({ candidates: candidates.length }), String(data.summary || '').slice(0, 2000), ts, ts, `worker:${workerId}`);
    for (const cand of candidates) {
      const id = String(cand.id || newId('cand'));
      const title = String(cand.title || cand.name || '').trim();
      if (!title) continue;
      db.prepare(`INSERT INTO candidates(id,session_id,title,normalized,concept,problem,target_users,solution,gaps,differentiators,complexity,monetization_json,score_json,total_score,confidence,evidence_json,status,created_at,updated_at,source_node_id)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET title=excluded.title, concept=excluded.concept, problem=excluded.problem, total_score=MAX(candidates.total_score, excluded.total_score), updated_at=excluded.updated_at`)
        .run(id, sessionId, title.slice(0, 200), title.toLowerCase(), String(cand.concept || ''), String(cand.problem || ''), String(cand.targetUsers || cand.targetAudience || ''), String(cand.solution || ''), String(cand.gaps || ''), String(cand.differentiators || ''), String(cand.complexity || 'MEDIUM'), jsonText(cand.monetization || {}), jsonText(cand.score || {}), clamp(Number(cand.totalScore ?? cand.score ?? 60), 0, 100), String(cand.confidence || 'medium'), jsonText(cand.evidence || []), String(cand.status || 'new'), ts, ts, `worker:${workerId}`);
    }
    if (task.projectId) this.addProjectEvent(task.projectId, 'research_imported', 'research', `${candidates.length} ایده از پژوهش ${workerName} به حافظهٔ مرکزی اضافه شد`, { sessionId }, `worker:${workerId}`);
  }

  private recoverWorkerTasks(workerId: string, reason: string): number {
    const rows = getDb().prepare(`SELECT * FROM network_tasks WHERE worker_id=? AND status IN ('claimed','running')`).all(workerId) as Array<Record<string, unknown>>;
    let recovered = 0;
    for (const row of rows) {
      const task = mapTask(row);
      const retry = task.attempts < task.maxAttempts;
      const ts = now();
      getDb().prepare(`UPDATE network_tasks SET status=?, worker_id='', lease_until=NULL, claimed_at=NULL, error=?, updated_at=? WHERE id=?`).run(retry ? 'queued' : 'failed', reason, ts, task.id);
      if (!retry) getDb().prepare(`UPDATE network_tasks SET finished_at=? WHERE id=?`).run(ts, task.id);
      if (task.projectId) this.addProjectEvent(task.projectId, retry ? 'task_reassigned' : 'task_failed', task.role, retry ? `تسک پس از قطع Worker آزاد و برای Worker دیگر در صف قرار گرفت` : `تسک ناموفق شد: ${reason}`, { taskId: task.id, workerId, retry }, 'central');
      recovered++;
    }
    return recovered;
  }

  private async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const db = getDb();
      const ts = now();
      const timeout = this.timeoutMs();
      // 1) Mark stale workers offline (keep record visible).
      const stale = db.prepare(`SELECT id FROM workers WHERE revoked_at IS NULL AND status <> 'offline' AND (last_heartbeat IS NULL OR last_heartbeat < ?)`).all(ts - timeout) as Array<{ id: string }>;
      for (const w of stale) {
        const recovered = this.recoverWorkerTasks(w.id, 'Worker heartbeat timed out');
        db.prepare(`UPDATE workers SET status='offline', updated_at=? WHERE id=?`).run(ts, w.id);
        if (recovered > 0) {
          audit('scheduler', 'network.worker_offline_recovery', `${w.id} · recovered=${recovered}`);
          bus.emit('worker:offline', { id: w.id, recovered });
        }
      }
      // 2) Recover expired leases atomically.
      const expired = db.prepare(`SELECT * FROM network_tasks WHERE status IN ('claimed','running') AND lease_until IS NOT NULL AND lease_until < ?`).all(ts) as Array<Record<string, unknown>>;
      for (const row of expired) {
        const task = mapTask(row);
        const retry = task.attempts < task.maxAttempts;
        const error = 'Task lease expired; reassigned to scheduler';
        db.prepare(`UPDATE network_tasks SET status=?, worker_id='', lease_until=NULL, claimed_at=NULL, error=?, updated_at=? WHERE id=?`).run(retry ? 'queued' : 'failed', error, ts, task.id);
        if (!retry) db.prepare(`UPDATE network_tasks SET finished_at=? WHERE id=?`).run(ts, task.id);
        if (task.workerId) this.refreshWorkerStatus(task.workerId, error);
        if (task.projectId) this.addProjectEvent(task.projectId, 'task_lease_expired', task.role, retry ? 'مهلت اجرای تسک تمام شد و دوباره در صف قرار گرفت' : 'تسک به دلیل اتمام مهلت ناموفق شد', { taskId: task.id, retry }, 'central');
        bus.emit('network:task', { action: 'lease_expired', id: task.id, role: task.role, projectId: task.projectId });
      }
      // 3) Autonomous backlog generation when workers are online.
      if (this.configStore.get().app.paused !== true) this.scheduleBacklog();
    } catch (err) {
      logger.debug('network scheduler tick failed', { error: (err as Error).message });
    } finally {
      this.ticking = false;
    }
  }

  /** Creates next-stage tasks for projects and new research when online workers have idle capacity. */
  scheduleBacklog(): { created: number } {
    const cfg = this.configStore.get() as unknown as { distributed?: { enabled?: boolean; autoSchedule?: boolean }; autopilot?: { minScore?: number; autoResearch?: boolean; autoApprove?: boolean } };
    if (cfg.distributed?.enabled === false || cfg.distributed?.autoSchedule === false) return { created: 0 };
    const workers = this.onlineWorkers().filter(w => w.status === 'online' || w.status === 'busy');
    if (!workers.length) return { created: 0 };
    const db = getDb();
    const ts = now();
    let created = 0;
    const queuedForProject = (projectId: string, role?: string) => Boolean(db.prepare(`SELECT 1 FROM network_tasks WHERE project_id=? AND status IN ('queued','claimed','running') ${role ? 'AND role=?' : ''} LIMIT 1`).get(...(role ? [projectId, role] : [projectId])));
    // Next steps for existing network-managed projects.
    const activeProjects = db.prepare(`SELECT * FROM projects WHERE source_node_id <> 'central' AND status IN ('idea','validated','planned','needs_repair') ORDER BY updated_at DESC LIMIT 20`).all() as Array<Record<string, unknown>>;
    for (const row of activeProjects) {
      const project = mapProject(row);
      if (project.status === 'idea' && !queuedForProject(project.id, 'idea_validation')) {
        const res = this.createTask({ projectId: project.id, role: 'idea_validation', title: `اعتبارسنجی ایده: ${project.title}`, priority: 65, idempotencyKey: `validation:${project.id}`, source: 'scheduler', prompt: buildValidationPrompt(project) });
        if (res.created) created++;
      } else if (project.status === 'validated' && !queuedForProject(project.id, 'product_planning')) {
        const res = this.createTask({ projectId: project.id, role: 'product_planning', title: `برنامه‌ریزی محصول: ${project.appName || project.title}`, priority: 70, idempotencyKey: `planning:${project.id}`, source: 'scheduler', prompt: buildPlanningPrompt(project) });
        if (res.created) created++;
      } else if (project.status === 'planned' && !queuedForProject(project.id, 'android_development')) {
        const res = this.createTask({ projectId: project.id, role: 'android_development', title: `ساخت اپ اندروید: ${project.appName || project.title}`, priority: 80, idempotencyKey: `development:${project.id}:v${project.version}`, source: 'scheduler', prompt: buildDevelopmentPrompt(project), payload: { projectId: project.id, plan: project.plan } });
        if (res.created) created++;
      } else if (project.status === 'needs_repair' && !queuedForProject(project.id, 'android_development') && !queuedForProject(project.id, 'qa_testing')) {
        const repairAttempts = Number((db.prepare(`SELECT COUNT(*) AS c FROM network_tasks WHERE project_id=? AND role='android_development' AND status='failed'`).get(project.id) as { c: number }).c || 0);
        if (repairAttempts < 3) {
          const res = this.createTask({ projectId: project.id, role: 'android_development', title: `تعمیر خودکار اپ: ${project.appName || project.title}`, priority: 85, idempotencyKey: `repair:${project.id}:${repairAttempts + 1}`, source: 'scheduler', prompt: buildDevelopmentPrompt(project, true), payload: { projectId: project.id, plan: project.plan, repair: true } });
          if (res.created) created++;
        }
      }
    }
    // Feed new ideas from research into network-managed projects when workers are available.
    const minScore = Number(cfg.autopilot?.minScore ?? 50);
    const staleCandidates = db.prepare(`SELECT c.* FROM candidates c
      WHERE c.total_score >= ? AND c.status IN ('approved','new')
        AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.candidate_id=c.id)
        AND NOT EXISTS (SELECT 1 FROM builds b WHERE b.candidate_id=c.id AND b.status IN ('queued','planning','scaffolding','coding','building','completed'))
      ORDER BY c.total_score DESC, c.created_at DESC LIMIT 8`).all(minScore) as Array<Record<string, unknown>>;
    const onlineDev = workers.filter(w => w.roles.includes('android_development') || w.roles.length === 0).length;
    const demand = Math.max(1, onlineDev * 2);
    const activeNetworkProjects = Number((db.prepare(`SELECT COUNT(*) AS c FROM projects WHERE source_node_id <> 'central' AND status NOT IN ('published','rejected','cancelled')`).get() as { c: number }).c || 0);
    if (activeNetworkProjects < demand) {
      for (const cand of staleCandidates.slice(0, Math.max(0, demand - activeNetworkProjects))) {
        const title = String(cand.title || '').trim();
        if (!title) continue;
        const project = this.upsertProject({
          id: `prj_${String(cand.id).replace(/^cand_/, '')}`,
          candidateId: String(cand.id),
          title, appName: conciseTitle(title),
          status: 'idea', stage: 'discovered',
          sourceNodeId: 'network',
          originalIdea: [cand.concept, cand.problem].filter(Boolean).join(' — ').slice(0, 2000),
          improvedIdea: String(cand.solution || ''),
          problem: String(cand.problem || ''),
          solution: String(cand.solution || ''),
          targetAudience: String(cand.target_users || ''),
          features: [],
          score: Number(cand.total_score || 0),
          metadata: { candidateTitle: title, candidateStatus: String(cand.status || ''), fromResearchSession: String(cand.session_id || '') },
        }, { nodeId: 'central', eventMessage: 'ایده از پژوهش مرکزی برای پردازش توزیع‌شده انتخاب شد' });
        db.prepare(`UPDATE candidates SET status='approved', updated_at=? WHERE id=?`).run(ts, String(cand.id));
        const res = this.createTask({ projectId: project.id, role: 'idea_validation', title: `اعتبارسنجی ایده: ${title}`, priority: 65, idempotencyKey: `validation:${project.id}`, source: 'scheduler', prompt: buildValidationPrompt(project) });
        if (res.created) created++;
      }
    }
    // Keep research flowing through online worker capacity (light sessions).
    const autoResearch = cfg.autopilot?.autoResearch !== false;
    if (autoResearch && ts - this.lastResearchEnqueue > 30_000 && workers.some(w => w.roles.includes('market_research') || w.roles.length === 0)) {
      const activeResearch = Number((db.prepare(`SELECT COUNT(*) AS c FROM network_tasks WHERE role IN ('market_research','idea_discovery') AND status IN ('queued','running','claimed')`).get() as { c: number }).c || 0);
      const lightSlots = workers.reduce((sum, w) => sum + Math.max(1, Number((w.capacity as Record<string, unknown>).maxOpenCode || 1)), 0);
      if (activeResearch < Math.min(3, lightSlots)) {
        const key = `research:${Math.floor(ts / 3_600_000)}:${activeResearch}`;
        const res = this.createTask({
          role: 'market_research', title: 'پژوهش بازار و کشف ایده‌های تازه', priority: 40, idempotencyKey: key, source: 'scheduler',
          prompt: buildResearchPrompt(Number(cfg.autopilot?.minScore ?? 50)),
        });
        if (res.created) { created++; this.lastResearchEnqueue = ts; }
      }
    }
    return { created };
  }

  // ---------- sync & activity ----------

  syncFromWorker(workerId: string, suppliedToken: string, payload: Record<string, unknown>) {
    this.authenticateWorker(workerId, suppliedToken);
    const db = getDb();
    const ts = now();
    let sessions = 0, candidates = 0, projects = 0, qaReports = 0;
    const nodeId = `worker:${workerId}`;
    if (Array.isArray(payload.sessions)) {
      for (const raw of payload.sessions.slice(0, 200) as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        if (!id) continue;
        db.prepare(`INSERT INTO research_sessions(id,title,query,status,phase,phase_index,options_json,counters_json,summary,created_at,updated_at,source_node_id,started_at,finished_at)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET title=excluded.title,status=excluded.status,phase=excluded.phase,summary=excluded.summary,counters_json=excluded.counters_json,updated_at=excluded.updated_at,source_node_id=excluded.source_node_id`)
          .run(id, String(raw.title || 'Research').slice(0, 200), String(raw.query || ''), String(raw.status || 'completed'), String(raw.phase || 'completed'), 0, jsonText(raw.options || {}), jsonText(raw.counters || {}), String(raw.summary || '').slice(0, 4000), Number(raw.createdAt || ts), Number(raw.updatedAt || ts), nodeId, raw.startedAt ? Number(raw.startedAt) : null, raw.finishedAt ? Number(raw.finishedAt) : null);
        sessions++;
      }
    }
    if (Array.isArray(payload.candidates)) {
      for (const raw of payload.candidates.slice(0, 500) as Array<Record<string, unknown>>) {
        const id = String(raw.id || '').trim();
        const title = String(raw.title || '').trim();
        if (!id || !title) continue;
        let sessionId = String(raw.sessionId || raw.session_id || '').trim();
        if (!sessionId) { sessionId = `ses_sync_${workerId}`; db.prepare(`INSERT INTO research_sessions(id,title,query,status,phase,phase_index,options_json,counters_json,summary,created_at,updated_at,source_node_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`).run(sessionId, 'Synced research', '', 'completed', 'completed', 0, '{}', '{}', '', ts, ts, nodeId); }
        const exists = db.prepare(`SELECT id FROM research_sessions WHERE id=?`).get(sessionId);
        if (!exists) db.prepare(`INSERT INTO research_sessions(id,title,query,status,phase,phase_index,options_json,counters_json,summary,created_at,updated_at,source_node_id) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(sessionId, 'Synced research', '', 'completed', 'completed', 0, '{}', '{}', '', ts, ts, nodeId);
        db.prepare(`INSERT INTO candidates(id,session_id,title,normalized,concept,problem,target_users,solution,gaps,differentiators,complexity,monetization_json,score_json,total_score,confidence,evidence_json,status,created_at,updated_at,source_node_id)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(id) DO UPDATE SET title=excluded.title, concept=excluded.concept, problem=excluded.problem, target_users=excluded.target_users, solution=excluded.solution, gaps=excluded.gaps, differentiators=excluded.differentiators, complexity=excluded.complexity, monetization_json=excluded.monetization_json, score_json=excluded.score_json, total_score=excluded.total_score, confidence=excluded.confidence, evidence_json=excluded.evidence_json, status=excluded.status, updated_at=excluded.updated_at, source_node_id=excluded.source_node_id`)
          .run(id, sessionId, title.slice(0, 200), String(raw.normalized || title.toLowerCase()).slice(0, 200), String(raw.concept || ''), String(raw.problem || ''), String(raw.targetUsers || raw.target_users || ''), String(raw.solution || ''), String(raw.gaps || ''), String(raw.differentiators || ''), String(raw.complexity || 'MEDIUM'), jsonText(raw.monetization || {}), jsonText(raw.score || {}), clamp(Number(raw.totalScore ?? raw.total_score ?? 0), 0, 100), String(raw.confidence || 'medium'), jsonText(raw.evidence || []), String(raw.status || 'new'), Number(raw.createdAt || ts), Number(raw.updatedAt || ts), nodeId);
        candidates++;
      }
    }
    if (Array.isArray(payload.projects)) {
      for (const raw of payload.projects.slice(0, 200) as Array<Record<string, unknown>>) {
        const existingId = raw.id ? db.prepare(`SELECT id FROM projects WHERE id=?`).get(String(raw.id)) : null;
        const existingPkg = raw.packageName ? db.prepare(`SELECT id FROM projects WHERE package_name=?`).get(String(raw.packageName)) : null;
        const id = String((existingId as { id?: string } | undefined)?.id || (existingPkg as { id?: string } | undefined)?.id || raw.id || newId('prj'));
        this.upsertProject({ ...raw, id }, { nodeId, eventMessage: `اطلاعات پروژه از ${nodeId} همگام‌سازی شد` });
        projects++;
      }
    }
    if (Array.isArray(payload.qaReports)) {
      for (const raw of payload.qaReports.slice(0, 100) as Array<Record<string, unknown>>) {
        this.addQaReport({ projectId: String(raw.projectId || ''), buildId: String(raw.buildId || ''), workerId, status: String(raw.status || 'pending'), summary: String(raw.summary || ''), checks: Array.isArray(raw.checks) ? raw.checks as unknown[] : [], screenshots: Array.isArray(raw.screenshots) ? raw.screenshots as unknown[] : [] });
        qaReports++;
      }
    }
    const total = sessions + candidates + projects + qaReports;
    db.prepare(`INSERT INTO sync_log(worker_id,direction,entity,count,ts,detail) VALUES(?,?,?,?,?,?)`).run(workerId, 'in', 'batch', total, ts, jsonText({ sessions, candidates, projects, qaReports }));
    return { ok: true, accepted: { sessions, candidates, projects, qaReports }, total, serverTime: ts };
  }

  listActivity(limit = 60) {
    const lim = clamp(Number(limit || 60), 1, 300);
    const events = getDb().prepare(`SELECT e.id, e.ts, e.type, e.stage, e.message, e.node_id, e.project_id, p.app_name AS project_name
      FROM project_events e LEFT JOIN projects p ON p.id=e.project_id ORDER BY e.id DESC LIMIT ?`).all(lim) as Array<Record<string, unknown>>;
    const audits = getDb().prepare(`SELECT id, ts, actor, action, detail, severity FROM audit_log ORDER BY id DESC LIMIT ?`).all(lim) as Array<Record<string, unknown>>;
    const items: Array<Record<string, unknown>> = [];
    for (const e of events) items.push({ id: `ev_${e.id}`, ts: Number(e.ts), kind: 'project', type: String(e.type), title: String(e.message || ''), detail: String(e.stage || ''), projectId: String(e.project_id || ''), projectName: String(e.project_name || ''), nodeId: String(e.node_id || 'central'), severity: String(e.type).includes('fail') ? 'error' : 'info' });
    for (const a of audits.slice(0, Math.ceil(lim / 3))) {
      const action = String(a.action || '');
      if (!/network|myket|arion|build|autopilot|system|telegram/i.test(action)) continue;
      items.push({ id: `aud_${a.id}`, ts: Number(a.ts), kind: 'audit', type: action, title: action, detail: String(a.detail || '').slice(0, 300), projectId: '', projectName: '', nodeId: String(a.actor || 'system'), severity: String(a.severity || 'info') });
    }
    return items.sort((a, b) => Number(b.ts) - Number(a.ts)).slice(0, lim);
  }

  projectStats() {
    const db = getDb();
    const rows = db.prepare(`SELECT status, COUNT(*) AS c FROM projects GROUP BY status`).all() as Array<{ status: string; c: number }>;
    const byStatus: Record<string, number> = {};
    for (const r of rows) byStatus[r.status] = Number(r.c);
    const total = Object.values(byStatus).reduce((a, b) => a + b, 0);
    const apps = Number((db.prepare(`SELECT COUNT(*) AS c FROM projects WHERE package_name <> '' OR app_name <> ''`).get() as { c: number }).c || 0);
    const published = (byStatus.published || 0) + (byStatus.approved || 0);
    const developing = total - published - (byStatus.rejected || 0) - (byStatus.cancelled || 0) - (byStatus.failed || 0);
    const underReview = (byStatus.under_review || 0) + (byStatus.submitted || 0);
    const totalIdeas = Number((db.prepare(`SELECT COUNT(*) AS c FROM candidates`).get() as { c: number }).c || 0);
    const activeResearch = Number((db.prepare(`SELECT COUNT(*) AS c FROM network_tasks WHERE role IN ('market_research','idea_discovery','idea_validation') AND status IN ('queued','claimed','running')`).get() as { c: number }).c || 0);
    const prices = db.prepare(`SELECT pricing_json FROM projects`).all() as Array<{ pricing_json: string }>;
    let revenuePotential = 0;
    let priced = 0;
    for (const r of prices) {
      const pr = parseJson<Record<string, unknown>>(r.pricing_json, {});
      if (Number(pr.priceToman) > 0) { revenuePotential += Number(pr.priceToman); priced++; }
    }
    return {
      total, apps, developing, published, underReview, totalIdeas, activeResearch,
      byStatus, priced, avgPriceToman: priced ? Math.round(revenuePotential / priced) : 0, revenuePotentialToman: revenuePotential,
      needsRepair: byStatus.needs_repair || 0,
      failedPublications: Number((db.prepare(`SELECT COUNT(*) AS c FROM projects WHERE status IN ('needs_repair','rejected') AND (myket_json LIKE '%fail%' OR myket_json LIKE '%reject%')`).get() as { c: number }).c || 0),
    };
  }

  workerStats() {
    const workers = this.listWorkers();
    const online = workers.filter(w => w.online && w.status !== 'revoked');
    let totalRam = 0, availRam = 0, cpuSum = 0, cpuCount = 0, opencodeRss = 0, activeTasks = 0, maxOpenCode = 0, capacityAgents = 0;
    for (const w of workers) {
      const hw = w.hardware as Record<string, unknown>;
      const tel = w.telemetry as Record<string, unknown>;
      const cap = w.capacity as Record<string, unknown>;
      totalRam += Number(hw.totalMemMb || tel.totalMemMb || 0);
      if (w.online) {
        availRam += Number(tel.availableMemMb || 0);
        cpuSum += Number(tel.cpuPercent || 0); cpuCount++;
        opencodeRss += Number(tel.opencodeRssMb || 0);
        activeTasks += w.currentTasks.length;
        maxOpenCode += Number(cap.maxOpenCode || 0);
        capacityAgents += Number(cap.maxBuilds || 0);
      }
    }
    return {
      total: workers.length, online: online.length, offline: workers.filter(w => !w.online && w.status !== 'revoked').length,
      revoked: workers.filter(w => w.status === 'revoked').length,
      totalRamMb: totalRam, availableRamMb: availRam, avgCpuPercent: cpuCount ? Math.round(cpuSum / cpuCount) : 0,
      opencodeRssMb: opencodeRss, activeTasks, maxOpenCode, capacityAgents,
      ramUsagePercent: totalRam ? Math.round(((totalRam - availRam) / totalRam) * 100) : 0,
    };
  }

  overview() {
    const projects = this.projectStats();
    const workers = this.workerStats();
    const tasks = this.taskStats();
    const recentProjects = this.listProjects({ limit: 8 });
    const recentActivity = this.listActivity(20);
    return {
      projects, workers, tasks, recentProjects, recentActivity,
      pipeline: [
        { key: 'discovered', label: 'کشف ایده', count: (projects.byStatus.idea || 0) + (projects.byStatus.discovered || 0) },
        { key: 'validated', label: 'اعتبارسنجی', count: projects.byStatus.validated || 0 },
        { key: 'planned', label: 'برنامه‌ریزی', count: projects.byStatus.planned || 0 },
        { key: 'building', label: 'توسعه', count: projects.byStatus.building || 0 },
        { key: 'qa', label: 'کیفیت (QA)', count: projects.byStatus.qa_passed || 0 },
        { key: 'review', label: 'بررسی فروشگاه', count: projects.underReview },
        { key: 'published', label: 'منتشرشده', count: projects.published },
        { key: 'repair', label: 'نیاز به تعمیر', count: projects.needsRepair || 0 },
      ],
      system: detectSystemProfile(),
      generatedAt: now(),
    };
  }

  analytics() {
    const db = getDb();
    const projects = this.projectStats();
    const workers = this.workerStats();
    const tasks = this.taskStats();
    const timeline: Array<{ date: string; created: number; completed: number }> = [];
    for (let i = 13; i >= 0; i--) {
      const day = new Date(); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() - i);
      const start = day.getTime(); const end = start + 86_400_000;
      const date = day.toISOString().slice(0, 10);
      const created = Number((db.prepare(`SELECT COUNT(*) AS c FROM projects WHERE created_at >= ? AND created_at < ?`).get(start, end) as { c: number }).c || 0);
      const completed = Number((db.prepare(`SELECT COUNT(*) AS c FROM projects WHERE updated_at >= ? AND updated_at < ? AND status IN ('published','approved','qa_passed','under_review')`).get(start, end) as { c: number }).c || 0);
      timeline.push({ date, created, completed });
    }
    const categories = db.prepare(`SELECT json_extract(plan_json,'$.category') AS category, COUNT(*) AS c FROM projects GROUP BY category ORDER BY c DESC LIMIT 12`).all() as Array<{ category: string | null; c: number }>;
    const pricing = db.prepare(`SELECT json_extract(pricing_json,'$.priceToman') AS price, COUNT(*) AS c FROM projects WHERE price IS NOT NULL GROUP BY price ORDER BY price`).all() as Array<{ price: number | null; c: number }>;
    return {
      projects, workers, tasks,
      timeline,
      categories: categories.map(c => ({ category: c.category || 'other', count: Number(c.c) })),
      pricing: pricing.map(p => ({ price: Number(p.price || 0), count: Number(p.c) })),
      roleLoad: tasks.byRole,
      generatedAt: now(),
    };
  }
}

function decidePricingSafe(input: Record<string, unknown>) {
  const features = Array.isArray(input.features) ? input.features.map(String) : [];
  return pricingFromPlan({ appName: String(input.improvedName || input.appName || ''), category: String(input.category || 'utility'), mvpFeatures: features, solution: String(input.improvedIdea || ''), monetization: input.monetization }, Number(input.score || 55));
}

function conciseTitle(raw: string): string {
  let value = String(raw || '').replace(/["'“”]/g, '').replace(/\s+/g, ' ').trim();
  const head = value.split(/[:؛;–—|\-]/)[0].trim();
  if (head.length >= 2) value = head;
  const words = value.split(' ').filter(Boolean);
  if (words.length > 3) value = words.slice(0, 3).join(' ');
  if (value.length > 24) value = value.slice(0, 24).trim();
  return value || 'اپ تازه';
}

function buildValidationPrompt(project: ProjectRecord): string {
  return `You are a senior product strategist for a Persian Android app factory.
Evaluate and improve this app idea. Return ONLY valid JSON with keys:
improvedName (short memorable Persian name, max 24 chars), improvedIdea, targetAudience, features (array of 6-10 concrete features), differentiation, design (object with palette [2 hex], mood, designDirection, category), monetization (object with strategy, premiumFeatures), category.
Original title: ${project.title}
Idea: ${project.originalIdea}
Problem: ${project.problem}
Solution: ${project.solution}
Target audience: ${project.targetAudience}
Score: ${project.score}
Reject shallow/generic ideas; make it genuinely useful and distinct from existing store apps.`;
}

function buildPlanningPrompt(project: ProjectRecord): string {
  return `You are AppFactory's Product Planner. Turn this validated idea into a concise Android MVP specification.
Return ONLY valid JSON with keys:
appName (max 24 chars Persian), packageName (amiraligrr.appfactory.<lowercase_latin>), tagline, targetAudience, problem, solution,
designDirection, palette (2 hex colors that fit the category), themeId ("dark-glass" or "light"), category (one of game,utility,productivity,lifestyle,education,finance,health,social,entertainment,other),
designDNA {mood, motif (aurora|mesh|waves|dots|grid|orb|ribbon|constellation), cardStyle (glass|solid|outline), layout (simple|editorial|compact), cornerRadius (16-30)},
screens [{name,purpose}] (4-5 purposeful screens), mvpFeatures [8-12], coreFeatures [6-10], dataStorage, permissions [], monetization (object with strategy, premiumFeatures [3-5]),
acceptanceCriteria [6-10], buildPrompt (Persian detailed build instruction for Kotlin+Jetpack Compose, ARION SDK, RTL, real features, both ad slots, attribution in settings, <=1200 words).
App: ${project.appName || project.title}
Problem: ${project.problem}
Solution: ${project.improvedIdea || project.solution}
Audience: ${project.targetAudience}
Features: ${JSON.stringify(project.features)}
Design hints: ${JSON.stringify(project.design)}`;
}

function buildDevelopmentPrompt(project: ProjectRecord, repair = false): string {
  return `Build/complete this Android Kotlin + Jetpack Compose app inside the supplied template workspace using the template and OpenCode.
${repair ? 'This is an automatic repair pass: inspect existing code and fix build/QA issues while preserving all features and ARION integration. ' : ''}
Plan JSON:
${JSON.stringify(project.plan).slice(0, 18000)}
Rules:
- Persian RTL product, real working features, persisted data, no placeholder screens, no dead buttons.
- Use the existing template components (ThemeHeader, ThemeNavBar, ThemeActionHost, AppInfoHeader, ArionAccountCard, etc.) but give the app its own category-appropriate visual identity, colors, typography hierarchy and content from plan.designDNA/palette.
- Keep ARION initialization, OAuth redirect, analytics/events/records, cloud sync helper, maintenance notice, ArionAdSlot("home_native") and TapsellAdSlot("home_native"), AppIntro branding.
- In Settings/About include subtle attribution: «ساخته‌شده توسط خط تولید خودکار اپلیکیشن Amiraligrr» and official ARION branding.
- Never launch Android AVD emulators; never run Gradle yourself unless the worker tooling asks.
- Implement complete apps matching all plan features and acceptance criteria.`;
}

function buildResearchPrompt(minScore: number): string {
  return `You are AppFactory's autonomous market researcher and product scout.
Find 3-5 fresh, genuinely useful, differentiated Persian Android app ideas for the Iranian market (Myket/Cafe Bazaar), avoiding shallow clones and generic apps.
Focus on real user pain points, offline usefulness, clear target audience, realistic Kotlin/Compose implementation and fair monetization (premium IAP + ads).
Return ONLY a JSON object:
{"title":"research title","query":"summary","summary":"Persian summary","candidates":[{"id":"cand_<unique>","title":"short memorable name","concept":"...","problem":"...","targetUsers":"...","solution":"...","gaps":"...","differentiators":"...","complexity":"LOW|MEDIUM|HIGH","category":"utility|finance|health|education|travel|productivity|lifestyle|game|...","monetization":{"strategy":"freemium","priceToman":99000,"premiumFeatures":["..."]},"score":{"problem":0,"demand":0,"differentiation":0,"monetization":0,"feasibility":0},"totalScore":65-95,"confidence":"high|medium","evidence":[]}]}
Ideas must target score >= ${minScore}.`;
}
