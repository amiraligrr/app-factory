import { getDb, newId, now } from './index.js';
import { bus } from '../lib/bus.js';

export type SessionStatus = 'queued' | 'running' | 'paused' | 'stopped' | 'completed' | 'failed';
export type CandidateStatus = 'new' | 'approved' | 'rejected' | 'needs_more' | 'built' | 'revisit';

export interface ResearchSession {
  id: string;
  title: string;
  query: string;
  status: SessionStatus;
  phase: string;
  phaseIndex: number;
  options: Record<string, unknown>;
  counters: Record<string, number>;
  opencodeSessionId: string;
  summary: string;
  error: string;
  startedAt: number | null;
  finishedAt: number | null;
  createdAt: number;
  updatedAt: number;
  sourceCount?: number;
  candidateCount?: number;
}

export interface SourceRecord {
  id: string;
  sessionId: string;
  url: string;
  title: string;
  sourceType: string;
  publishedAt: string;
  fetchedAt: number;
  status: string;
  httpStatus: number | null;
  excerpt: string;
  meta: Record<string, unknown>;
}

export interface CompetitorRecord {
  id: string;
  candidateId: string;
  store: string;
  appId: string;
  name: string;
  developer: string;
  url: string;
  installsText: string;
  rating: number | null;
  reviewsText: string;
  updatedText: string;
  description: string;
  weaknesses: string;
  screenshots: string[];
  fetchedAt: number;
  meta: Record<string, unknown>;
}

export interface CandidateRecord {
  id: string;
  sessionId: string;
  title: string;
  normalized: string;
  concept: string;
  problem: string;
  targetUsers: string;
  solution: string;
  gaps: string;
  differentiators: string;
  complexity: string;
  monetization: Record<string, unknown>;
  score: Record<string, unknown>;
  totalScore: number;
  confidence: string;
  evidence: unknown[];
  status: CandidateStatus;
  reportMdPath: string;
  reportJsonPath: string;
  competitorCount?: number;
  competitorCounts?: Record<string, number>;
  createdAt: number;
  updatedAt: number;
  competitors?: CompetitorRecord[];
  sources?: SourceRecord[];
  sessionTitle?: string;
}

function parseJson<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
}

function mapSession(row: Record<string, unknown>): ResearchSession {
  return {
    id: String(row.id),
    title: String(row.title),
    query: String(row.query),
    status: row.status as SessionStatus,
    phase: String(row.phase),
    phaseIndex: Number(row.phase_index),
    options: parseJson(row.options_json, {}),
    counters: parseJson(row.counters_json, {}),
    opencodeSessionId: String(row.opencode_session_id || ''),
    summary: String(row.summary || ''),
    error: String(row.error || ''),
    startedAt: row.started_at == null ? null : Number(row.started_at),
    finishedAt: row.finished_at == null ? null : Number(row.finished_at),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    sourceCount: row.source_count == null ? undefined : Number(row.source_count),
    candidateCount: row.candidate_count == null ? undefined : Number(row.candidate_count),
  };
}

function mapSource(row: Record<string, unknown>): SourceRecord {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    url: String(row.url),
    title: String(row.title || ''),
    sourceType: String(row.source_type || 'web'),
    publishedAt: String(row.published_at || ''),
    fetchedAt: Number(row.fetched_at),
    status: String(row.status || 'ok'),
    httpStatus: row.http_status == null ? null : Number(row.http_status),
    excerpt: String(row.excerpt || ''),
    meta: parseJson(row.meta_json, {}),
  };
}

function mapCompetitor(row: Record<string, unknown>): CompetitorRecord {
  return {
    id: String(row.id),
    candidateId: String(row.candidate_id),
    store: String(row.store),
    appId: String(row.app_id || ''),
    name: String(row.name || ''),
    developer: String(row.developer || ''),
    url: String(row.url || ''),
    installsText: String(row.installs_text || ''),
    rating: row.rating == null ? null : Number(row.rating),
    reviewsText: String(row.reviews_text || ''),
    updatedText: String(row.updated_text || ''),
    description: String(row.description || ''),
    weaknesses: String(row.weaknesses || ''),
    screenshots: parseJson(row.screenshots_json, []),
    fetchedAt: Number(row.fetched_at),
    meta: parseJson(row.meta_json, {}),
  };
}

export function mapCandidate(row: Record<string, unknown>): CandidateRecord {
  return {
    id: String(row.id),
    sessionId: String(row.session_id),
    title: String(row.title),
    normalized: String(row.normalized || ''),
    concept: String(row.concept || ''),
    problem: String(row.problem || ''),
    targetUsers: String(row.target_users || ''),
    solution: String(row.solution || ''),
    gaps: String(row.gaps || ''),
    differentiators: String(row.differentiators || ''),
    complexity: String(row.complexity || 'MEDIUM'),
    monetization: parseJson(row.monetization_json, {}),
    score: parseJson(row.score_json, {}),
    totalScore: Number(row.total_score || 0),
    confidence: String(row.confidence || 'low'),
    evidence: parseJson(row.evidence_json, []),
    status: (row.status as CandidateStatus) || 'new',
    reportMdPath: String(row.report_md_path || ''),
    reportJsonPath: String(row.report_json_path || ''),
    competitorCount: row.competitor_count == null ? undefined : Number(row.competitor_count),
    competitorCounts: row.myket_count == null ? undefined : {
      myket: Number(row.myket_count || 0),
      cafebazaar: Number(row.cafebazaar_count || 0),
      google_play: Number(row.google_play_count || 0),
    },
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
    sessionTitle: row.session_title == null ? undefined : String(row.session_title),
  };
}

const db = () => getDb();

// ---------- sessions ----------
export function createSession(input: { title: string; query?: string; options?: Record<string, unknown> }): ResearchSession {
  const id = newId('rs');
  const ts = now();
  db().prepare(`INSERT INTO research_sessions(id,title,query,status,phase,options_json,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?)`).run(id, input.title, input.query || '', 'queued', 'queued', JSON.stringify(input.options || {}), ts, ts);
  return getSession(id)!;
}

export function getSession(id: string): ResearchSession | null {
  const row = db().prepare(`SELECT s.*, (SELECT COUNT(*) FROM sources x WHERE x.session_id=s.id) AS source_count,
    (SELECT COUNT(*) FROM candidates c WHERE c.session_id=s.id) AS candidate_count
    FROM research_sessions s WHERE s.id=?`).get(id) as Record<string, unknown> | undefined;
  return row ? mapSession(row) : null;
}

export function listSessions(limit = 20, offset = 0): ResearchSession[] {
  const rows = db().prepare(`SELECT s.*, (SELECT COUNT(*) FROM sources x WHERE x.session_id=s.id) AS source_count,
    (SELECT COUNT(*) FROM candidates c WHERE c.session_id=s.id) AS candidate_count
    FROM research_sessions s ORDER BY s.created_at DESC LIMIT ? OFFSET ?`).all(limit, offset) as Record<string, unknown>[];
  return rows.map(mapSession);
}

export function updateSession(id: string, patch: Partial<{ status: SessionStatus; phase: string; phaseIndex: number; summary: string; error: string; startedAt: number | null; finishedAt: number | null; title: string; opencodeSessionId: string; counters: Record<string, number> }>): void {
  const sets: string[] = ['updated_at = ?'];
  const values: Array<string | number | null> = [now()];
  const add = (col: string, val: string | number | null | undefined) => { if (val !== undefined) { sets.push(`${col} = ?`); values.push(val); } };
  add('status', patch.status);
  add('phase', patch.phase);
  add('phase_index', patch.phaseIndex);
  add('summary', patch.summary);
  add('error', patch.error);
  add('started_at', patch.startedAt);
  add('finished_at', patch.finishedAt);
  add('title', patch.title);
  add('opencode_session_id', patch.opencodeSessionId);
  if (patch.counters !== undefined) { sets.push('counters_json = ?'); values.push(JSON.stringify(patch.counters)); }
  values.push(id);
  db().prepare(`UPDATE research_sessions SET ${sets.join(', ')} WHERE id = ?`).run(...values);
}

export function addEvent(sessionId: string, phase: string, type: string, message: string, data?: unknown): number {
  const result = db().prepare('INSERT INTO research_events(session_id,ts,phase,type,message,data_json) VALUES(?,?,?,?,?,?)')
    .run(sessionId, now(), phase, type, message, JSON.stringify(data || {}));
  db().prepare('UPDATE research_sessions SET updated_at=?, phase=CASE WHEN ? = \'phase\' THEN ? ELSE phase END WHERE id=?').run(now(), type, phase, sessionId);
  const event = { id: Number(result.lastInsertRowid), sessionId, ts: now(), phase, type, message, data: data || {} };
  bus.emit('research:event', event);
  return event.id;
}

export function listEvents(sessionId: string, afterId = 0, limit = 200): Array<{ id: number; ts: number; phase: string; type: string; message: string; data: Record<string, unknown> }> {
  const rows = db().prepare('SELECT * FROM research_events WHERE session_id=? AND id>? ORDER BY id ASC LIMIT ?').all(sessionId, afterId, limit) as Record<string, unknown>[];
  return rows.map(r => ({
    id: Number(r.id), ts: Number(r.ts), phase: String(r.phase), type: String(r.type),
    message: String(r.message), data: parseJson(r.data_json, {}),
  }));
}

export function recentEvents(limit = 40): Array<{ id: number; sessionId: string; ts: number; phase: string; type: string; message: string; data: Record<string, unknown> }> {
  const rows = db().prepare('SELECT * FROM research_events ORDER BY id DESC LIMIT ?').all(limit) as Record<string, unknown>[];
  return rows.map(r => ({
    id: Number(r.id), sessionId: String(r.session_id), ts: Number(r.ts), phase: String(r.phase),
    type: String(r.type), message: String(r.message), data: parseJson(r.data_json, {}),
  }));
}

// ---------- sources ----------
export function addSource(input: {
  sessionId: string; url: string; title?: string; sourceType?: string; publishedAt?: string;
  status?: string; httpStatus?: number | null; excerpt?: string; meta?: Record<string, unknown>;
}): SourceRecord {
  const id = newId('src');
  const ts = now();
  const row = db().prepare(`INSERT INTO sources(id,session_id,url,title,source_type,published_at,fetched_at,status,http_status,excerpt,meta_json)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(session_id,url) DO UPDATE SET
      title=excluded.title, source_type=excluded.source_type, published_at=excluded.published_at,
      fetched_at=excluded.fetched_at, status=excluded.status, http_status=excluded.http_status,
      excerpt=excluded.excerpt, meta_json=excluded.meta_json
    RETURNING *`).get(id, input.sessionId, input.url, input.title || '', input.sourceType || 'web', input.publishedAt || '',
    ts, input.status || 'ok', input.httpStatus ?? null, (input.excerpt || '').slice(0, 6000), JSON.stringify(input.meta || {})) as Record<string, unknown>;
  return mapSource(row);
}

export function listSources(sessionId: string, limit = 200): SourceRecord[] {
  const rows = db().prepare('SELECT * FROM sources WHERE session_id=? ORDER BY fetched_at DESC LIMIT ?').all(sessionId, limit) as Record<string, unknown>[];
  return rows.map(mapSource);
}

export function getSourcesByIds(ids: string[]): SourceRecord[] {
  if (!ids.length) return [];
  const placeholders = ids.map(() => '?').join(',');
  const rows = db().prepare(`SELECT * FROM sources WHERE id IN (${placeholders})`).all(...ids) as Record<string, unknown>[];
  return rows.map(mapSource);
}

export function getSourceCount(sessionId: string): number {
  return Number((db().prepare('SELECT COUNT(*) AS c FROM sources WHERE session_id=?').get(sessionId) as { c: number }).c);
}

// ---------- problems ----------
export function addProblem(input: { sessionId: string; title: string; description: string; normalized: string; evidenceCount: number; sourceIds: string[] }): string {
  const id = newId('prb');
  db().prepare('INSERT INTO problems(id,session_id,title,description,normalized,evidence_count,source_ids_json,created_at) VALUES(?,?,?,?,?,?,?,?)')
    .run(id, input.sessionId, input.title, input.description, input.normalized, input.evidenceCount, JSON.stringify(input.sourceIds), now());
  return id;
}

// ---------- candidates ----------
export function insertCandidate(input: {
  sessionId: string; title: string; normalized: string; concept: string; problem: string; targetUsers: string;
  solution: string; gaps: string; differentiators: string; complexity: string;
  monetization: Record<string, unknown>; score: Record<string, unknown>; totalScore: number;
  confidence: string; evidence: unknown[];
}): CandidateRecord {
  const id = newId('cand');
  const ts = now();
  const row = db().prepare(`INSERT INTO candidates(id,session_id,title,normalized,concept,problem,target_users,solution,gaps,differentiators,complexity,monetization_json,score_json,total_score,confidence,evidence_json,status,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`).get(
    id, input.sessionId, input.title, input.normalized, input.concept, input.problem, input.targetUsers, input.solution,
    input.gaps, input.differentiators, input.complexity, JSON.stringify(input.monetization), JSON.stringify(input.score),
    input.totalScore, input.confidence, JSON.stringify(input.evidence), 'new', ts, ts,
  ) as Record<string, unknown>;
  return mapCandidate(row);
}

export function linkCandidateSources(candidateId: string, sourceIds: string[], relation = 'evidence'): void {
  const stmt = db().prepare('INSERT OR IGNORE INTO candidate_sources(candidate_id,source_id,relation) VALUES(?,?,?)');
  for (const sid of sourceIds) stmt.run(candidateId, sid, relation);
}

export function getCandidate(id: string): CandidateRecord | null {
  const row = db().prepare(`SELECT c.*, s.title AS session_title FROM candidates c
    LEFT JOIN research_sessions s ON s.id=c.session_id WHERE c.id=?`).get(id) as Record<string, unknown> | undefined;
  if (!row) return null;
  const candidate = mapCandidate(row);
  candidate.competitors = listCompetitors(id);
  const srcRows = db().prepare(`SELECT src.* FROM sources src JOIN candidate_sources cs ON cs.source_id=src.id WHERE cs.candidate_id=?`).all(id) as Record<string, unknown>[];
  candidate.sources = srcRows.map(mapSource);
  return candidate;
}

export function listCandidates(opts: { status?: string; limit?: number; offset?: number; sessionId?: string; sort?: 'score' | 'recent' } = {}): CandidateRecord[] {
  const where: string[] = [];
  const params: Array<string | number> = [];
  if (opts.status) { where.push('c.status=?'); params.push(opts.status); }
  if (opts.sessionId) { where.push('c.session_id=?'); params.push(opts.sessionId); }
  const order = opts.sort === 'recent' ? 'c.created_at DESC' : 'c.total_score DESC, c.created_at DESC';
  const limit = Math.min(opts.limit ?? 50, 200);
  const offset = opts.offset ?? 0;
  const rows = db().prepare(`SELECT c.*, s.title AS session_title,
    (SELECT COUNT(*) FROM competitors k WHERE k.candidate_id=c.id) AS competitor_count,
    (SELECT COUNT(*) FROM competitors k WHERE k.candidate_id=c.id AND k.store='myket') AS myket_count,
    (SELECT COUNT(*) FROM competitors k WHERE k.candidate_id=c.id AND k.store='cafebazaar') AS cafebazaar_count,
    (SELECT COUNT(*) FROM competitors k WHERE k.candidate_id=c.id AND k.store='google_play') AS google_play_count
    FROM candidates c
    LEFT JOIN research_sessions s ON s.id=c.session_id
    ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY ${order} LIMIT ? OFFSET ?`).all(...params, limit, offset) as Record<string, unknown>[];
  return rows.map(mapCandidate);
}

export function listNormalizedCandidates(limit = 300): Array<{ id: string; title: string; normalized: string; status: string; sessionId: string; totalScore: number; createdAt: number }> {
  const rows = db().prepare('SELECT id,title,normalized,status,session_id,total_score,created_at FROM candidates ORDER BY created_at DESC LIMIT ?').all(limit) as Record<string, unknown>[];
  return rows.map(r => ({
    id: String(r.id), title: String(r.title), normalized: String(r.normalized || ''), status: String(r.status),
    sessionId: String(r.session_id), totalScore: Number(r.total_score), createdAt: Number(r.created_at),
  }));
}

export function updateCandidateStatus(id: string, status: CandidateStatus): boolean {
  const res = db().prepare('UPDATE candidates SET status=?, updated_at=? WHERE id=?').run(status, now(), id);
  return Number(res.changes) > 0;
}

export function updateCandidateReport(id: string, mdPath: string, jsonPath: string): void {
  db().prepare('UPDATE candidates SET report_md_path=?, report_json_path=?, updated_at=? WHERE id=?').run(mdPath, jsonPath, now(), id);
}

export function updateCandidateAnalysis(id: string, input: {
  concept?: string; problem?: string; targetUsers?: string; solution?: string; gaps?: string;
  differentiators?: string; complexity?: string; monetization?: Record<string, unknown>;
  score?: Record<string, unknown>; totalScore?: number; confidence?: string; evidence?: unknown[];
  normalized?: string;
}): void {
  const sets: string[] = ['updated_at = ?'];
  const values: Array<string | number> = [now()];
  const add = (col: string, val: string | number | undefined) => { if (val !== undefined) { sets.push(`${col} = ?`); values.push(val); } };
  add('concept', input.concept);
  add('problem', input.problem);
  add('target_users', input.targetUsers);
  add('solution', input.solution);
  add('gaps', input.gaps);
  add('differentiators', input.differentiators);
  add('complexity', input.complexity);
  add('total_score', input.totalScore);
  add('confidence', input.confidence);
  if (input.monetization !== undefined) { sets.push('monetization_json = ?'); values.push(JSON.stringify(input.monetization)); }
  if (input.score !== undefined) { sets.push('score_json = ?'); values.push(JSON.stringify(input.score)); }
  if (input.evidence !== undefined) { sets.push('evidence_json = ?'); values.push(JSON.stringify(input.evidence)); }
  if (input.normalized !== undefined) { sets.push('normalized = ?'); values.push(input.normalized); }
  values.push(id);
  db().prepare(`UPDATE candidates SET ${sets.join(', ')} WHERE id = ?`).run(...values);
}

export function listProblems(sessionId: string): Array<{ id: string; title: string; description: string; evidenceCount: number; sourceIds: string[] }> {
  const rows = db().prepare('SELECT * FROM problems WHERE session_id=? ORDER BY evidence_count DESC').all(sessionId) as Record<string, unknown>[];
  return rows.map(r => ({
    id: String(r.id), title: String(r.title), description: String(r.description),
    evidenceCount: Number(r.evidence_count), sourceIds: parseJson(r.source_ids_json, [] as string[]),
  }));
}

export function countCandidatesForSession(sessionId: string): number {
  return Number((db().prepare('SELECT COUNT(*) AS c FROM candidates WHERE session_id=?').get(sessionId) as { c: number }).c);
}

export function getReportPaths(candidateId: string): Array<{ format: string; path: string }> {
  const rows = db().prepare('SELECT format,path FROM reports WHERE candidate_id=?').all(candidateId) as Array<{ format: string; path: string }>;
  return rows.map(r => ({ format: String(r.format), path: String(r.path) }));
}

export function candidateStats(): { total: number; approved: number; rejected: number; avgScore: number } {
  const row = db().prepare(`SELECT COUNT(*) AS total,
    SUM(CASE WHEN status='approved' THEN 1 ELSE 0 END) AS approved,
    SUM(CASE WHEN status='rejected' THEN 1 ELSE 0 END) AS rejected,
    COALESCE(AVG(total_score),0) AS avg_score FROM candidates`).get() as Record<string, unknown>;
  return { total: Number(row.total), approved: Number(row.approved || 0), rejected: Number(row.rejected || 0), avgScore: Math.round(Number(row.avg_score || 0)) };
}

// ---------- competitors ----------
export function addCompetitor(input: Omit<CompetitorRecord, 'id' | 'fetchedAt' | 'weaknesses'> & { weaknesses?: string; fetchedAt?: number }): CompetitorRecord {
  const id = newId('cmp');
  const ts = input.fetchedAt || now();
  const row = db().prepare(`INSERT INTO competitors(id,candidate_id,store,app_id,name,developer,url,installs_text,rating,reviews_text,updated_text,description,weaknesses,screenshots_json,fetched_at,meta_json)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING *`).get(
    id, input.candidateId, input.store, input.appId, input.name, input.developer, input.url, input.installsText,
    input.rating, input.reviewsText, input.updatedText, input.description, input.weaknesses || '',
    JSON.stringify(input.screenshots), ts, JSON.stringify(input.meta),
  ) as Record<string, unknown>;
  return mapCompetitor(row);
}

export function listCompetitors(candidateId: string): CompetitorRecord[] {
  const rows = db().prepare('SELECT * FROM competitors WHERE candidate_id=? ORDER BY store, name').all(candidateId) as Record<string, unknown>[];
  return rows.map(mapCompetitor);
}

export function listCompetitorsBySession(sessionId: string): CompetitorRecord[] {
  const rows = db().prepare(`SELECT k.* FROM competitors k JOIN candidates c ON c.id=k.candidate_id WHERE c.session_id=?`).all(sessionId) as Record<string, unknown>[];
  return rows.map(mapCompetitor);
}

export function addReport(candidateId: string, format: string, filePath: string): void {
  db().prepare('INSERT INTO reports(id,candidate_id,format,path,created_at) VALUES(?,?,?,?,?)').run(newId('rpt'), candidateId, format, filePath, now());
}

// ---------- audit / telegram ----------
export function audit(actor: string, action: string, detail: string, severity: 'info' | 'warn' | 'error' = 'info'): void {
  db().prepare('INSERT INTO audit_log(ts,actor,action,detail,severity) VALUES(?,?,?,?,?)').run(now(), actor, action, detail.slice(0, 2000), severity);
}

export function listAudit(limit = 100): Array<{ id: number; ts: number; actor: string; action: string; detail: string; severity: string }> {
  const rows = db().prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT ?').all(limit) as Record<string, unknown>[];
  return rows.map(r => ({ id: Number(r.id), ts: Number(r.ts), actor: String(r.actor), action: String(r.action), detail: String(r.detail), severity: String(r.severity) }));
}

export function logTelegram(chatId: string, userId: string, direction: 'in' | 'out', text: string, meta: Record<string, unknown> = {}): void {
  db().prepare('INSERT INTO telegram_messages(chat_id,user_id,direction,text,ts,meta_json) VALUES(?,?,?,?,?,?)')
    .run(chatId, userId, direction, text.slice(0, 8000), now(), JSON.stringify(meta));
}

export function listTelegramMessages(limit = 50): Array<{ id: number; chatId: string; userId: string; direction: string; text: string; ts: number }> {
  const rows = db().prepare('SELECT * FROM telegram_messages ORDER BY id DESC LIMIT ?').all(limit) as Record<string, unknown>[];
  return rows.map(r => ({ id: Number(r.id), chatId: String(r.chat_id), userId: String(r.user_id), direction: String(r.direction), text: String(r.text), ts: Number(r.ts) }));
}

export function queueStats(): { pending: number; running: number } {
  const row = db().prepare(`SELECT SUM(CASE WHEN status='pending' THEN 1 ELSE 0 END) AS pending,
    SUM(CASE WHEN status='running' THEN 1 ELSE 0 END) AS running FROM queue_tasks`).get() as Record<string, unknown>;
  return { pending: Number(row.pending || 0), running: Number(row.running || 0) };
}

export function activeSession(): ResearchSession | null {
  const row = db().prepare(`SELECT s.*, (SELECT COUNT(*) FROM sources x WHERE x.session_id=s.id) AS source_count,
    (SELECT COUNT(*) FROM candidates c WHERE c.session_id=s.id) AS candidate_count
    FROM research_sessions s WHERE s.status IN ('queued','running','paused') ORDER BY s.created_at DESC LIMIT 1`).get() as Record<string, unknown> | undefined;
  return row ? mapSession(row) : null;
}
