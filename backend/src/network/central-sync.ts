import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { NetworkService } from './service.js';
import { getDb } from '../db/index.js';
import { logger } from '../lib/logger.js';
import { bus } from '../lib/bus.js';
import { now } from '../db/index.js';

export interface CentralSyncConfig {
  url: string;
  syncKey: string;
}

export interface CentralSyncStatus {
  configured: boolean;
  url: string;
  lastSyncAt: number | null;
  lastAttemptAt: number | null;
  lastError: string | null;
  lastCounts: Record<string, number> | null;
  syncing: boolean;
  intervalMs: number;
}

/**
 * Pushes local Node.js AppFactory results (projects, ideas, tasks, sessions,
 * events, QA) to a shared hosted dashboard (PHP/MySQL central node). Only small
 * metadata/history is transferred; source code, APKs and screenshots stay local.
 */
export class CentralSyncService {
  private timer: NodeJS.Timeout | null = null;
  private debounceTimer: NodeJS.Timeout | null = null;
  private syncing = false;
  private lastSyncAt: number | null = null;
  private lastAttemptAt: number | null = null;
  private lastError: string | null = null;
  private lastCounts: Record<string, number> | null = null;
  private readonly intervalMs: number;
  private config: CentralSyncConfig | null;

  constructor(private networkService: NetworkService, opts: { intervalMs?: number } = {}) {
    this.intervalMs = Math.max(10_000, Number(opts.intervalMs || process.env.APPFACTORY_CENTRAL_SYNC_INTERVAL_MS || 25_000));
    this.config = this.loadConfig();
  }

  private loadConfig(): CentralSyncConfig | null {
    const envUrl = process.env.APPFACTORY_CENTRAL_URL?.trim().replace(/\/$/, '') || '';
    const envKey = process.env.APPFACTORY_CENTRAL_SYNC_KEY?.trim() || '';
    if (envUrl && envKey) return { url: envUrl, syncKey: envKey };
    const candidates = [
      process.env.APPFACTORY_CENTRAL_SYNC_FILE,
      path.join(os.homedir(), '.config', 'appfactory', 'central-sync.json'),
    ].filter(Boolean) as string[];
    for (const file of candidates) {
      try {
        const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as { url?: string; syncKey?: string };
        const url = String(raw.url || envUrl || '').trim().replace(/\/$/, '');
        const syncKey = String(raw.syncKey || envKey || '').trim();
        if (url && syncKey) return { url, syncKey };
      } catch { /* try next */ }
    }
    return null;
  }

  status(): CentralSyncStatus {
    return {
      configured: Boolean(this.config),
      url: this.config?.url || '',
      lastSyncAt: this.lastSyncAt,
      lastAttemptAt: this.lastAttemptAt,
      lastError: this.lastError,
      lastCounts: this.lastCounts,
      syncing: this.syncing,
      intervalMs: this.intervalMs,
    };
  }

  start(): void {
    if (!this.config) {
      logger.info('central sync not configured', { hint: 'set ~/.config/appfactory/central-sync.json or APPFACTORY_CENTRAL_URL/KEY' });
      return;
    }
    if (this.timer) return;
    this.timer = setInterval(() => { void this.syncNow('timer'); }, this.intervalMs);
    this.timer.unref?.();
    setTimeout(() => { void this.syncNow('startup'); }, 3500).unref?.();
    const trigger = () => this.scheduleSoon();
    for (const event of ['build:outcome', 'myket:deployed', 'myket:deploy', 'network:task', 'worker:registered', 'worker:offline', 'keys:updated', 'research:done']) {
      bus.on(event, trigger);
    }
    logger.info('central sync service started', { url: this.config.url, intervalMs: this.intervalMs });
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.timer = null;
    this.debounceTimer = null;
  }

  private scheduleSoon(): void {
    if (!this.config || this.debounceTimer) return;
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null;
      void this.syncNow('event');
    }, 2500);
    this.debounceTimer.unref?.();
  }

  buildSnapshot(): Record<string, unknown> {
    const db = getDb();
    const rawProjects = this.networkService.listProjects({ limit: 1000 });
    // Collapse duplicate local project rows for the same app package, preferring the most complete/published state.
    const statusRank: Record<string, number> = { published: 100, approved: 95, under_review: 90, submitted: 88, ready_for_publish: 80, ready_for_store: 78, qa_passed: 75, building: 60, planned: 50, validated: 40, idea: 30, needs_attention: 25, needs_repair: 20, failed: 10, cancelled: 0 };
    const bestProjects = new Map<string, (typeof rawProjects)[number]>();
    for (const project of rawProjects) {
      const key = project.packageName || project.id;
      const current = bestProjects.get(key);
      const rank = statusRank[project.status] ?? 15;
      const currentRank = current ? (statusRank[current.status] ?? 15) : -1;
      if (!current || rank > currentRank || (rank === currentRank && project.updatedAt > current.updatedAt)) bestProjects.set(key, project);
    }
    const projects = Array.from(bestProjects.values()).map(project => ({
      ...project,
      // Local Node projects are authoritative locally; tag them so the hosted scheduler never duplicates their tasks.
      sourceNodeId: 'local-node',
    }));
    const candidates = (db.prepare(`SELECT * FROM candidates ORDER BY created_at DESC LIMIT 500`).all() as Array<Record<string, unknown>>).map(c => ({
      id: String(c.id), sessionId: String(c.session_id || ''), title: String(c.title || ''), normalized: String(c.normalized || ''),
      concept: String(c.concept || ''), problem: String(c.problem || ''), targetUsers: String(c.target_users || ''),
      solution: String(c.solution || ''), gaps: String(c.gaps || ''), differentiators: String(c.differentiators || ''),
      complexity: String(c.complexity || 'MEDIUM'), monetization: safeJson(c.monetization_json, {}), score: safeJson(c.score_json, {}),
      totalScore: Number(c.total_score || 0), confidence: String(c.confidence || 'medium'), evidence: safeJson(c.evidence_json, []),
      status: String(c.status || 'new'), createdAt: Number(c.created_at || 0), updatedAt: Number(c.updated_at || 0),
    }));
    const sessions = (db.prepare(`SELECT id,title,query,status,phase,summary,counters_json,created_at,updated_at FROM research_sessions ORDER BY created_at DESC LIMIT 200`).all() as Array<Record<string, unknown>>).map(s => ({
      id: String(s.id), title: String(s.title || ''), query: String(s.query || ''), status: String(s.status || 'completed'),
      phase: String(s.phase || 'completed'), summary: String(s.summary || ''), counters: safeJson(s.counters_json, {}),
      createdAt: Number(s.created_at || 0), updatedAt: Number(s.updated_at || 0),
    }));
    const tasks = this.networkService.listTasks({ limit: 500 }).map(t => ({
      id: t.id, projectId: t.projectId, role: t.role, title: t.title, prompt: t.prompt.slice(0, 1200), payload: t.payload,
      requiredRoles: t.requiredRoles, resourceClass: t.resourceClass, priority: t.priority, status: t.status, workerId: t.workerId,
      progress: t.progress, result: t.result, error: t.error, attempts: t.attempts, maxAttempts: t.maxAttempts,
      dependsOn: t.dependsOn, idempotencyKey: t.idempotencyKey, source: 'local-node', createdAt: t.createdAt, updatedAt: t.updatedAt,
    }));
    const workers = this.networkService.listWorkers().map(w => ({
      id: w.id, name: w.name, hostname: w.hostname, platform: w.platform, osName: w.osName, osVersion: w.osVersion, arch: w.arch,
      agentVersion: w.agentVersion, status: w.status, roles: w.roles, hardware: w.hardware, telemetry: w.telemetry, capacity: w.capacity,
      maxOpencode: w.maxOpencode, testedMaxOpencode: w.testedMaxOpencode, activeOpencode: w.activeOpencode, currentRole: w.currentRole,
      error: w.error, registeredAt: w.registeredAt, lastHeartbeat: w.lastHeartbeat, revokedAt: w.revokedAt,
    }));
    const events = (db.prepare(`SELECT id, project_id, ts, type, stage, message, data_json, node_id FROM project_events ORDER BY id DESC LIMIT 600`).all() as Array<Record<string, unknown>>).map(e => ({
      id: String(e.id), externalKey: `local-node:${String(e.id)}`, projectId: String(e.project_id || ''), ts: Number(e.ts || 0),
      type: String(e.type || 'info'), stage: String(e.stage || ''), message: String(e.message || ''),
      data: safeJson(e.data_json, {}), nodeId: String(e.node_id || 'local-node'),
    }));
    const qaReports = (db.prepare(`SELECT * FROM qa_reports ORDER BY created_at DESC LIMIT 300`).all() as Array<Record<string, unknown>>).map(q => ({
      id: String(q.id), projectId: String(q.project_id || ''), buildId: String(q.build_id || ''), workerId: String(q.worker_id || 'central'),
      status: String(q.status || 'pending'), summary: String(q.summary || ''), checks: safeJson(q.checks_json, []),
      screenshots: safeJson(q.screenshots_json, []), createdAt: Number(q.created_at || 0),
    }));
    return {
      node: { hostname: os.hostname(), platform: process.platform, sentAt: now() },
      projects, candidates, sessions, tasks, workers, events, qaReports,
    };
  }

  async syncNow(reason = 'manual'): Promise<{ ok: boolean; counts?: Record<string, number>; error?: string }> {
    if (!this.config) return { ok: false, error: 'central sync is not configured' };
    if (this.syncing) return { ok: false, error: 'sync already running' };
    this.syncing = true;
    this.lastAttemptAt = Date.now();
    try {
      const snapshot = this.buildSnapshot();
      const response = await fetch(`${this.config.url}/api/central/ingest`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-sync-key': this.config.syncKey },
        body: JSON.stringify(snapshot),
        signal: AbortSignal.timeout(90_000),
      });
      const text = await response.text();
      let data: { ok?: boolean; accepted?: Record<string, number>; error?: { message?: string } } = {};
      try { data = JSON.parse(text) as typeof data; } catch { data = { error: { message: text.slice(0, 300) } }; }
      if (!response.ok || !data.ok) throw new Error(data.error?.message || `HTTP ${response.status}`);
      this.lastSyncAt = Date.now();
      this.lastError = null;
      this.lastCounts = data.accepted || null;
      logger.info('central sync completed', { reason, url: this.config.url, accepted: data.accepted || {} });
      return { ok: true, counts: data.accepted };
    } catch (err) {
      this.lastError = (err as Error).message.slice(0, 400);
      logger.warn('central sync failed', { reason, url: this.config.url, error: this.lastError });
      return { ok: false, error: this.lastError };
    } finally {
      this.syncing = false;
    }
  }
}

function safeJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}
