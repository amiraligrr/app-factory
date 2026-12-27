import { ConfigStore } from '../config/index.js';
import { NetworkManager } from '../network/manager.js';
import { OpencodeClient, OpencodeError } from '../opencode/client.js';
import { BrowserManager } from './browser.js';
import { ResearchSources } from './sources.js';
import { runResearchPipeline, ResearchStoppedError, type ResearchControl } from './pipeline.js';
import { ResourceManager } from '../resource/manager.js';
import { TaskQueue } from '../queue/queue.js';
import {
  activeSession, addEvent, audit, createSession, getSession, listSessions, updateSession,
  type ResearchSession,
} from '../db/research.js';
import { bus } from '../lib/bus.js';
import { logger } from '../lib/logger.js';

export class ResearchService {
  private controls = new Map<string, ResearchControl>();
  private sources: ResearchSources;

  constructor(
    private configStore: ConfigStore,
    private network: NetworkManager,
    private opencode: OpencodeClient,
    private browser: BrowserManager,
    private resources: ResourceManager,
    private queue: TaskQueue,
  ) {
    this.sources = new ResearchSources(network, browser);
    this.queue.register('research_cycle', task => this.executeTask(task.payload));
    this.resources.on('critical', ({ reason }: { reason: string }) => {
      const current = activeSession();
      if (current && current.status === 'running') {
        const control = this.controls.get(current.id);
        if (control) { control.paused = true; updateSession(current.id, { status: 'paused' }); addEvent(current.id, 'resources', 'warning', `Research auto-paused: ${reason}`); bus.emit('research:status', getSession(current.id)); }
        audit('resource-manager', 'research.auto-paused', reason, 'warn');
      }
    });
    this.resources.on('recovered', ({ reason }: { reason: string }) => {
      for (const [sessionId, control] of this.controls) {
        if (control.paused && !control.stopped && getSession(sessionId)?.status === 'paused') {
          control.paused = false;
          updateSession(sessionId, { status: 'running' });
          addEvent(sessionId, 'resources', 'info', `Memory recovered (${reason}). Research resumes.`);
          bus.emit('research:status', getSession(sessionId));
        }
      }
    });
  }

  getSources(): ResearchSources { return this.sources; }

  async start(input: { request?: string; niche?: string; fast?: boolean }): Promise<ResearchSession> {
    if (this.configStore.get().app.paused) throw new Error('AppFactory در حالت توقف کامل است؛ ابتدا از کنترل رم «شروع مجدد» را بزن.');
    const existing = activeSession();
    if (existing) throw new Error(`Research is already ${existing.status} (${existing.id}). Pause or stop it first.`);
    if (this.queue.size() >= 5) throw new Error('Task queue is full; wait for current tasks to finish.');
    const latest = this.resources.getLatest() || this.resources.sampleOnce();
    if (latest.level === 'critical') throw new Error(`Memory is critical (${latest.availableMb} MB available). Research will not start until memory recovers.`);

    const connection = await this.opencode.testConnection();
    if (!connection.ok) throw new Error(`OpenCode is not ready: ${connection.error || 'model unavailable'}. Complete the OpenCode setup step first.`);
    const health = await this.network.healthCheck(true);
    if (!health.ok) throw new Error(`Psiphon proxy is not healthy: ${health.error || 'unknown error'}. Research cannot use direct fallback.`);

    const title = input.niche?.trim()
      ? `Research: ${input.niche.trim()}`
      : input.request?.trim()
        ? `Research: ${input.request.trim().slice(0, 70)}`
        : `Autonomous discovery · ${new Date().toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`;
    const session = createSession({
      title,
      query: input.request || input.niche || '',
      options: { niche: input.niche || '', request: input.request || '', fast: Boolean(input.fast) },
    });
    updateSession(session.id, { status: 'queued', phase: 'queued', startedAt: null });
    addEvent(session.id, 'queued', 'info', 'Research cycle queued. A single heavy task runs at a time to protect memory.');
    audit('owner', 'research.queued', `${session.id} ${title}`);
    this.queue.enqueue('research_cycle', { sessionId: session.id }, { priority: 10, maxAttempts: 1 });
    bus.emit('research:status', getSession(session.id));
    return getSession(session.id)!;
  }

  private async executeTask(payload: Record<string, unknown>): Promise<void> {
    const sessionId = String(payload.sessionId || '');
    const session = getSession(sessionId);
    if (!session) throw new Error(`Research session ${sessionId} not found`);
    if (session.status === 'stopped') return;
    const control: ResearchControl = { sessionId, paused: false, stopped: false, ocSessionId: session.opencodeSessionId || '', waiters: [] };
    this.controls.set(sessionId, control);
    updateSession(sessionId, { status: 'running', error: '' });
    bus.emit('research:status', getSession(sessionId));
    try {
      const result = await runResearchPipeline({
        configStore: this.configStore,
        network: this.network,
        browser: this.browser,
        opencode: this.opencode,
        resources: this.resources,
        control,
        sources: this.sources,
      });
      addEvent(sessionId, 'completed', 'info', result.summary);
      audit('idea-hunter', 'research.completed', result.summary);
      bus.emit('research:status', getSession(sessionId));
    } catch (err) {
      if (err instanceof ResearchStoppedError || control.stopped) {
        updateSession(sessionId, { status: 'stopped', phase: 'stopped', finishedAt: Date.now(), summary: 'Stopped by owner.', error: '' });
        addEvent(sessionId, 'stopped', 'warning', 'Research stopped by owner.');
        audit('owner', 'research.stopped', sessionId, 'warn');
        bus.emit('research:status', getSession(sessionId));
        return;
      }
      const e = err as Error;
      const kind = e instanceof OpencodeError ? e.kind : 'error';
      const message = `Research failed (${kind}): ${e.message}`;
      updateSession(sessionId, { status: 'failed', phase: 'failed', finishedAt: Date.now(), error: message.slice(0, 2000), summary: 'Research did not complete. See the error and event log for what remains unverified.' });
      addEvent(sessionId, 'failed', 'error', message, { kind });
      audit('idea-hunter', 'research.failed', message.slice(0, 1000), 'error');
      logger.error('research failed', { sessionId, error: e.message, kind });
      bus.emit('research:status', getSession(sessionId));
      throw err;
    } finally {
      this.controls.delete(sessionId);
    }
  }

  pause(): ResearchSession {
    const current = activeSession();
    if (!current) throw new Error('No active research to pause');
    if (current.status !== 'running' && current.status !== 'queued') throw new Error(`Cannot pause a ${current.status} session`);
    const control = this.controls.get(current.id);
    if (control) control.paused = true;
    updateSession(current.id, { status: 'paused' });
    addEvent(current.id, 'paused', 'info', 'Research paused by owner.');
    audit('owner', 'research.paused', current.id);
    bus.emit('research:status', getSession(current.id));
    return getSession(current.id)!;
  }

  resume(): ResearchSession {
    const current = activeSession();
    if (!current) throw new Error('No paused research to resume');
    if (current.status !== 'paused') throw new Error(`Cannot resume a ${current.status} session`);
    const control = this.controls.get(current.id);
    if (!control && current.status === 'paused') {
      // The process restarted while paused. Requeue the same session.
      updateSession(current.id, { status: 'queued' });
      this.queue.enqueue('research_cycle', { sessionId: current.id }, { priority: 10, maxAttempts: 1 });
      addEvent(current.id, 'queued', 'info', 'Research resumed from settings after a core restart; requeued.');
      bus.emit('research:status', getSession(current.id));
      return getSession(current.id)!;
    }
    if (control) control.paused = false;
    updateSession(current.id, { status: 'running' });
    addEvent(current.id, 'running', 'info', 'Research resumed by owner.');
    audit('owner', 'research.resumed', current.id);
    bus.emit('research:status', getSession(current.id));
    return getSession(current.id)!;
  }

  async stop(): Promise<ResearchSession> {
    const current = activeSession();
    if (!current) throw new Error('No active research to stop');
    const control = this.controls.get(current.id);
    if (control) {
      control.stopped = true;
      control.paused = false;
      for (const wake of control.waiters.splice(0)) wake();
      if (control.ocSessionId) await this.opencode.cancel(control.ocSessionId);
    }
    updateSession(current.id, { status: 'stopped', phase: 'stopped', finishedAt: Date.now(), summary: 'Stopped by owner.' });
    addEvent(current.id, 'stopped', 'warning', 'Stop requested by owner.');
    audit('owner', 'research.stop-requested', current.id, 'warn');
    bus.emit('research:status', getSession(current.id));
    return getSession(current.id)!;
  }

  current(): ResearchSession | null { return activeSession(); }
  history(limit = 30): ResearchSession[] { return listSessions(limit); }
  get(sessionId: string): ResearchSession | null { return getSession(sessionId); }
  isRunning(): boolean { return activeSession()?.status === 'running'; }
}
