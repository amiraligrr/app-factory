import { EventEmitter } from 'node:events';
import { getDb, newId, now } from '../db/index.js';
import { logger } from '../lib/logger.js';

export type TaskStatus = 'pending' | 'running' | 'done' | 'failed';

export interface QueueTask {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  status: TaskStatus;
  priority: number;
  attempts: number;
  maxAttempts: number;
  runAfter: number;
  createdAt: number;
  startedAt: number | null;
  finishedAt: number | null;
  error: string;
}

export type TaskHandler = (task: QueueTask) => Promise<void>;

function mapTask(row: Record<string, unknown>): QueueTask {
  let payload: Record<string, unknown> = {};
  try { payload = JSON.parse(String(row.payload_json || '{}')) as Record<string, unknown>; } catch { /* ignore */ }
  return {
    id: String(row.id), type: String(row.type), payload,
    status: row.status as TaskStatus, priority: Number(row.priority), attempts: Number(row.attempts),
    maxAttempts: Number(row.max_attempts), runAfter: Number(row.run_after), createdAt: Number(row.created_at),
    startedAt: row.started_at == null ? null : Number(row.started_at),
    finishedAt: row.finished_at == null ? null : Number(row.finished_at),
    error: String(row.error || ''),
  };
}

/**
 * Persistent multi-arm task queue.
 *
 * Lanes keep independent arms running in parallel:
 *   research_cycle -> 1 (always discovering ideas)
 *   build_app      -> 2 (two apps built simultaneously)
 *   myket_deploy   -> 1 (one deployment to the Myket developer panel)
 * Other task types share 2 slots. Global cap is 4 concurrent tasks.
 */
export class TaskQueue extends EventEmitter {
  private handlers = new Map<string, TaskHandler>();
  private timer: NodeJS.Timeout | null = null;
  private paused = false;
  private stopped = true;
  private triggering = false;
  private running = new Map<string, string>(); // taskId -> task type
  private maxConcurrent = 8;
  private laneLimits: Record<string, number> = {
    research_cycle: 1,
    build_app: 3,
    myket_deploy: 1,
    key_agent: 1,
  };
  private readonly defaultLaneLimit = 2;

  constructor() {
    super();
    // Recover tasks that were running when the process stopped. Deferred tasks retry.
    const stale = getDb().prepare(`SELECT id FROM queue_tasks WHERE status='running'`).all() as Array<{ id: string }>;
    for (const task of stale) {
      getDb().prepare(`UPDATE queue_tasks SET status='pending', run_after=?, error=? WHERE id=?`).run(now(), 'Recovered after core restart', task.id);
    }
    if (stale.length) logger.warn('recovered interrupted queue tasks', { count: stale.length });
    this.prune();
    const pruneTimer = setInterval(() => this.prune(), 10 * 60_000);
    pruneTimer.unref?.();
  }

  /** Current maximum number of concurrently running build agents. */
  buildConcurrency(): number { return this.laneLimits.build_app || 3; }

  /** Dynamically scale build-agent lanes to use the detected hardware capacity. */
  setBuildConcurrency(limit: number): void {
    const next = Math.max(1, Math.min(16, Math.floor(Number(limit) || 1)));
    if (next === this.laneLimits.build_app) return;
    this.laneLimits.build_app = next;
    this.maxConcurrent = Math.max(5, next + 5);
    logger.info('queue build concurrency updated', { buildLanes: next, maxConcurrent: this.maxConcurrent });
    this.kick();
  }

  /** Remove completed/failed task rows older than 24h to keep the queue small. */
  prune(): void {
    try {
      const cutoff = now() - 24 * 3600_000;
      getDb().prepare(`DELETE FROM queue_tasks WHERE status IN ('done','failed') AND finished_at IS NOT NULL AND finished_at < ?`).run(cutoff);
    } catch { /* best effort */ }
  }

  register(type: string, handler: TaskHandler): void { this.handlers.set(type, handler); }

  enqueue(type: string, payload: Record<string, unknown> = {}, opts: { priority?: number; delayMs?: number; maxAttempts?: number } = {}): string {
    const id = newId('task');
    getDb().prepare(`INSERT INTO queue_tasks(id,type,payload_json,status,priority,attempts,max_attempts,run_after,created_at)
      VALUES(?,?,?,?,?,?,?,?,?)`).run(id, type, JSON.stringify(payload), 'pending', opts.priority ?? 0, 0, opts.maxAttempts ?? 2, now() + (opts.delayMs || 0), now());
    this.emit('enqueued', { id, type });
    setTimeout(() => this.kick(), 20).unref?.();
    return id;
  }

  size(): number {
    const row = getDb().prepare(`SELECT SUM(CASE WHEN status IN ('pending','running') THEN 1 ELSE 0 END) AS c FROM queue_tasks`).get() as { c: number | null };
    return Number(row.c || 0);
  }

  pendingCount(): number {
    return Number((getDb().prepare(`SELECT COUNT(*) AS c FROM queue_tasks WHERE status='pending'`).get() as { c: number }).c);
  }

  runningCounts(): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const type of this.running.values()) counts[type] = (counts[type] || 0) + 1;
    return counts;
  }

  hasPendingOrRunning(type: string): boolean {
    const row = getDb().prepare(`SELECT COUNT(*) AS c FROM queue_tasks WHERE type=? AND status IN ('pending','running')`).get(type) as { c: number };
    return Number(row.c) > 0;
  }

  isPaused(): boolean { return this.paused; }
  pause(): void { this.paused = true; this.emit('paused'); }
  resume(): void { this.paused = false; this.emit('resumed'); this.kick(); }

  start(): void {
    if (this.timer) return;
    this.stopped = false;
    this.timer = setInterval(() => this.kick(), 700);
    this.timer.unref?.();
    this.kick();
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  kick(): void {
    if (this.triggering || this.paused || this.stopped) return;
    this.triggering = true;
    try {
      while (this.running.size < this.maxConcurrent) {
        const task = this.claimNext();
        if (!task) break;
        this.running.set(task.id, task.type);
        void this.execute(task).finally(() => {
          this.running.delete(task.id);
          setTimeout(() => this.kick(), 80).unref?.();
        });
      }
    } finally {
      this.triggering = false;
    }
  }

  private claimNext(): QueueTask | null {
    const database = getDb();
    const counts: Record<string, number> = {};
    for (const type of this.running.values()) counts[type] = (counts[type] || 0) + 1;
    return database.transaction(() => {
      const rows = database.prepare(`SELECT * FROM queue_tasks WHERE status='pending' AND run_after <= ? ORDER BY priority DESC, created_at ASC LIMIT 40`).all(now()) as Record<string, unknown>[];
      for (const row of rows) {
        const type = String(row.type);
        const limit = this.laneLimits[type] ?? this.defaultLaneLimit;
        if ((counts[type] || 0) >= limit) continue;
        const task = mapTask(row);
        const result = database.prepare(`UPDATE queue_tasks SET status='running', started_at=?, attempts=attempts+1 WHERE id=? AND status='pending'`).run(now(), task.id);
        if (Number(result.changes) !== 1) continue;
        counts[type] = (counts[type] || 0) + 1;
        return { ...task, attempts: task.attempts + 1, status: 'running', startedAt: now() };
      }
      return null;
    });
  }

  private async execute(task: QueueTask): Promise<void> {
    const handler = this.handlers.get(task.type);
    if (!handler) {
      getDb().prepare(`UPDATE queue_tasks SET status='failed', finished_at=?, error=? WHERE id=?`).run(now(), `No handler registered for ${task.type}`, task.id);
      this.emit('failed', { task, error: `No handler for ${task.type}` });
      return;
    }
    try {
      this.emit('started', task);
      await handler(task);
      getDb().prepare(`UPDATE queue_tasks SET status='done', finished_at=?, error='' WHERE id=?`).run(now(), task.id);
      this.emit('done', task);
    } catch (err) {
      const message = (err as Error).message || 'Unknown task error';
      if (task.attempts < task.maxAttempts) {
        const delay = Math.min(15 * 60_000, 30_000 * Math.pow(2, task.attempts - 1));
        getDb().prepare(`UPDATE queue_tasks SET status='pending', run_after=?, error=? WHERE id=?`).run(now() + delay, message, task.id);
        logger.warn('queue task failed; retry scheduled', { id: task.id, type: task.type, attempts: task.attempts, delayMs: delay, error: message });
        this.emit('retry', { task, error: message, delayMs: delay });
      } else {
        getDb().prepare(`UPDATE queue_tasks SET status='failed', finished_at=?, error=? WHERE id=?`).run(now(), message, task.id);
        logger.error('queue task failed permanently', { id: task.id, type: task.type, error: message });
        this.emit('failed', { task, error: message });
      }
    }
  }
}
