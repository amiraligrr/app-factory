import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { paths } from '../config/index.js';
import { logger } from '../lib/logger.js';

export const now = () => Date.now();
export const newId = (prefix: string) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;

const MIGRATIONS = [
  `
  CREATE TABLE IF NOT EXISTS meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS research_sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL DEFAULT 'Research cycle',
    query TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'queued',
    phase TEXT NOT NULL DEFAULT 'queued',
    phase_index INTEGER NOT NULL DEFAULT 0,
    options_json TEXT NOT NULL DEFAULT '{}',
    counters_json TEXT NOT NULL DEFAULT '{}',
    opencode_session_id TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    started_at INTEGER,
    finished_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS research_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL REFERENCES research_sessions(id) ON DELETE CASCADE,
    ts INTEGER NOT NULL,
    phase TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL DEFAULT 'info',
    message TEXT NOT NULL DEFAULT '',
    data_json TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS idx_events_session ON research_events(session_id, id);

  CREATE TABLE IF NOT EXISTS sources (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES research_sessions(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    source_type TEXT NOT NULL DEFAULT 'web',
    published_at TEXT NOT NULL DEFAULT '',
    fetched_at INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'ok',
    http_status INTEGER,
    excerpt TEXT NOT NULL DEFAULT '',
    meta_json TEXT NOT NULL DEFAULT '{}',
    UNIQUE(session_id, url)
  );
  CREATE INDEX IF NOT EXISTS idx_sources_session ON sources(session_id);

  CREATE TABLE IF NOT EXISTS problems (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES research_sessions(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    normalized TEXT NOT NULL DEFAULT '',
    evidence_count INTEGER NOT NULL DEFAULT 0,
    source_ids_json TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS candidates (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES research_sessions(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    normalized TEXT NOT NULL DEFAULT '',
    concept TEXT NOT NULL DEFAULT '',
    problem TEXT NOT NULL DEFAULT '',
    target_users TEXT NOT NULL DEFAULT '',
    solution TEXT NOT NULL DEFAULT '',
    gaps TEXT NOT NULL DEFAULT '',
    differentiators TEXT NOT NULL DEFAULT '',
    complexity TEXT NOT NULL DEFAULT 'MEDIUM',
    monetization_json TEXT NOT NULL DEFAULT '{}',
    score_json TEXT NOT NULL DEFAULT '{}',
    total_score INTEGER NOT NULL DEFAULT 0,
    confidence TEXT NOT NULL DEFAULT 'low',
    evidence_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'new',
    report_md_path TEXT NOT NULL DEFAULT '',
    report_json_path TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_candidates_session ON candidates(session_id);
  CREATE INDEX IF NOT EXISTS idx_candidates_score ON candidates(total_score DESC);
  CREATE INDEX IF NOT EXISTS idx_candidates_status ON candidates(status);

  CREATE TABLE IF NOT EXISTS candidate_sources (
    candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    source_id TEXT NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
    relation TEXT NOT NULL DEFAULT 'evidence',
    PRIMARY KEY(candidate_id, source_id)
  );

  CREATE TABLE IF NOT EXISTS competitors (
    id TEXT PRIMARY KEY,
    candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    store TEXT NOT NULL,
    app_id TEXT NOT NULL DEFAULT '',
    name TEXT NOT NULL DEFAULT '',
    developer TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    installs_text TEXT NOT NULL DEFAULT '',
    rating REAL,
    reviews_text TEXT NOT NULL DEFAULT '',
    updated_text TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    weaknesses TEXT NOT NULL DEFAULT '',
    screenshots_json TEXT NOT NULL DEFAULT '[]',
    fetched_at INTEGER NOT NULL,
    meta_json TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS idx_competitors_candidate ON competitors(candidate_id);

  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    format TEXT NOT NULL,
    path TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS queue_tasks (
    id TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    payload_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'pending',
    priority INTEGER NOT NULL DEFAULT 0,
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 2,
    run_after INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    finished_at INTEGER,
    error TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_queue_claim ON queue_tasks(status, priority DESC, created_at);

  CREATE TABLE IF NOT EXISTS telegram_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL,
    user_id TEXT NOT NULL DEFAULT '',
    direction TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    ts INTEGER NOT NULL,
    meta_json TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS idx_tg_ts ON telegram_messages(ts);

  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    actor TEXT NOT NULL DEFAULT 'system',
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    severity TEXT NOT NULL DEFAULT 'info'
  );
  CREATE INDEX IF NOT EXISTS idx_audit_ts ON audit_log(ts);

  CREATE TABLE IF NOT EXISTS builds (
    id TEXT PRIMARY KEY,
    candidate_id TEXT NOT NULL REFERENCES candidates(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'queued',
    phase TEXT NOT NULL DEFAULT 'queued',
    plan_json TEXT NOT NULL DEFAULT '{}',
    build_prompt TEXT NOT NULL DEFAULT '',
    agent_prompt TEXT NOT NULL DEFAULT '',
    workspace_path TEXT NOT NULL DEFAULT '',
    apk_path TEXT NOT NULL DEFAULT '',
    log TEXT NOT NULL DEFAULT '',
    error TEXT NOT NULL DEFAULT '',
    opencode_session_id TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    started_at INTEGER,
    finished_at INTEGER,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_builds_created ON builds(created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_builds_candidate ON builds(candidate_id);
  CREATE INDEX IF NOT EXISTS idx_builds_status ON builds(status);

  CREATE TABLE IF NOT EXISTS build_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    build_id TEXT NOT NULL REFERENCES builds(id) ON DELETE CASCADE,
    ts INTEGER NOT NULL,
    type TEXT NOT NULL DEFAULT 'info',
    phase TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '',
    data_json TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS idx_build_events_build ON build_events(build_id, id);

  CREATE TABLE IF NOT EXISTS settings_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    key TEXT NOT NULL,
    value TEXT NOT NULL DEFAULT ''
  );
  `,
  `
  CREATE TABLE IF NOT EXISTS workers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    hostname TEXT NOT NULL DEFAULT '',
    platform TEXT NOT NULL DEFAULT '',
    os_name TEXT NOT NULL DEFAULT '',
    os_version TEXT NOT NULL DEFAULT '',
    arch TEXT NOT NULL DEFAULT '',
    agent_version TEXT NOT NULL DEFAULT '',
    token_hash TEXT NOT NULL,
    token_prefix TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'offline',
    roles_json TEXT NOT NULL DEFAULT '[]',
    hardware_json TEXT NOT NULL DEFAULT '{}',
    telemetry_json TEXT NOT NULL DEFAULT '{}',
    capacity_json TEXT NOT NULL DEFAULT '{}',
    max_opencode INTEGER NOT NULL DEFAULT 0,
    tested_max_opencode INTEGER NOT NULL DEFAULT 0,
    active_opencode INTEGER NOT NULL DEFAULT 0,
    current_role TEXT NOT NULL DEFAULT '',
    current_tasks_json TEXT NOT NULL DEFAULT '[]',
    error TEXT NOT NULL DEFAULT '',
    remote_addr TEXT NOT NULL DEFAULT '',
    registered_at INTEGER NOT NULL,
    last_heartbeat INTEGER,
    token_rotated_at INTEGER,
    revoked_at INTEGER,
    updated_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_workers_status ON workers(status, last_heartbeat);

  CREATE TABLE IF NOT EXISTS worker_heartbeats (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    worker_id TEXT NOT NULL,
    ts INTEGER NOT NULL,
    cpu_percent REAL NOT NULL DEFAULT 0,
    total_mb INTEGER NOT NULL DEFAULT 0,
    available_mb INTEGER NOT NULL DEFAULT 0,
    opencode_rss_mb INTEGER NOT NULL DEFAULT 0,
    active_opencode INTEGER NOT NULL DEFAULT 0,
    disk_free_gb REAL,
    load_json TEXT NOT NULL DEFAULT '{}'
  );
  CREATE INDEX IF NOT EXISTS idx_worker_heartbeats ON worker_heartbeats(worker_id, ts DESC);

  CREATE TABLE IF NOT EXISTS worker_enrollment_tokens (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at INTEGER,
    used_by TEXT NOT NULL DEFAULT '',
    revoked_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS worker_probes (
    id TEXT PRIMARY KEY,
    worker_id TEXT NOT NULL DEFAULT '',
    ts INTEGER NOT NULL,
    kind TEXT NOT NULL DEFAULT 'opencode',
    concurrency INTEGER NOT NULL DEFAULT 0,
    ram_per_session_mb REAL NOT NULL DEFAULT 0,
    cpu_percent REAL NOT NULL DEFAULT 0,
    success INTEGER NOT NULL DEFAULT 1,
    notes TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_worker_probes ON worker_probes(worker_id, ts DESC);

  CREATE TABLE IF NOT EXISTS network_tasks (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL DEFAULT '',
    role TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    prompt TEXT NOT NULL DEFAULT '',
    payload_json TEXT NOT NULL DEFAULT '{}',
    required_roles_json TEXT NOT NULL DEFAULT '[]',
    resource_class TEXT NOT NULL DEFAULT 'light',
    priority INTEGER NOT NULL DEFAULT 50,
    status TEXT NOT NULL DEFAULT 'queued',
    worker_id TEXT NOT NULL DEFAULT '',
    lease_until INTEGER,
    claimed_at INTEGER,
    started_at INTEGER,
    finished_at INTEGER,
    progress INTEGER NOT NULL DEFAULT 0,
    result_json TEXT NOT NULL DEFAULT '{}',
    error TEXT NOT NULL DEFAULT '',
    attempts INTEGER NOT NULL DEFAULT 0,
    max_attempts INTEGER NOT NULL DEFAULT 2,
    run_after INTEGER NOT NULL DEFAULT 0,
    depends_on_json TEXT NOT NULL DEFAULT '[]',
    idempotency_key TEXT,
    source TEXT NOT NULL DEFAULT 'central',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_network_tasks_idem ON network_tasks(idempotency_key) WHERE idempotency_key IS NOT NULL;
  CREATE INDEX IF NOT EXISTS idx_network_tasks_claim ON network_tasks(status, priority DESC, created_at);
  CREATE INDEX IF NOT EXISTS idx_network_tasks_worker ON network_tasks(worker_id, status);
  CREATE INDEX IF NOT EXISTS idx_network_tasks_project ON network_tasks(project_id);

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    candidate_id TEXT NOT NULL DEFAULT '',
    build_id TEXT NOT NULL DEFAULT '',
    package_name TEXT NOT NULL DEFAULT '',
    app_name TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'idea',
    stage TEXT NOT NULL DEFAULT '',
    source_node_id TEXT NOT NULL DEFAULT 'central',
    original_idea TEXT NOT NULL DEFAULT '',
    improved_idea TEXT NOT NULL DEFAULT '',
    problem TEXT NOT NULL DEFAULT '',
    solution TEXT NOT NULL DEFAULT '',
    target_audience TEXT NOT NULL DEFAULT '',
    features_json TEXT NOT NULL DEFAULT '[]',
    design_json TEXT NOT NULL DEFAULT '{}',
    plan_json TEXT NOT NULL DEFAULT '{}',
    monetization_json TEXT NOT NULL DEFAULT '{}',
    pricing_json TEXT NOT NULL DEFAULT '{}',
    arion_json TEXT NOT NULL DEFAULT '{}',
    myket_json TEXT NOT NULL DEFAULT '{}',
    qa_json TEXT NOT NULL DEFAULT '{}',
    store_json TEXT NOT NULL DEFAULT '{}',
    screenshots_json TEXT NOT NULL DEFAULT '[]',
    workers_json TEXT NOT NULL DEFAULT '[]',
    workspace_ref TEXT NOT NULL DEFAULT '',
    artifact_refs_json TEXT NOT NULL DEFAULT '[]',
    metadata_json TEXT NOT NULL DEFAULT '{}',
    score INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    synced_at INTEGER
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_candidate ON projects(candidate_id) WHERE candidate_id <> '';
  CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_build ON projects(build_id) WHERE build_id <> '';
  CREATE INDEX IF NOT EXISTS idx_projects_status ON projects(status, updated_at DESC);
  CREATE INDEX IF NOT EXISTS idx_projects_package ON projects(package_name);

  CREATE TABLE IF NOT EXISTS project_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL,
    ts INTEGER NOT NULL,
    type TEXT NOT NULL DEFAULT 'info',
    stage TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '',
    data_json TEXT NOT NULL DEFAULT '{}',
    node_id TEXT NOT NULL DEFAULT 'central'
  );
  CREATE INDEX IF NOT EXISTS idx_project_events ON project_events(project_id, id);

  CREATE TABLE IF NOT EXISTS qa_reports (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL DEFAULT '',
    build_id TEXT NOT NULL DEFAULT '',
    worker_id TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending',
    summary TEXT NOT NULL DEFAULT '',
    checks_json TEXT NOT NULL DEFAULT '[]',
    screenshots_json TEXT NOT NULL DEFAULT '[]',
    created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_qa_project ON qa_reports(project_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS sync_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    worker_id TEXT NOT NULL DEFAULT '',
    direction TEXT NOT NULL DEFAULT 'in',
    entity TEXT NOT NULL DEFAULT '',
    count INTEGER NOT NULL DEFAULT 0,
    ts INTEGER NOT NULL,
    detail TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_sync_log_ts ON sync_log(ts DESC);
  `,
];

export class Db {
  readonly db: DatabaseSync;
  private txDepth = 0;

  constructor(file = paths.dbFile) {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA temp_store = MEMORY;');
    // Safely back up existing production data before applying the distributed-network schema for the first time.
    try {
      const existingTables = (this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('research_sessions','builds')").all() as Array<{ name: string }>).length > 0;
      const hasWorkers = Boolean(this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workers' LIMIT 1").get());
      if (existingTables && !hasWorkers) {
        fs.mkdirSync(paths.backupsDir, { recursive: true, mode: 0o700 });
        const backup = path.join(paths.backupsDir, `appfactory-pre-network-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
        this.db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
        logger.info('database backed up before network migration', { backup });
      }
    } catch (err) {
      logger.warn('pre-migration backup failed; continuing carefully', { error: (err as Error).message });
    }
    for (const migration of MIGRATIONS) this.db.exec(migration);
    // Add provenance columns to legacy tables when missing.
    try {
      const nCols = this.db.prepare(`PRAGMA table_info(network_tasks)`).all() as Array<{ name: string }>;
      if (nCols.length && !nCols.some(col => col.name === 'run_after')) this.db.exec(`ALTER TABLE network_tasks ADD COLUMN run_after INTEGER NOT NULL DEFAULT 0`);
    } catch { /* best effort */ }
    for (const table of ['research_sessions', 'candidates', 'builds']) {
      try {
        const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
        if (!cols.some(col => col.name === 'source_node_id')) {
          this.db.exec(`ALTER TABLE ${table} ADD COLUMN source_node_id TEXT NOT NULL DEFAULT 'central'`);
        }
      } catch { /* best effort */ }
    }
    logger.debug('database ready', { file });
  }

  prepare(sql: string) { return this.db.prepare(sql); }

  getMeta(key: string): string | null {
    const row = this.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }

  setMeta(key: string, value: string): void {
    this.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }

  transaction<T>(fn: () => T): T {
    if (this.txDepth > 0) return fn();
    this.db.exec('BEGIN IMMEDIATE');
    this.txDepth++;
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* ignore */ }
      throw err;
    } finally {
      this.txDepth--;
    }
  }

  close(): void { this.db.close(); }
}

let instance: Db | null = null;
export function getDb(): Db {
  if (!instance) instance = new Db();
  return instance;
}
