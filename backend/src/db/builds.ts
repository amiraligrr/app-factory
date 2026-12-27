import { getDb, newId, now } from './index.js';
import { bus } from '../lib/bus.js';

export type BuildStatus = 'queued' | 'planning' | 'scaffolding' | 'coding' | 'building' | 'completed' | 'failed' | 'cancelled';

export interface BuildRecord {
  id: string;
  candidateId: string;
  candidateTitle?: string;
  candidateScore?: number;
  status: BuildStatus;
  phase: string;
  plan: Record<string, unknown>;
  buildPrompt: string;
  agentPrompt: string;
  workspacePath: string;
  apkPath: string;
  log: string;
  error: string;
  opencodeSessionId: string;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  updatedAt: number;
}

export interface BuildEvent {
  id: number;
  ts: number;
  type: string;
  phase: string;
  message: string;
  data: Record<string, unknown>;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

function mapBuild(row: Record<string, unknown>): BuildRecord {
  return {
    id: String(row.id),
    candidateId: String(row.candidate_id),
    candidateTitle: row.candidate_title == null ? undefined : String(row.candidate_title),
    candidateScore: row.total_score == null ? undefined : Number(row.total_score),
    status: row.status as BuildStatus,
    phase: String(row.phase || 'queued'),
    plan: parseJson(row.plan_json, {}),
    buildPrompt: String(row.build_prompt || ''),
    agentPrompt: String(row.agent_prompt || ''),
    workspacePath: String(row.workspace_path || ''),
    apkPath: String(row.apk_path || ''),
    log: String(row.log || ''),
    error: String(row.error || ''),
    opencodeSessionId: String(row.opencode_session_id || ''),
    createdAt: Number(row.created_at),
    startedAt: row.started_at == null ? null : Number(row.started_at),
    finishedAt: row.finished_at == null ? null : Number(row.finished_at),
    updatedAt: Number(row.updated_at),
  };
}

export function createBuild(candidateId: string): BuildRecord {
  const id = newId('build');
  const ts = now();
  getDb().prepare(`INSERT INTO builds(id,candidate_id,status,phase,created_at,updated_at) VALUES(?,?,?,?,?,?)`)
    .run(id, candidateId, 'queued', 'queued', ts, ts);
  addBuildEvent(id, 'info', 'queued', 'درخواست ساخت ثبت شد و در صف قرار گرفت.');
  return getBuild(id)!;
}

export function getBuild(id: string): BuildRecord | null {
  const row = getDb().prepare(`SELECT b.*, c.title AS candidate_title, c.total_score FROM builds b
    LEFT JOIN candidates c ON c.id=b.candidate_id WHERE b.id=?`).get(id) as Record<string, unknown> | undefined;
  return row ? mapBuild(row) : null;
}

export function listBuilds(limit = 50): BuildRecord[] {
  const rows = getDb().prepare(`SELECT b.*, c.title AS candidate_title, c.total_score FROM builds b
    LEFT JOIN candidates c ON c.id=b.candidate_id ORDER BY b.created_at DESC LIMIT ?`).all(limit) as Record<string, unknown>[];
  return rows.map(mapBuild);
}

export function activeBuildForCandidate(candidateId: string): BuildRecord | null {
  const row = getDb().prepare(`SELECT b.*, c.title AS candidate_title, c.total_score FROM builds b
    LEFT JOIN candidates c ON c.id=b.candidate_id
    WHERE b.candidate_id=? AND b.status IN ('queued','planning','scaffolding','coding','building')
    ORDER BY b.created_at DESC LIMIT 1`).get(candidateId) as Record<string, unknown> | undefined;
  return row ? mapBuild(row) : null;
}

export function activeBuilds(): BuildRecord[] {
  const rows = getDb().prepare(`SELECT b.*, c.title AS candidate_title, c.total_score FROM builds b
    LEFT JOIN candidates c ON c.id=b.candidate_id
    WHERE b.status IN ('queued','planning','scaffolding','coding','building')
    ORDER BY b.created_at ASC`).all() as Record<string, unknown>[];
  return rows.map(mapBuild);
}

export function activeBuild(): BuildRecord | null {
  return activeBuilds()[0] || null;
}

export function updateBuild(id: string, patch: Partial<{
  status: BuildStatus; phase: string; plan: Record<string, unknown>; buildPrompt: string; agentPrompt: string;
  workspacePath: string; apkPath: string; log: string; error: string; opencodeSessionId: string;
  startedAt: number | null; finishedAt: number | null;
}>): void {
  const sets: string[] = ['updated_at = ?'];
  const values: Array<string | number | null> = [now()];
  const add = (col: string, val: string | number | null | undefined) => { if (val !== undefined) { sets.push(`${col} = ?`); values.push(val); } };
  add('status', patch.status);
  add('phase', patch.phase);
  add('build_prompt', patch.buildPrompt);
  add('agent_prompt', patch.agentPrompt);
  add('workspace_path', patch.workspacePath);
  add('apk_path', patch.apkPath);
  add('log', patch.log);
  add('error', patch.error);
  add('opencode_session_id', patch.opencodeSessionId);
  add('started_at', patch.startedAt);
  add('finished_at', patch.finishedAt);
  if (patch.plan !== undefined) { sets.push('plan_json = ?'); values.push(JSON.stringify(patch.plan)); }
  values.push(id);
  getDb().prepare(`UPDATE builds SET ${sets.join(', ')} WHERE id=?`).run(...values);
}

export function appendBuildLog(id: string, text: string): void {
  if (!text) return;
  const build = getBuild(id);
  if (!build) return;
  const bounded = (build.log + '\n' + text).slice(-120_000);
  getDb().prepare('UPDATE builds SET log=?, updated_at=? WHERE id=?').run(bounded, now(), id);
}

export function addBuildEvent(buildId: string, type: string, phase: string, message: string, data: Record<string, unknown> = {}): number {
  const result = getDb().prepare('INSERT INTO build_events(build_id,ts,type,phase,message,data_json) VALUES(?,?,?,?,?,?)')
    .run(buildId, now(), type, phase, message, JSON.stringify(data));
  getDb().prepare('UPDATE builds SET updated_at=?, phase=? WHERE id=?').run(now(), phase, buildId);
  const event: BuildEvent = { id: Number(result.lastInsertRowid), ts: now(), type, phase, message, data };
  bus.emit('build:event', { buildId, event });
  return event.id;
}

export function listBuildEvents(buildId: string, afterId = 0, limit = 300): BuildEvent[] {
  const rows = getDb().prepare('SELECT * FROM build_events WHERE build_id=? AND id>? ORDER BY id ASC LIMIT ?').all(buildId, afterId, limit) as Record<string, unknown>[];
  return rows.map(r => ({
    id: Number(r.id), ts: Number(r.ts), type: String(r.type), phase: String(r.phase),
    message: String(r.message), data: parseJson(r.data_json, {}),
  }));
}

export function buildStats(): { total: number; active: number; completed: number; failed: number } {
  const row = getDb().prepare(`SELECT COUNT(*) AS total,
    SUM(CASE WHEN status IN ('queued','planning','scaffolding','coding','building') THEN 1 ELSE 0 END) AS active,
    SUM(CASE WHEN status='completed' THEN 1 ELSE 0 END) AS completed,
    SUM(CASE WHEN status='failed' THEN 1 ELSE 0 END) AS failed FROM builds`).get() as Record<string, unknown>;
  return { total: Number(row.total || 0), active: Number(row.active || 0), completed: Number(row.completed || 0), failed: Number(row.failed || 0) };
}
