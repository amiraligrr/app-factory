import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { z } from 'zod';
import { ConfigStore, maskConfig, paths } from '../config/index.js';
import type { AppSecrets } from '../config/index.js';
import type { ResourceManager } from '../resource/manager.js';
import type { NetworkManager } from '../network/manager.js';
import type { OpencodeClient } from '../opencode/client.js';
import type { ResearchService } from '../research/service.js';
import type { TelegramBot } from '../telegram/bot.js';
import type { TaskQueue } from '../queue/queue.js';
import type { BuildService } from '../build/service.js';
import type { BrowserManager } from '../research/browser.js';
import type { ArionClient, ArionTestResult } from '../arion/client.js';
import type { MyketClient } from '../myket/client.js';
import type { MyketDeployService } from '../myket/deploy.js';
import type { AutoPilotService } from '../autopilot/service.js';
import type { SelfImproveService } from '../evolution/service.js';
import type { SecretRequestsService } from '../requests/service.js';
import type { KeyAgentService } from '../requests/agent.js';
import type { AppUpgradeService } from '../apps/upgrader.js';
import { getDb, now } from '../db/index.js';
import {
  activeSession, audit, candidateStats, getCandidate, getSession, listAudit, listCandidates, listEvents,
  listProblems, listSessions, listSources, queueStats, recentEvents, updateCandidateStatus, type CandidateStatus,
} from '../db/research.js';
import { activeBuild, buildStats, getBuild, listBuildEvents, listBuilds } from '../db/builds.js';
import { appendExportedUpdate, archiveExportedApp, exportAsset, getExportedApp, listExportedApps, updateExportedArionMeta, updateExportedStoreMeta } from '../build/exports.js';
import { analyzeAppUpdate, fetchStoreReviews, reviewsToText } from '../apps/updates.js';
import { topicOf } from '../research/memory.js';
import { bus } from '../lib/bus.js';
import { logger } from '../lib/logger.js';
import { runDiagnostics } from '../diagnostics/index.js';
import type { NetworkService } from '../network/service.js';
import type { CentralSyncService } from '../network/central-sync.js';
import { decidePricing } from '../monetization/pricing.js';
import { detectSystemProfile, effectiveBuildAgents } from '../system/profile.js';

export interface ServerDeps {
  configStore: ConfigStore;
  resources: ResourceManager;
  network: NetworkManager;
  opencode: OpencodeClient;
  research: ResearchService;
  telegram: TelegramBot;
  queue: TaskQueue;
  browser: BrowserManager;
  builds: BuildService;
  arion: ArionClient;
  myket: MyketClient;
  myketDeploy: MyketDeployService;
  autopilot: AutoPilotService;
  evolution: SelfImproveService;
  requests: SecretRequestsService;
  keyAgent: KeyAgentService;
  upgrader: AppUpgradeService;
  networkService: NetworkService;
  centralSync?: CentralSyncService;
}

const startedAt = Date.now();
const VERSION = '0.1.0';

function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function errorBody(message: string, code = 'bad_request') {
  return { error: { message, code } };
}

function safeReportPath(filePath: string): string | null {
  try {
    const resolved = fs.realpathSync(filePath);
    const root = fs.realpathSync(paths.reportsDir);
    if (!resolved.startsWith(root + path.sep)) return null;
    return resolved;
  } catch { return null; }
}

export async function createServer(deps: ServerDeps): Promise<FastifyInstance> {
  const { configStore, resources, network, opencode, research, telegram, queue, browser, builds, arion, myket, myketDeploy, autopilot, evolution, requests, keyAgent, upgrader, networkService, centralSync } = deps;
  const app = Fastify({
    logger: false,
    bodyLimit: 512 * 1024,
    requestTimeout: 120_000,
    disableRequestLogging: true,
    trustProxy: false,
  });

  await app.register(cors, {
    origin: ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:1420', 'http://127.0.0.1:1420', 'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'],
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['content-type', 'x-appfactory-token', 'authorization'],
    maxAge: 600,
  });
  await app.register(rateLimit, { max: 900, timeWindow: 60_000, allowList: ['127.0.0.1'], errorResponseBuilder: () => errorBody('Too many requests', 'rate_limited') });

  app.addHook('onSend', async (_req, reply, payload) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('cache-control', 'no-store');
    reply.header('referrer-policy', 'no-referrer');
    return payload;
  });

  app.addHook('onRequest', async (req, reply) => {
    if (req.method === 'OPTIONS') return;
    if (req.url === '/api/health' || req.url.startsWith('/api/health?')) return;
    if (req.url === '/api/worker/register' || req.url.startsWith('/api/worker/')) return;
    const header = req.headers['x-appfactory-token'];
    const bearer = req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7) : '';
    const queryToken = typeof (req.query as { token?: string } | undefined)?.token === 'string' ? (req.query as { token: string }).token : '';
    const supplied = (Array.isArray(header) ? header[0] : header) || bearer || queryToken;
    const expected = configStore.getSecrets().apiToken;
    if (!supplied || !safeEqual(supplied, expected)) {
      await reply.code(401).send(errorBody('Unauthorized local client. Start AppFactory with start.sh to refresh its runtime token.', 'unauthorized'));
    }
  });

  app.setErrorHandler((error, _req, reply) => {
    const err = error as Error & { statusCode?: number; validation?: unknown };
    const status = err.statusCode || 500;
    if (status >= 500) logger.error('api error', { error: err.message, stack: err.stack?.split('\n').slice(0, 4) });
    if (err.validation) {
      return reply.code(400).send(errorBody(err.message, 'validation_error'));
    }
    return reply.code(status).send(errorBody(status >= 500 ? 'Internal server error' : err.message, status >= 500 ? 'internal_error' : 'bad_request'));
  });

  let opencodeCache: { at: number; result: Awaited<ReturnType<OpencodeClient['testConnection']>> } | null = null;
  const opencodeTest = async (force = false) => {
    if (!force && opencodeCache && Date.now() - opencodeCache.at < 20_000) return opencodeCache.result;
    const result = await opencode.testConnection();
    opencodeCache = { at: Date.now(), result };
    return result;
  };

  const overview = async () => {
    const snapshot = resources.sampleOnce();
    const config = configStore.get();
    const current = activeSession();
    const connection = await opencodeTest();
    const candidate = candidateStats();
    const sessions = listSessions(1);
    return {
      core: { version: VERSION, status: 'online', pid: process.pid, uptimeSec: Math.floor((Date.now() - startedAt) / 1000), startedAt, setupComplete: config.app.setupComplete, paused: Boolean(config.app.paused) },
      model: { provider: config.opencode.provider, model: config.opencode.model, variant: config.opencode.variant, connected: connection.ok, version: connection.version, error: connection.error },
      opencode: connection,
      network: { health: network.getHealth(), proxy: network.proxyLabel, psiphonProcess: network.isPsiphonProcessRunning(), storePolicy: config.network.storePolicy },
      telegram: telegram.status(),
      resource: snapshot,
      research: current,
      queue: { ...queueStats(), size: queue.size() },
      stats: { candidates: candidate.total, approved: candidate.approved, rejected: candidate.rejected, avgScore: candidate.avgScore, sessions: sessions[0] ? sessions[0].sourceCount ?? 0 : 0 },
      latestIdeas: listCandidates({ limit: 5, sort: 'score' }),
      latestBuild: activeBuild(),
      buildStats: buildStats(),
      recentEvents: recentEvents(8),
      browser: { available: browser.isAvailable(), running: browser.isRunning(), profile: browser.getProfileDir() },
      autopilot: autopilot.status(),
      deploy: myketDeploy.status(),
      upgrader: upgrader.status(),
      requests: { ...requests.status(), agent: keyAgent.status() },
      evolution: { enabled: config.evolution.enabled, version: evolution.status().genome.version, updatedAt: evolution.status().genome.updatedAt, summary: evolution.status().genome.summary, running: evolution.status().running, lastError: evolution.status().lastError },
      setup: config.app,
      system: detectSystemProfile(),
      distributed: networkService.overview(),
    };
  };

  app.get('/api/health', async () => ({ ok: true, version: VERSION, pid: process.pid, uptimeSec: Math.floor((Date.now() - startedAt) / 1000), setupComplete: configStore.get().app.setupComplete }));
  app.get('/api/overview', async () => overview());
  app.get('/api/metrics', async () => ({ resource: resources.sampleOnce(), queue: { ...queueStats(), size: queue.size() } }));
  app.get('/api/config', async () => ({ config: maskConfig(configStore.get(), configStore.getSecrets()), paths: { configDir: paths.configDir, dataDir: paths.dataDir } }));

  const secretKeys = ['telegramBotToken', 'opencodePassword', 'proxyUsername', 'proxyPassword', 'arionOwnerUsername', 'arionOwnerPassword', 'myketAppTokens', 'myketBillingKeys', 'myketPanelUsername', 'myketPanelPassword'] as const;
  const configUpdateSchema = z.object({
    opencode: z.record(z.string(), z.unknown()).optional(),
    telegram: z.record(z.string(), z.unknown()).optional(),
    network: z.record(z.string(), z.unknown()).optional(),
    resources: z.record(z.string(), z.unknown()).optional(),
    research: z.record(z.string(), z.unknown()).optional(),
    autopilot: z.record(z.string(), z.unknown()).optional(),
    evolution: z.record(z.string(), z.unknown()).optional(),
    arion: z.record(z.string(), z.unknown()).optional(),
    myket: z.record(z.string(), z.unknown()).optional(),
    ui: z.record(z.string(), z.unknown()).optional(),
    app: z.record(z.string(), z.unknown()).optional(),
    distributed: z.record(z.string(), z.unknown()).optional(),
    secrets: z.record(z.string(), z.unknown()).optional(),
  }).strict();

  app.put('/api/config', async (req, reply) => {
    const parsed = configUpdateSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send(errorBody(parsed.error.issues[0]?.message || 'Invalid configuration'));
    const patch = parsed.data;
    if ((patch as { server?: unknown }).server) return reply.code(400).send(errorBody('Server binding changes require a restart and are not editable here'));
    const secretPatch: Partial<AppSecrets> = {};
    const secrets = (patch.secrets || {}) as Record<string, unknown>;
    for (const key of secretKeys) {
      if (typeof secrets[key] === 'string') (secretPatch as Record<string, string>)[key] = (secrets[key] as string).trim();
    }
    try {
      configStore.update({ opencode: patch.opencode, telegram: patch.telegram, network: patch.network, resources: patch.resources, research: patch.research, autopilot: patch.autopilot, evolution: patch.evolution, arion: patch.arion, myket: patch.myket, ui: patch.ui, app: patch.app, distributed: patch.distributed }, secretPatch);
    } catch (err) {
      return reply.code(400).send(errorBody(`Configuration rejected: ${(err as Error).message}`));
    }
    const updated = configStore.get();
    resources.setConfig(updated.resources);
    const effectiveAgents = effectiveBuildAgents(updated.autopilot);
    queue.setBuildConcurrency(effectiveAgents);
    opencode.setMaxActive(effectiveAgents + 2);
    void callRunner('/capacity', 10_000, { maxConcurrentBuilds: effectiveAgents });
    void autopilot.tick();
    network.refreshInterval();
    browser.stop();
    opencodeCache = null;
    arionTestCache = null;
    audit('owner', 'settings.updated', Object.keys(patch).filter(k => k !== 'secrets').join(','));
    return { ok: true, config: maskConfig(updated, configStore.getSecrets()) };
  });

  // ---------- ARION owner connection ----------
  let arionTestCache: { at: number; result: ArionTestResult } | null = null;
  const arionTest = async (force = false, override?: { username?: string; password?: string; baseUrl?: string }): Promise<ArionTestResult> => {
    if (!force && !override && arionTestCache && Date.now() - arionTestCache.at < 60_000) return arionTestCache.result;
    const result = await arion.testConnection(override);
    if (!override) arionTestCache = { at: Date.now(), result };
    return result;
  };
  const arionStatus = async (force = false) => {
    const cfg = configStore.get().arion;
    const secrets = configStore.getSecrets();
    const hasCredentials = Boolean(secrets.arionOwnerUsername && secrets.arionOwnerPassword);
    const connection = hasCredentials ? await arionTest(force) : null;
    return {
      enabled: cfg.enabled,
      baseUrl: cfg.baseUrl,
      autoRegister: cfg.autoRegister,
      autoSchema: cfg.autoSchema,
      defaultCategory: cfg.defaultCategory,
      hasCredentials,
      ownerUsername: secrets.arionOwnerUsername || '',
      connection,
    };
  };
  app.get('/api/arion/status', async (req) => {
    const force = (req.query as { refresh?: string } | undefined)?.refresh === '1';
    return arionStatus(force);
  });
  app.post('/api/arion/test', async (req) => {
    const body = (req.body || {}) as { username?: unknown; password?: unknown; baseUrl?: unknown };
    const override: { username?: string; password?: string; baseUrl?: string } = {};
    if (typeof body.username === 'string' && body.username.trim()) override.username = body.username.trim();
    if (typeof body.password === 'string' && body.password) override.password = body.password;
    if (typeof body.baseUrl === 'string' && body.baseUrl.trim()) override.baseUrl = body.baseUrl.trim();
    const hasOverride = Object.keys(override).length > 0;
    const result = await arionTest(true, hasOverride ? override : undefined);
    if (!hasOverride && result.ok) arionTestCache = { at: Date.now(), result };
    return result;
  });

  // ---------- setup ----------
  app.post('/api/setup/step', async (req) => {
    const body = (req.body || {}) as { step?: number };
    const step = Math.max(1, Math.min(10, Number(body.step) || 1));
    configStore.update({ app: { setupStep: step } });
    return { ok: true, step };
  });
  app.post('/api/setup/complete', async () => {
    configStore.update({ app: { setupComplete: true, setupStep: 10 } });
    audit('owner', 'setup.completed', 'First-run wizard completed');
    if (configStore.get().telegram.enabled) await telegram.start();
    return { ok: true, setupComplete: true };
  });
  app.post('/api/setup/test-opencode', async () => opencodeTest(true));
  app.post('/api/setup/test-model', async () => opencodeTest(true));
  app.post('/api/setup/test-telegram', async (req) => {
    const body = (req.body || {}) as { botToken?: string; ownerUserId?: string; sendTest?: boolean };
    const secretPatch: Partial<AppSecrets> = {};
    if (typeof body.botToken === 'string' && body.botToken.trim()) secretPatch.telegramBotToken = body.botToken.trim();
    if (typeof body.ownerUserId === 'string' && body.ownerUserId.trim()) {
      if (!/^\d{5,15}$/.test(body.ownerUserId.trim())) throw new Error('Telegram user ID must be 5–15 digits');
      configStore.update({ telegram: { ownerUserId: body.ownerUserId.trim() } }, secretPatch);
    } else if (Object.keys(secretPatch).length) {
      configStore.update({}, secretPatch);
    }
    const connection = await telegram.testConnection();
    let sent: { ok: boolean; error: string | null } | null = null;
    if (connection.ok && body.sendTest) sent = await telegram.sendTestMessage();
    return { ...connection, sent };
  });
  app.post('/api/setup/detect-proxy', async () => network.detect());
  app.post('/api/setup/test-network', async () => ({ health: await network.healthCheck(true), leak: await network.leakTest() }));
  app.post('/api/setup/diagnostics', async () => runDiagnostics({ ...deps }, { quick: false }));

  // ---------- master control (RAM guard / stop everything) ----------
  const callRunner = async (pathname: string, timeoutMs = 30_000, payload: Record<string, unknown> = {}): Promise<unknown> => {
    const runnerUrl = (configStore.get().build.runnerUrl || 'http://127.0.0.1:4790').replace(/\/$/, '');
    try {
      const res = await fetch(`${runnerUrl}${pathname}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-appfactory-token': configStore.getSecrets().apiToken },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(timeoutMs),
      });
      return await res.json().catch(() => ({ ok: res.ok }));
    } catch (err) { return { ok: false, error: (err as Error).message }; }
  };

  app.get('/api/system/profile', async () => {
    const profile = detectSystemProfile();
    const cfg = configStore.get();
    return {
      ok: true,
      profile,
      applied: {
        autoScale: cfg.autopilot.autoScale !== false,
        effectiveAgents: effectiveBuildAgents(cfg.autopilot),
        configuredMaxConcurrentBuilds: cfg.autopilot.maxConcurrentBuilds,
        queueBuildLanes: queue.buildConcurrency(),
        thresholds: cfg.resources,
      },
    };
  });

  app.post('/api/system/autotune', async () => {
    const profile = detectSystemProfile();
    configStore.update({
      autopilot: { autoScale: true, maxConcurrentBuilds: profile.recommendedAgents },
      resources: profile.recommendedThresholds,
    });
    const updated = configStore.get();
    resources.setConfig(updated.resources);
    const effective = effectiveBuildAgents(updated.autopilot);
    queue.setBuildConcurrency(effective);
    opencode.setMaxActive(effective + 2);
    const runner = await callRunner('/capacity', 10_000, { maxConcurrentBuilds: effective });
    audit('owner', 'system.autotune', `agents=${effective} cpus=${profile.cpuThreads} ram=${profile.totalMemMb} os=${profile.osName}`);
    void autopilot.tick();
    return {
      ok: true,
      profile,
      applied: { autoScale: true, effectiveAgents: effective, thresholds: profile.recommendedThresholds },
      runner,
    };
  });
  app.post('/api/control/stop-all', async () => {
    configStore.update({ app: { paused: true }, autopilot: { enabled: false } });
    queue.pause();
    try { await research.stop(); } catch { /* already idle */ }
    let cancelled = 0;
    for (const build of listBuilds(50).filter(item => ['queued', 'planning', 'scaffolding', 'coding', 'building'].includes(item.status))) {
      try { await builds.cancel(build.id); cancelled++; } catch { /* ignore */ }
    }
    const freed = await callRunner('/memory/free', 50_000);
    audit('owner', 'control.stop_all', `cancelled=${cancelled}`);
    return { ok: true, paused: true, cancelledBuilds: cancelled, memory: freed };
  });
  app.post('/api/control/start', async () => {
    configStore.update({ app: { paused: false }, autopilot: { enabled: true } });
    queue.resume();
    audit('owner', 'control.start', 'resumed');
    void autopilot.tick();
    return { ok: true, paused: false };
  });
  app.post('/api/control/free-memory', async () => {
    const freed = await callRunner('/memory/free', 50_000);
    audit('owner', 'control.free_memory', 'freed');
    return { ok: true, memory: freed };
  });
  app.post('/api/control/ensure-opencode', async () => {
    const result = await callRunner('/opencode/ensure', 40_000);
    return { ok: true, opencode: result };
  });

  // ---------- distributed worker network ----------
  const workerTokenFrom = (req: FastifyRequest, body?: Record<string, unknown>): string => {
    const header = req.headers['x-worker-token'];
    return (Array.isArray(header) ? header[0] : header) || String(body?.deviceToken || body?.workerToken || '');
  };

  app.post('/api/worker/register', async (req, reply) => {
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const result = networkService.registerWorker(body, req.ip || '');
      return result;
    } catch (err) {
      const e = err as Error & { statusCode?: number };
      return reply.code(e.statusCode || 400).send(errorBody(e.message || 'Worker registration failed', 'worker_register_failed'));
    }
  });

  app.post('/api/worker/:id/heartbeat', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      return networkService.heartbeat(id, workerTokenFrom(req, body), body);
    } catch (err) {
      const e = err as Error & { statusCode?: number };
      return reply.code(e.statusCode || 400).send(errorBody(e.message, 'worker_auth_failed'));
    }
  });

  app.post('/api/worker/:id/claim', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      return networkService.claimTask(id, workerTokenFrom(req, body), body);
    } catch (err) {
      const e = err as Error & { statusCode?: number };
      return reply.code(e.statusCode || 400).send(errorBody(e.message, 'worker_claim_failed'));
    }
  });

  app.post('/api/worker/:id/tasks/:taskId/progress', async (req, reply) => {
    const { id, taskId } = req.params as { id: string; taskId: string };
    const body = (req.body || {}) as Record<string, unknown>;
    try { return networkService.updateTaskProgress(id, workerTokenFrom(req, body), taskId, body); }
    catch (err) { const e = err as Error & { statusCode?: number }; return reply.code(e.statusCode || 400).send(errorBody(e.message, 'worker_progress_failed')); }
  });

  app.post('/api/worker/:id/tasks/:taskId/complete', async (req, reply) => {
    const { id, taskId } = req.params as { id: string; taskId: string };
    const body = (req.body || {}) as Record<string, unknown>;
    try { return networkService.completeTask(id, workerTokenFrom(req, body), taskId, body); }
    catch (err) { const e = err as Error & { statusCode?: number }; return reply.code(e.statusCode || 400).send(errorBody(e.message, 'worker_complete_failed')); }
  });

  app.post('/api/worker/:id/tasks/:taskId/fail', async (req, reply) => {
    const { id, taskId } = req.params as { id: string; taskId: string };
    const body = (req.body || {}) as Record<string, unknown>;
    try { return networkService.failTask(id, workerTokenFrom(req, body), taskId, body); }
    catch (err) { const e = err as Error & { statusCode?: number }; return reply.code(e.statusCode || 400).send(errorBody(e.message, 'worker_fail_failed')); }
  });

  app.post('/api/worker/:id/sync', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as Record<string, unknown>;
    try { return networkService.syncFromWorker(id, workerTokenFrom(req, body), body); }
    catch (err) { const e = err as Error & { statusCode?: number }; return reply.code(e.statusCode || 400).send(errorBody(e.message, 'worker_sync_failed')); }
  });

  app.get('/api/central/status', async () => ({ ok: true, status: centralSync ? centralSync.status() : { configured: false } }));
  app.post('/api/central/sync', async () => ({ ok: true, result: centralSync ? await centralSync.syncNow('api') : { ok: false, error: 'central sync not configured' }, status: centralSync ? centralSync.status() : null }));
  app.get('/api/network/overview', async () => networkService.overview());
  app.get('/api/network/workers', async () => ({ workers: networkService.listWorkers(), stats: networkService.workerStats() }));
  app.get('/api/network/workers/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const worker = networkService.getWorker(id);
    if (!worker) return reply.code(404).send(errorBody('Worker not found', 'worker_not_found'));
    const tasks = networkService.listTasks({ workerId: id, limit: 50 });
    const history = networkService.getWorkerHistory(id, 80);
    return { worker, tasks, history };
  });
  app.patch('/api/network/workers/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = (req.body || {}) as { name?: string; roles?: string[]; maxAgents?: number };
    try { return networkService.updateWorker(id, body); }
    catch (err) { const e = err as Error & { statusCode?: number }; return reply.code(e.statusCode || 400).send(errorBody(e.message, 'worker_update_failed')); }
  });
  app.post('/api/network/workers/:id/rotate-token', async (req, reply) => {
    const { id } = req.params as { id: string };
    try { return networkService.rotateWorkerToken(id); }
    catch (err) { const e = err as Error & { statusCode?: number }; return reply.code(e.statusCode || 400).send(errorBody(e.message, 'worker_rotate_failed')); }
  });
  app.post('/api/network/workers/:id/revoke', async (req, reply) => {
    const { id } = req.params as { id: string };
    try { return networkService.revokeWorker(id); }
    catch (err) { const e = err as Error & { statusCode?: number }; return reply.code(e.statusCode || 400).send(errorBody(e.message, 'worker_revoke_failed')); }
  });
  app.delete('/api/network/workers/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    try { return networkService.removeWorker(id); }
    catch (err) { const e = err as Error & { statusCode?: number }; return reply.code(e.statusCode || 400).send(errorBody(e.message, 'worker_remove_failed')); }
  });
  app.get('/api/network/enrollment', async () => ({ tokens: networkService.listEnrollmentTokens() }));
  app.post('/api/network/enrollment', async (req) => {
    const body = (req.body || {}) as { label?: string; ttlHours?: number };
    const created = networkService.createEnrollmentToken(String(body.label || 'Worker enrollment'), Number(body.ttlHours || 24), 'owner');
    return { ok: true, ...created };
  });
  app.delete('/api/network/enrollment/:id', async (req) => {
    const { id } = req.params as { id: string };
    return { ok: networkService.revokeEnrollmentToken(id) };
  });
  app.get('/api/network/tasks', async (req) => {
    const q = (req.query || {}) as Record<string, string | undefined>;
    return { tasks: networkService.listTasks({ status: q.status, workerId: q.workerId, projectId: q.projectId, role: q.role, limit: Number(q.limit || 200) }), stats: networkService.taskStats() };
  });
  app.post('/api/network/tasks', async (req, reply) => {
    const body = (req.body || {}) as Record<string, unknown>;
    try {
      const result = networkService.createTask({
        projectId: body.projectId ? String(body.projectId) : undefined,
        role: String(body.role || 'maintenance'),
        title: body.title ? String(body.title) : undefined,
        prompt: body.prompt ? String(body.prompt) : undefined,
        payload: body.payload && typeof body.payload === 'object' ? body.payload as Record<string, unknown> : {},
        priority: Number(body.priority ?? 50),
        resourceClass: body.resourceClass as 'light' | 'medium' | 'heavy' | undefined,
        requiredRoles: Array.isArray(body.requiredRoles) ? body.requiredRoles.map(String) : undefined,
        idempotencyKey: body.idempotencyKey ? String(body.idempotencyKey) : undefined,
        dependsOn: Array.isArray(body.dependsOn) ? body.dependsOn.map(String) : undefined,
        maxAttempts: Number(body.maxAttempts || 2),
        source: body.source ? String(body.source) : 'owner',
      });
      return { ok: true, ...result };
    } catch (err) { return reply.code(400).send(errorBody((err as Error).message, 'task_create_failed')); }
  });
  app.post('/api/network/tasks/:id/cancel', async (req, reply) => {
    const { id } = req.params as { id: string };
    try { return networkService.cancelTask(id); }
    catch (err) { const e = err as Error & { statusCode?: number }; return reply.code(e.statusCode || 400).send(errorBody(e.message, 'task_cancel_failed')); }
  });
  app.post('/api/network/dispatch', async (req, reply) => {
    const body = (req.body || {}) as { candidateId?: string };
    const db = getDb();
    const cand = body.candidateId ? db.prepare(`SELECT * FROM candidates WHERE id=?`).get(body.candidateId) as Record<string, unknown> | undefined : undefined;
    if (!cand) return reply.code(404).send(errorBody('Candidate not found', 'candidate_not_found'));
    const project = networkService.upsertProject({
      id: `prj_${String(cand.id).replace(/^cand_/, '')}`, candidateId: String(cand.id),
      title: String(cand.title || ''), appName: String(cand.title || '').slice(0, 24),
      status: 'idea', stage: 'dispatched', sourceNodeId: 'network',
      originalIdea: [cand.concept, cand.problem].filter(Boolean).join(' — '), improvedIdea: String(cand.solution || ''),
      problem: String(cand.problem || ''), solution: String(cand.solution || ''), targetAudience: String(cand.target_users || ''),
      score: Number(cand.total_score || 0), metadata: { candidateTitle: String(cand.title || '') },
    }, { nodeId: 'central', eventMessage: 'ایده برای پردازش در شبکهٔ توزیع‌شده ارسال شد' });
    db.prepare(`UPDATE candidates SET status='approved', updated_at=? WHERE id=?`).run(now(), String(cand.id));
    const task = networkService.createTask({ projectId: project.id, role: 'idea_validation', title: `اعتبارسنجی ایده: ${project.title}`, priority: 65, idempotencyKey: `validation:${project.id}`, source: 'owner' });
    return { ok: true, project, task };
  });
  app.post('/api/network/scheduler/tick', async () => ({ ok: true, ...networkService.scheduleBacklog() }));
  app.post('/api/network/migrate', async () => ({ ok: true, ...networkService.migrateLegacyData() }));
  app.get('/api/projects', async (req) => {
    const q = (req.query || {}) as Record<string, string | undefined>;
    const projects = networkService.listProjects({ status: q.status, search: q.search, limit: Number(q.limit || 200), offset: Number(q.offset || 0) });
    return { projects, stats: networkService.projectStats() };
  });
  app.get('/api/projects/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const project = networkService.getProject(id);
    if (!project) return reply.code(404).send(errorBody('Project not found', 'project_not_found'));
    return { project };
  });
  app.post('/api/projects', async (req) => {
    const body = (req.body || {}) as Record<string, unknown>;
    const project = networkService.upsertProject(body, { nodeId: 'central', eventMessage: 'پروژه به‌صورت دستی ثبت شد' });
    return { ok: true, project };
  });
  app.patch('/api/projects/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const existing = networkService.getProject(id);
    if (!existing) return reply.code(404).send(errorBody('Project not found', 'project_not_found'));
    const body = (req.body || {}) as Record<string, unknown>;
    const project = networkService.upsertProject({ ...body, id }, { nodeId: 'owner' });
    return { ok: true, project };
  });
  app.get('/api/analytics', async () => networkService.analytics());
  app.get('/api/activity', async (req) => {
    const q = (req.query || {}) as { limit?: string };
    return { items: networkService.listActivity(Number(q.limit || 100)) };
  });
  app.post('/api/pricing/estimate', async (req) => {
    const body = (req.body || {}) as Record<string, unknown>;
    return { pricing: decidePricing({ appName: String(body.appName || ''), category: String(body.category || 'utility'), score: Number(body.score || 60), features: Array.isArray(body.features) ? body.features.map(String) : [], hasIap: Boolean(body.hasIap) }) };
  });

  // ---------- credential requests / questionnaire ----------
  app.get('/api/upgrader/status', async () => ({ ok: true, upgrader: upgrader.status() }));
  app.post('/api/upgrader/tick', async () => { await upgrader.tick(true); return { ok: true, upgrader: upgrader.status() }; });
  app.get('/api/requests/agent/status', async () => ({ ok: true, agent: keyAgent.status() }));
  app.post('/api/requests/agent/run', async () => { await keyAgent.tick(true); return { ok: true, agent: keyAgent.status() }; });
  app.post('/api/requests/:id/agent', async (req, reply) => {
    const result = keyAgent.triggerRequest((req.params as { id: string }).id);
    if (!result.ok) return reply.code(409).send(errorBody(result.message, 'key_agent_not_started'));
    return { ok: true, message: result.message };
  });
  app.get('/api/requests', async (req) => {
    const query = req.query as { status?: string; packageName?: string };
    return { ok: true, requests: requests.list({ status: query.status, packageName: query.packageName }), counts: requests.status(), agent: keyAgent.status() };
  });
  app.post('/api/requests', async (req) => {
    const body = (req.body || {}) as { provider?: string; appName?: string; packageName?: string; reason?: string };
    if (!body.packageName || !body.appName) throw new Error('نام اپ و پکیج الزامی است');
    const provider = ['tapsell', 'myket_billing', 'custom_api', 'arion', 'store'].includes(String(body.provider)) ? body.provider as 'tapsell' : 'custom_api';
    const request = requests.ensure({ provider, appName: body.appName, packageName: body.packageName, reason: body.reason });
    return { ok: true, request };
  });
  app.post('/api/requests/:id/answer', async (req) => {
    const body = (req.body || {}) as { answers?: Record<string, unknown>; note?: string };
    const request = requests.answer((req.params as { id: string }).id, body.answers || {}, body.note || '');
    return { ok: true, request };
  });
  app.post('/api/requests/:id/skip', async (req) => {
    return { ok: true, request: requests.skip((req.params as { id: string }).id) };
  });

  // ---------- autopilot ----------
  app.get('/api/autopilot', async () => ({ ok: true, autopilot: autopilot.status() }));
  app.post('/api/autopilot/tick', async () => { await autopilot.tick(); return { ok: true, autopilot: autopilot.status() }; });

  // ---------- self-evolution (self-improvement loop) ----------
  app.get('/api/evolution', async () => ({ ok: true, evolution: evolution.status() }));
  app.post('/api/evolution/run', async (_req, reply) => {
    try {
      const genome = await evolution.run('manual');
      return { ok: true, evolution: evolution.status(), genome };
    } catch (err) {
      return reply.code(409).send(errorBody((err as Error).message, 'evolution_failed'));
    }
  });

  // ---------- research ----------
  app.get('/api/research/current', async () => ({ session: activeSession() }));
  app.get('/api/research/history', async (req) => {
    const limit = Math.min(100, Math.max(1, Number((req.query as { limit?: string }).limit) || 30));
    return { sessions: listSessions(limit) };
  });
  app.post('/api/research/start', async (req, reply) => {
    const body = (req.body || {}) as { request?: string; niche?: string; fast?: boolean };
    try {
      const session = await research.start({ request: typeof body.request === 'string' ? body.request.slice(0, 500) : undefined, niche: typeof body.niche === 'string' ? body.niche.slice(0, 120) : undefined, fast: Boolean(body.fast) });
      return { ok: true, session };
    } catch (err) {
      return reply.code(409).send(errorBody((err as Error).message, 'research_not_started'));
    }
  });
  app.post('/api/research/pause', async (_req, reply) => {
    try { return { ok: true, session: research.pause() }; } catch (err) { return reply.code(409).send(errorBody((err as Error).message)); }
  });
  app.post('/api/research/resume', async (_req, reply) => {
    try { return { ok: true, session: research.resume() }; } catch (err) { return reply.code(409).send(errorBody((err as Error).message)); }
  });
  app.post('/api/research/stop', async (_req, reply) => {
    try { return { ok: true, session: await research.stop() }; } catch (err) { return reply.code(409).send(errorBody((err as Error).message)); }
  });
  app.get('/api/research/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const session = getSession(id);
    if (!session) return reply.code(404).send(errorBody('Research session not found', 'not_found'));
    const after = Math.max(0, Number((req.query as { after?: string }).after) || 0);
    return {
      session,
      events: listEvents(id, after, 300),
      sources: listSources(id, 300),
      problems: listProblems(id),
      candidates: listCandidates({ sessionId: id, limit: 20, sort: 'score' }),
    };
  });

  // ---------- opportunities ----------
  app.get('/api/opportunities', async (req) => {
    const query = req.query as { status?: string; limit?: string; sort?: string; session?: string };
    const items = listCandidates({
      status: query.status && ['new', 'approved', 'rejected', 'needs_more', 'built', 'revisit'].includes(query.status) ? query.status : undefined,
      limit: Math.min(100, Number(query.limit) || 50),
      sort: query.sort === 'recent' ? 'recent' : 'score',
      sessionId: query.session,
    });
    return { opportunities: items };
  });
  app.post('/api/opportunities/dedupe', async () => {
    const items = listCandidates({ limit: 200, sort: 'score' });
    const groups = new Map<string, typeof items>();
    for (const item of items) {
      const topic = topicOf(`${item.title} ${item.concept} ${item.problem}`);
      if (!topic) continue;
      const list = groups.get(topic) || [];
      list.push(item);
      groups.set(topic, list);
    }
    const moved: Array<{ topic: string; keeper: string; moved: string[] }> = [];
    for (const [topic, list] of groups) {
      if (list.length < 2) continue;
      const priority = (status: string) => status === 'approved' || status === 'built' ? 0 : status === 'new' ? 1 : 2;
      const sorted = [...list].sort((a, b) => priority(a.status) - priority(b.status) || b.totalScore - a.totalScore);
      const keeper = sorted[0];
      const duplicates = sorted.slice(1).filter(item => item.status === 'new');
      if (!duplicates.length) continue;
      for (const duplicate of duplicates) updateCandidateStatus(duplicate.id, 'revisit');
      audit('owner', 'opportunities.deduped', `${topic}: kept ${keeper.id}, moved ${duplicates.map(item => item.id).join(',')}`);
      moved.push({ topic, keeper: keeper.title, moved: duplicates.map(item => item.title) });
    }
    return { ok: true, groups: moved, moved: moved.reduce((sum, group) => sum + group.moved.length, 0) };
  });

  app.get('/api/opportunities/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const candidate = getCandidate(id);
    if (!candidate) return reply.code(404).send(errorBody('Opportunity not found', 'not_found'));
    let report: unknown = null;
    if (candidate.reportJsonPath) {
      const safe = safeReportPath(candidate.reportJsonPath);
      if (safe) { try { report = JSON.parse(fs.readFileSync(safe, 'utf8')); } catch { /* ignore */ } }
    }
    return { opportunity: candidate, report };
  });
  app.patch('/api/opportunities/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const body = req.body as { status?: CandidateStatus };
    const allowed: CandidateStatus[] = ['new', 'approved', 'rejected', 'needs_more', 'built', 'revisit'];
    if (!body?.status || !allowed.includes(body.status)) return reply.code(400).send(errorBody(`status must be one of ${allowed.join(', ')}`));
    if (!getCandidate(id)) return reply.code(404).send(errorBody('Opportunity not found', 'not_found'));
    updateCandidateStatus(id, body.status);
    audit('owner', 'opportunity.status', `${id} -> ${body.status}`);
    let build = null;
    if (body.status === 'approved' && configStore.get().build.autoStartOnApprove) {
      try { build = builds.start(id, { auto: true }); }
      catch (err) { logger.warn('auto build could not start', { candidateId: id, error: (err as Error).message }); }
    }
    return { ok: true, opportunity: getCandidate(id), build };
  });
  app.get('/api/opportunities/:id/report', async (req, reply) => {
    const { id } = req.params as { id: string };
    const format = String((req.query as { format?: string }).format || 'md');
    const candidate = getCandidate(id);
    if (!candidate) return reply.code(404).send(errorBody('Opportunity not found', 'not_found'));
    const file = format === 'json' ? candidate.reportJsonPath : candidate.reportMdPath;
    const safe = file ? safeReportPath(file) : null;
    if (!safe) return reply.code(404).send(errorBody('Report file not found', 'not_found'));
    const content = fs.readFileSync(safe, 'utf8');
    if (format === 'json') { try { return JSON.parse(content); } catch { return reply.code(500).send(errorBody('Stored report is invalid JSON', 'invalid_report')); } }
    return reply.type('text/markdown; charset=utf-8').send(content);
  });
  app.get('/api/sources', async (req) => {
    const sessionId = String((req.query as { session?: string }).session || activeSession()?.id || '');
    if (!sessionId) return { sources: [] };
    return { sources: listSources(sessionId, 300) };
  });

  // ---------- builds ----------
  app.get('/api/builds', async () => ({ builds: builds.list(), stats: buildStats(), active: activeBuild() }));
  app.get('/api/builds/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const build = getBuild(id);
    if (!build) return reply.code(404).send(errorBody('ساخت پیدا نشد', 'not_found'));
    return { build, events: listBuildEvents(id, 0, 400) };
  });
  app.post('/api/builds', async (req, reply) => {
    const body = (req.body || {}) as { candidateId?: string };
    if (!body.candidateId) return reply.code(400).send(errorBody('candidateId لازم است'));
    try {
      const build = builds.start(body.candidateId, { auto: false });
      audit('owner', 'build.started', `${body.candidateId} -> ${build.id}`);
      return { ok: true, build };
    } catch (err) {
      return reply.code(409).send(errorBody((err as Error).message, 'build_not_started'));
    }
  });
  app.post('/api/builds/:id/notify-timeline', async (req, reply) => {
    const { id } = req.params as { id: string };
    try { await telegram.sendBuildTimeline(id); return { ok: true }; }
    catch (err) { return reply.code(409).send(errorBody((err as Error).message)); }
  });
  app.post('/api/builds/:id/finalize', async (req, reply) => {
    const { id } = req.params as { id: string };
    try {
      await builds.finalize(id);
      return { ok: true, build: getBuild(id) };
    } catch (err) {
      return reply.code(409).send(errorBody((err as Error).message));
    }
  });
  app.post('/api/builds/:id/resume', async (req, reply) => {
    const { id } = req.params as { id: string };
    try { return { ok: true, build: builds.resume(id) }; }
    catch (err) { return reply.code(409).send(errorBody((err as Error).message)); }
  });
  app.post('/api/builds/:id/cancel', async (req, reply) => {
    const { id } = req.params as { id: string };
    try { return { ok: true, build: await builds.cancel(id) }; }
    catch (err) { return reply.code(409).send(errorBody((err as Error).message)); }
  });
  app.get('/api/builds/:id/apk', async (req, reply) => {
    const { id } = req.params as { id: string };
    const build = getBuild(id);
    if (!build?.apkPath) return reply.code(404).send(errorBody('APK آماده نیست', 'not_found'));
    try {
      const root = fs.realpathSync(paths.buildsDir);
      const file = fs.realpathSync(build.apkPath);
      if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) return reply.code(404).send(errorBody('APK پیدا نشد', 'not_found'));
      reply.header('content-disposition', `attachment; filename="appfactory-${id}.apk"`);
      return reply.type('application/vnd.android.package-archive').send(fs.createReadStream(file));
    } catch {
      return reply.code(404).send(errorBody('APK پیدا نشد', 'not_found'));
    }
  });

  // ---------- delivered apps ----------
  app.get('/api/apps', async () => {
    const apps = listExportedApps();
    return {
      apps: apps.map(app => ({
        buildId: app.buildId, appName: app.appName, packageName: app.packageName, version: app.version,
        builtAt: app.builtAt, folder: app.folder, apkBytes: app.apkBytes, tagline: app.tagline,
        targetAudience: app.targetAudience, device: app.device, deviceTested: app.deviceTested,
        screenshotCount: app.screenshots.length, hasIcon: Boolean(app.iconPath),
        hasStoreDescription: Boolean(app.storeDescriptionPath), plan: app.plan, arion: app.arion,
        store: app.store || {}, updatesCount: (app.updateHistory || []).length, lastUpdate: (app.updateHistory || [])[0] || null,
      })),
      stats: {
        total: apps.length,
        tested: apps.filter(app => app.deviceTested).length,
        screenshots: apps.reduce((sum, app) => sum + app.screenshots.length, 0),
        apkBytes: apps.reduce((sum, app) => sum + app.apkBytes, 0),
      },
    };
  });
  app.get('/api/apps/:buildId/icon', async (req, reply) => {
    const app = getExportedApp((req.params as { buildId: string }).buildId);
    const file = app ? exportAsset(app, 'icon') : null;
    if (!file) return reply.code(404).send(errorBody('آیکون پیدا نشد', 'not_found'));
    return reply.type('image/png').header('cache-control', 'private, max-age=300').send(fs.createReadStream(file));
  });
  app.get('/api/apps/:buildId/screenshot/:index', async (req, reply) => {
    const params = req.params as { buildId: string; index: string };
    const app = getExportedApp(params.buildId);
    const file = app ? exportAsset(app, 'screenshot', Math.max(0, Number(params.index) || 0)) : null;
    if (!file) return reply.code(404).send(errorBody('اسکرین‌شات پیدا نشد', 'not_found'));
    return reply.type(file.endsWith('.webp') ? 'image/webp' : 'image/png').header('cache-control', 'private, max-age=300').send(fs.createReadStream(file));
  });
  app.get('/api/apps/:buildId/apk', async (req, reply) => {
    const app = getExportedApp((req.params as { buildId: string }).buildId);
    const file = app ? exportAsset(app, 'apk') : null;
    if (!file) return reply.code(404).send(errorBody('APK پیدا نشد', 'not_found'));
    reply.header('content-disposition', `attachment; filename="${encodeURIComponent(app!.appName)}-release.apk"`);
    return reply.type('application/vnd.android.package-archive').send(fs.createReadStream(file));
  });
  app.get('/api/apps/:buildId/description', async (req, reply) => {
    const app = getExportedApp((req.params as { buildId: string }).buildId);
    if (!app) return reply.code(404).send(errorBody('اپ پیدا نشد', 'not_found'));
    const format = String((req.query as { format?: string }).format || 'store');
    const file = format === 'full' ? exportAsset(app, 'description') : exportAsset(app, 'store');
    if (!file) return reply.code(404).send(errorBody('توضیحات پیدا نشد', 'not_found'));
    return reply.type('text/markdown; charset=utf-8').send(fs.readFileSync(file, 'utf8'));
  });
  app.post('/api/apps/:buildId/install', async (req, reply) => {
    const app = getExportedApp((req.params as { buildId: string }).buildId);
    if (!app) return reply.code(404).send(errorBody('اپ پیدا نشد', 'not_found'));
    const config = configStore.get();
    try {
      const response = await globalThis.fetch(`${config.build.runnerUrl.replace(/\/$/, '')}/install`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-appfactory-token': configStore.getSecrets().apiToken },
        body: JSON.stringify({ apkPath: app.apkPath }),
        signal: AbortSignal.timeout(240_000),
      });
      const data = await response.json() as { ok?: boolean; device?: string; error?: string };
      audit('owner', 'app.installed', `${app.buildId} -> ${data.device || 'unknown'}`);
      return { ok: Boolean(data.ok), device: data.device || null, error: data.error || null };
    } catch (err) {
      return reply.code(409).send(errorBody((err as Error).message));
    }
  });
  app.post('/api/apps/:buildId/telegram', async (req, reply) => {
    const app = getExportedApp((req.params as { buildId: string }).buildId);
    if (!app) return reply.code(404).send(errorBody('اپ پیدا نشد', 'not_found'));
    try {
      await telegram.sendDeliverables(app.buildId);
      return { ok: true };
    } catch (err) {
      return reply.code(409).send(errorBody((err as Error).message));
    }
  });
  app.post('/api/apps/:buildId/arion/refresh', async (req, reply) => {
    const app = getExportedApp((req.params as { buildId: string }).buildId);
    if (!app) return reply.code(404).send(errorBody('اپ پیدا نشد', 'not_found'));
    const appId = app.arion?.appId;
    if (!appId) return reply.code(409).send(errorBody('این اپ در ARION ثبت نشده است.', 'arion_not_registered'));
    const summary = await arion.fetchAppSummary(appId);
    if (!summary) return reply.code(502).send(errorBody('دریافت وضعیت ARION ممکن نشد.', 'arion_unreachable'));
    const updated = updateExportedArionMeta(app.buildId, {
      connectionStatus: summary.connectionStatus,
      firstConnectedAt: summary.firstConnectedAt,
      lastConnectedAt: summary.lastConnectedAt,
      sdkVersion: summary.sdkVersion,
      appVersion: summary.appVersion,
      modulesVerified: summary.modulesVerified,
      reportedModules: summary.reportedModules,
      verifiedModules: summary.verifiedModules,
      pendingModules: summary.pendingModules,
    });
    audit('owner', 'app.arion_refreshed', `${app.buildId} -> ${summary.connectionStatus}`);
    return { ok: true, arion: updated };
  });
  app.put('/api/apps/:buildId/store', async (req, reply) => {
    const app = getExportedApp((req.params as { buildId: string }).buildId);
    if (!app) return reply.code(404).send(errorBody('اپ پیدا نشد', 'not_found'));
    const body = (req.body || {}) as { myketUrl?: string; bazaarUrl?: string; googlePlayUrl?: string; published?: boolean; uploadStatus?: string };
    const urls: Record<string, string> = {};
    for (const [key, value] of Object.entries({ myketUrl: body.myketUrl, bazaarUrl: body.bazaarUrl, googlePlayUrl: body.googlePlayUrl })) {
      if (typeof value === 'string' && value.trim()) {
        if (!/^https?:\/\//i.test(value.trim())) return reply.code(400).send(errorBody('لینک استور باید با http یا https شروع شود'));
        urls[key] = value.trim();
      } else if (value === '') urls[key] = '';
    }
    const allowedStatus = ['not_uploaded', 'ready_to_upload', 'uploading', 'in_review', 'published', 'needs_update', 'failed', 'needs_attention'];
    const store = updateExportedStoreMeta(app.buildId, {
      ...urls,
      ...(typeof body.published === 'boolean' ? { published: body.published, publishedAt: body.published ? new Date().toISOString() : null, uploadStatus: body.published ? 'published' : 'ready_to_upload' } : {}),
      ...(body.uploadStatus && allowedStatus.includes(body.uploadStatus) ? { uploadStatus: body.uploadStatus as 'not_uploaded' } : {}),
    });
    audit('owner', 'app.store_links', app.buildId);
    return { ok: true, store };
  });

  app.get('/api/apps/:buildId/updates', async (req, reply) => {
    const app = getExportedApp((req.params as { buildId: string }).buildId);
    if (!app) return reply.code(404).send(errorBody('اپ پیدا نشد', 'not_found'));
    return { ok: true, store: app.store || {}, updates: app.updateHistory || [] };
  });

  app.get('/api/store/pending', async () => {
    const apps = listExportedApps().map(app => ({
      buildId: app.buildId, appName: app.appName, packageName: app.packageName, version: app.version,
      iconAvailable: Boolean(app.iconPath), store: app.store || {},
      uploadStatus: app.store?.uploadStatus || (app.store?.published ? 'published' : 'not_uploaded'),
      pendingUpdate: Boolean(app.store?.uploadStatus === 'needs_update' || app.store?.pendingUpdateBuildId),
    }));
    return {
      apps,
      pendingUploads: apps.filter(app => app.uploadStatus !== 'published' || app.pendingUpdate),
      needsUpdate: apps.filter(app => app.pendingUpdate),
    };
  });

  app.post('/api/apps/:buildId/reviews/fetch', async (req, reply) => {
    const app = getExportedApp((req.params as { buildId: string }).buildId);
    if (!app) return reply.code(404).send(errorBody('اپ پیدا نشد', 'not_found'));
    const body = (req.body || {}) as { urls?: string[] };
    const urls = Array.isArray(body.urls) && body.urls.length ? body.urls : [app.store?.myketUrl, app.store?.bazaarUrl, app.store?.googlePlayUrl].filter(Boolean) as string[];
    const sources = await fetchStoreReviews(network, urls);
    const text = reviewsToText(sources);
    updateExportedStoreMeta(app.buildId, { lastReviewScanAt: new Date().toISOString() });
    return { ok: true, sources, reviewsText: text };
  });

  app.post('/api/apps/:buildId/update/analyze', async (req, reply) => {
    const app = getExportedApp((req.params as { buildId: string }).buildId);
    if (!app) return reply.code(404).send(errorBody('اپ پیدا نشد', 'not_found'));
    const body = (req.body || {}) as { instruction?: string; reviewsText?: string; urls?: string[] };
    const urls = Array.isArray(body.urls) && body.urls.length ? body.urls : [app.store?.myketUrl, app.store?.bazaarUrl, app.store?.googlePlayUrl].filter(Boolean) as string[];
    const sources = urls.length ? await fetchStoreReviews(network, urls) : [];
    const fetchedText = reviewsToText(sources);
    const reviewsText = [body.reviewsText || '', fetchedText].filter(Boolean).join('\n\n').trim();
    try {
      const analysis = await analyzeAppUpdate(opencode, app, { instruction: body.instruction, reviewsText, storeSources: sources });
      updateExportedStoreMeta(app.buildId, { lastAnalysis: analysis, lastReviewScanAt: new Date().toISOString() });
      appendExportedUpdate(app.buildId, { id: `upd_${Date.now().toString(36)}`, type: 'analysis', createdAt: new Date().toISOString(), instruction: body.instruction || '', reviewsText: reviewsText.slice(0, 6000), analysis });
      return { ok: true, analysis, sources, reviewsText };
    } catch (err) { return reply.code(409).send(errorBody((err as Error).message)); }
  });

  app.post('/api/apps/:buildId/update/build', async (req, reply) => {
    const app = getExportedApp((req.params as { buildId: string }).buildId);
    if (!app) return reply.code(404).send(errorBody('اپ پیدا نشد', 'not_found'));
    const body = (req.body || {}) as { instruction?: string; reviewsText?: string; urls?: string[]; analysis?: string; useAnalysis?: boolean };
    const instruction = String(body.instruction || '').trim();
    let analysis = String(body.analysis || '').trim();
    let reviewsText = String(body.reviewsText || '').trim();
    try {
      if (!analysis && body.useAnalysis !== false) {
        const urls = Array.isArray(body.urls) && body.urls.length ? body.urls : [app.store?.myketUrl, app.store?.bazaarUrl, app.store?.googlePlayUrl].filter(Boolean) as string[];
        const sources = urls.length ? await fetchStoreReviews(network, urls) : [];
        if (!reviewsText && sources.length) reviewsText = reviewsToText(sources);
        analysis = await analyzeAppUpdate(opencode, app, { instruction, reviewsText, storeSources: sources });
      }
      const parts = [
        instruction ? `درخواست مستقیم مالک:\n${instruction}` : '',
        analysis ? `بریف بهبود مبتنی بر نظرات/تحلیل:\n${analysis}` : '',
        reviewsText && !analysis ? `نظرات کاربران:\n${reviewsText.slice(0, 8000)}` : '',
      ].filter(Boolean);
      if (!parts.length) return reply.code(400).send(errorBody('توضیح مالک یا نظرات کاربران یا تحلیل لازم است'));
      const brief = parts.join('\n\n');
      const build = builds.startUpdate(app.buildId, brief);
      updateExportedStoreMeta(app.buildId, { lastAnalysis: analysis || app.store?.lastAnalysis || '', uploadStatus: 'needs_update', pendingUpdateBuildId: build.id });
      appendExportedUpdate(app.buildId, { id: `upd_${Date.now().toString(36)}`, type: 'build', createdAt: new Date().toISOString(), instruction, analysis, reviewsText: reviewsText.slice(0, 4000), buildId: build.id, version: String((build.plan as Record<string, unknown>).version || '') });
      audit('owner', 'app.update_started', `${app.buildId} -> ${build.id}`);
      return { ok: true, build, analysis, version: String((build.plan as Record<string, unknown>).version || '') };
    } catch (err) { return reply.code(409).send(errorBody((err as Error).message)); }
  });

  app.post('/api/apps/:buildId/archive', async (req, reply) => {
    const app = getExportedApp((req.params as { buildId: string }).buildId);
    if (!app) return reply.code(404).send(errorBody('اپ پیدا نشد', 'not_found'));
    try {
      const result = archiveExportedApp(app.buildId);
      audit('owner', 'app.archived', `${app.buildId} -> ${result.backupPath}`);
      return result;
    } catch (err) {
      return reply.code(409).send(errorBody((err as Error).message));
    }
  });

  // ---------- Myket (official Developer Partner API) ----------
  app.get('/api/myket/status', async () => ({ ...myket.status(), deploy: myketDeploy.status() }));
  app.get('/api/myket/deploy/status', async () => myketDeploy.status());
  app.post('/api/myket/deploy/:buildId', async (req, reply) => {
    const result = myketDeploy.trigger((req.params as { buildId: string }).buildId);
    if (!result.ok) return reply.code(409).send(errorBody(result.message, 'deploy_not_started'));
    return { ok: true, message: result.message };
  });
  app.put('/api/myket/panel-credentials', async (req) => {
    const body = (req.body || {}) as { username?: string; password?: string };
    const result = myket.setPanelCredentials(body);
    audit('owner', 'myket.panel_credentials', `user=${body.username ? 'set' : 'unchanged'} password=${body.password ? 'set' : 'unchanged'}`);
    return { ok: true, ...result, note: 'ورود واقعی پنل در گام بعد با مرورگر و در صورت نیاز کد دومرحله‌ای انجام می‌شود؛ رمز فقط رمزنگاری‌شده روی همین دستگاه می‌ماند.' };
  });
  app.put('/api/myket/apps/:package', async (req, reply) => {
    const packageName = String((req.params as { package: string }).package || '').trim().toLowerCase();
    if (!/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(packageName)) return reply.code(400).send(errorBody('نام پکیج معتبر نیست'));
    const body = (req.body || {}) as { accessToken?: string; billingPublicKey?: string; test?: boolean };
    const saved = myket.setAppCredentials(packageName, body);
    let tokenTest: { ok: boolean; products?: number; error?: string } | null = null;
    if (body.test && saved.hasToken) {
      try { const products = await myket.listProducts(packageName); tokenTest = { ok: true, products: products.length }; }
      catch (err) { tokenTest = { ok: false, error: (err as Error).message }; }
    }
    audit('owner', 'myket.credentials', `${packageName} token=${saved.hasToken} key=${saved.hasBillingKey}`);
    return { ok: true, ...saved, tokenTest };
  });
  app.get('/api/myket/apps/:package/products', async (req, reply) => {
    const packageName = String((req.params as { package: string }).package || '').trim().toLowerCase();
    try { return { ok: true, products: await myket.listProducts(packageName) }; }
    catch (err) { return reply.code(409).send(errorBody((err as Error).message)); }
  });
  app.post('/api/myket/apps/:package/products/sync', async (req, reply) => {
    const packageName = String((req.params as { package: string }).package || '').trim().toLowerCase();
    const body = (req.body || {}) as { products?: Array<{ skuId: string; farsiTitle: string; price: number; isActive?: boolean }> };
    if (!Array.isArray(body.products) || !body.products.length) return reply.code(400).send(errorBody('فهرست محصولات لازم است'));
    try {
      const result = await myket.syncProducts(packageName, body.products);
      audit('owner', 'myket.products_synced', `${packageName} created=${result.created.length} updated=${result.updated.length}`);
      return { ok: true, ...result };
    } catch (err) { return reply.code(409).send(errorBody((err as Error).message)); }
  });
  app.post('/api/myket/apps/:package/publish', async (req, reply) => {
    const packageName = String((req.params as { package: string }).package || '').trim().toLowerCase();
    const body = (req.body || {}) as { buildId?: string; approved?: boolean; isManualPublish?: boolean; title?: string; releaseNotesFa?: string; releaseNotesEn?: string; reviewerMessage?: string };
    if (!body.approved) return reply.code(400).send(errorBody('انتشار نهایی باید با تأیید صریح مالک انجام شود (approved=true).', 'approval_required'));
    const app = body.buildId ? getExportedApp(body.buildId) : listExportedApps().find(item => item.packageName.toLowerCase() === packageName);
    if (!app) return reply.code(404).send(errorBody('اپ ساخته‌شده برای این پکیج پیدا نشد'));
    const apk = app.apkPath;
    if (!apk || !fs.existsSync(apk)) return reply.code(404).send(errorBody('APK پیدا نشد'));
    try {
      const result = await myket.publishRelease({
        packageName, apkPath: apk,
        title: body.title || `${app.appName} ${app.version}`,
        releaseNotesFa: body.releaseNotesFa, releaseNotesEn: body.releaseNotesEn,
        isManualPublish: body.isManualPublish ?? !configStore.get().myket.autoSubmitForReview,
        reviewerMessage: body.reviewerMessage,
      });
      audit('owner', 'myket.release_submitted', `${packageName} ${app.buildId}`);
      return { ok: true, ...result };
    } catch (err) { return reply.code(409).send(errorBody((err as Error).message)); }
  });
  app.post('/api/myket/apps/:package/purchases/verify', async (req, reply) => {
    const packageName = String((req.params as { package: string }).package || '').trim().toLowerCase();
    const body = (req.body || {}) as { skuId?: string; tokenId?: string };
    if (!body.skuId || !body.tokenId) return reply.code(400).send(errorBody('skuId و tokenId لازم است'));
    try { return { ok: true, purchase: await myket.verifyPurchase(packageName, body.skuId, body.tokenId) }; }
    catch (err) { return reply.code(409).send(errorBody((err as Error).message)); }
  });

  // ---------- network ----------
  app.get('/api/network', async () => ({
    config: { protocol: configStore.get().network.protocol, host: configStore.get().network.host, port: configStore.get().network.port, storePolicy: configStore.get().network.storePolicy, proxyRequired: configStore.get().network.proxyRequired, hasAuth: Boolean(configStore.getSecrets().proxyUsername) },
    health: network.getHealth(),
    psiphonProcess: network.isPsiphonProcessRunning(),
  }));
  app.post('/api/network/test', async () => { const result = await network.healthCheck(true); return { health: result }; });
  app.post('/api/network/leak-test', async () => network.leakTest());
  app.post('/api/network/detect', async () => network.detect());

  // ---------- telegram ----------
  app.get('/api/telegram', async () => ({ status: telegram.status(), messages: (await import('../db/research.js')).listTelegramMessages(30) }));
  app.post('/api/telegram/test', async () => ({ connection: await telegram.testConnection(), sent: await telegram.sendTestMessage() }));
  app.post('/api/telegram/start', async () => { await telegram.start(); return { status: telegram.status() }; });
  app.post('/api/telegram/stop', async () => { telegram.stop(); return { status: telegram.status() }; });

  // ---------- resources / diagnostics ----------
  app.get('/api/resources', async () => ({ snapshot: resources.sampleOnce(), history: [], browser: { available: browser.isAvailable(), running: browser.isRunning() } }));
  app.get('/api/diagnostics', async (req) => {
    const quick = (req.query as { quick?: string }).quick === '1';
    const result = await runDiagnostics({ ...deps }, { quick });
    return result;
  });
  app.get('/api/machine', async () => {
    const file = path.join(paths.dataDir, 'machine-report.json');
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return { error: 'Machine report not generated yet. Run diagnostics.' }; }
  });
  app.get('/api/logs', async (req) => ({ lines: logger.tail(Math.min(500, Number((req.query as { limit?: string }).limit) || 120)) }));
  app.get('/api/audit', async () => ({ audit: listAudit(100) }));

  // ---------- backup ----------
  app.post('/api/backup', async () => {
    fs.mkdirSync(paths.backupsDir, { recursive: true, mode: 0o700 });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = path.join(paths.backupsDir, `appfactory-${stamp}.db`);
    getDb().db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    getDb().db.exec(`VACUUM INTO '${target.replace(/'/g, "''")}'`);
    const stat = fs.statSync(target);
    const manifest = { createdAt: new Date().toISOString(), database: target, bytes: stat.size, note: 'Secrets are not included in database backups; they remain encrypted in the config directory.' };
    fs.writeFileSync(path.join(paths.backupsDir, `appfactory-${stamp}.json`), JSON.stringify(manifest, null, 2), { mode: 0o600 });
    audit('owner', 'backup.created', target);
    return { ok: true, ...manifest };
  });
  app.get('/api/backups', async () => {
    try {
      const files = fs.readdirSync(paths.backupsDir).filter(f => f.endsWith('.db')).map(f => {
        const st = fs.statSync(path.join(paths.backupsDir, f));
        return { file: path.join(paths.backupsDir, f), bytes: st.size, modifiedAt: st.mtimeMs };
      });
      return { backups: files };
    } catch { return { backups: [] }; }
  });

  // ---------- event stream ----------
  app.get('/api/events', async (req, reply) => {
    reply.hijack();
    const res = reply.raw;
    res.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-store',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });
    const send = (event: string, data: unknown) => {
      try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch { /* closed */ }
    };
    send('hello', { now: Date.now(), overviewReady: true });
    const onResearchEvent = (event: unknown) => send('research:event', event);
    const onResearchStatus = (event: unknown) => send('research:status', event);
    const onCandidate = (event: unknown) => send('research:candidate', event);
    const onResource = (event: unknown) => send('resource', event);
    bus.on('research:event', onResearchEvent);
    bus.on('research:status', onResearchStatus);
    bus.on('research:candidate', onCandidate);
    bus.on('resource', onResource);
    const heartbeat = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* closed */ } }, 20_000);
    const cleanup = () => {
      clearInterval(heartbeat);
      bus.off('research:event', onResearchEvent);
      bus.off('research:status', onResearchStatus);
      bus.off('research:candidate', onCandidate);
      bus.off('resource', onResource);
    };
    req.raw.on('close', cleanup);
    req.raw.on('error', cleanup);
  });

  app.setNotFoundHandler((_req, reply) => reply.code(404).send(errorBody('Endpoint not found', 'not_found')));
  return app;
}
