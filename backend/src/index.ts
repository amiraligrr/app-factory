import { configStore, paths } from './config/index.js';
import { getDb } from './db/index.js';
import { logger } from './lib/logger.js';
import { bus } from './lib/bus.js';
import { ResourceManager } from './resource/manager.js';
import { NetworkManager } from './network/manager.js';
import { OpencodeClient } from './opencode/client.js';
import { TaskQueue } from './queue/queue.js';
import { BrowserManager, } from './research/browser.js';
import { ResearchService } from './research/service.js';
import { TelegramBot } from './telegram/bot.js';
import { BuildService } from './build/service.js';
import { ArionClient } from './arion/client.js';
import { MyketClient } from './myket/client.js';
import { MyketDeployService } from './myket/deploy.js';
import { SecretRequestsService } from './requests/service.js';
import { KeyAgentService } from './requests/agent.js';
import { AppUpgradeService } from './apps/upgrader.js';
import { AutoPilotService } from './autopilot/service.js';
import { detectSystemProfile, effectiveBuildAgents } from './system/profile.js';
import { NetworkService } from './network/service.js';
import { CentralSyncService } from './network/central-sync.js';
import { SelfImproveService } from './evolution/service.js';
import { addBuildEvent, getBuild, listBuilds, updateBuild } from './db/builds.js';
import { createServer } from './api/server.js';
import { getCandidate, getSession, listSessions, updateSession } from './db/research.js';
import { getExportedApp } from './build/exports.js';
import { pricingFromPlan } from './monetization/pricing.js';

async function main(): Promise<void> {
  configStore.load();
  const config = configStore.get();
  const db = getDb();
  getDb().db.exec('PRAGMA wal_checkpoint(PASSIVE)');

  // Reconcile active builds interrupted by a core restart: keep every saved
  // checkpoint and resume from where it stopped instead of starting over.
  const resumableBuilds: string[] = [];
  for (const build of listBuilds(50)) {
    if (['queued', 'planning', 'scaffolding', 'coding', 'building'].includes(build.status)) {
      resumableBuilds.push(build.id);
      updateBuild(build.id, { status: 'queued', phase: 'queued', error: '', finishedAt: null });
      addBuildEvent(build.id, 'info', 'queued', 'هسته ری‌استارت شد؛ ساخت از آخرین نقطهٔ ذخیره‌شده ادامه می‌یابد (برنامه، کدها و APK قبلی حفظ می‌شوند).');
    }
  }
  db.prepare(`UPDATE queue_tasks SET status='failed', finished_at=?, error=? WHERE type='build_app' AND status IN ('pending','running')`).run(Date.now(), 'Interrupted by core restart; resumed from checkpoint');

  // Reconcile sessions that were interrupted by a core restart. A partially
  // completed research cycle must not silently run twice or duplicate reports.
  for (const session of listSessions(50)) {
    if (session.status === 'running' || session.status === 'paused') {
      db.prepare(`UPDATE queue_tasks SET status='failed', finished_at=?, error=? WHERE type='research_cycle' AND status IN ('pending','running') AND payload_json LIKE ?`)
        .run(Date.now(), 'Interrupted by core restart', `%${session.id}%`);
      if (session.status === 'running') {
        updateSession(session.id, { status: 'failed', phase: 'failed', error: 'Core restarted before this research cycle completed. Completed evidence remains in memory; start a new cycle to continue.', finishedAt: Date.now() });
        logger.warn('marked interrupted research session as failed', { sessionId: session.id });
      }
    } else if (session.status === 'queued') {
      const task = db.prepare(`SELECT status FROM queue_tasks WHERE type='research_cycle' AND status IN ('pending','running') AND payload_json LIKE ?`).get(`%${session.id}%`) as { status: string } | undefined;
      if (!task) {
        updateSession(session.id, { status: 'failed', phase: 'failed', error: 'Queued research lost its task during a core restart.', finishedAt: Date.now() });
        logger.warn('marked orphaned queued research session as failed', { sessionId: session.id });
      }
    }
  }

  let queue: TaskQueue;
  const resources = new ResourceManager(config.resources, () => queue?.size() ?? 0);
  const network = new NetworkManager(() => configStore.get().network, () => configStore.getSecrets());
  const opencode = new OpencodeClient(() => configStore.get().opencode, () => configStore.getSecrets());
  queue = new TaskQueue();
  const browser = new BrowserManager(network, config.resources.browserIdleShutdownMs);
  const research = new ResearchService(configStore, network, opencode, browser, resources, queue);
  const arion = new ArionClient(configStore);
  const myket = new MyketClient(configStore);
  const secretRequests = new SecretRequestsService(configStore);
  const keyAgent = new KeyAgentService(configStore, secretRequests, queue);
  const myketDeploy = new MyketDeployService(configStore, queue, secretRequests);
  const buildService = new BuildService(configStore, opencode, queue, arion, secretRequests);
  const upgrader = new AppUpgradeService(configStore, network, opencode, buildService, queue);
  const autopilot = new AutoPilotService(configStore, research, buildService, resources, queue);
  const evolution = new SelfImproveService(configStore, opencode, research, resources);
  const networkService = new NetworkService(configStore);
  const centralSync = new CentralSyncService(networkService);
  bus.on('build:outcome', (payload: { buildId?: string; ok?: boolean; error?: string }) => {
    try {
      const buildId = String(payload.buildId || '');
      if (!buildId) return;
      const build = getBuild(buildId);
      if (!build) return;
      const candidate = getCandidate(build.candidateId);
      const exp = getExportedApp(buildId);
      const plan = (build.plan || {}) as Record<string, unknown>;
      const pricing = pricingFromPlan(plan, Number(candidate?.totalScore || 60), { appName: exp?.appName || String(plan.appName || '') });
      const project = networkService.upsertProject({
        id: `prj_${String(build.candidateId).replace(/^cand_/, '')}`,
        candidateId: build.candidateId, buildId, packageName: exp?.packageName || String(plan.packageName || ''),
        appName: exp?.appName || String(plan.appName || build.candidateTitle || ''), title: exp?.appName || String(plan.appName || ''),
        status: payload.ok ? 'qa_passed' : 'needs_repair', stage: payload.ok ? 'ready_for_store' : 'repair', sourceNodeId: 'central',
        originalIdea: [candidate?.title, candidate?.concept, candidate?.problem].filter(Boolean).join(' — '),
        improvedIdea: String(plan.solution || candidate?.solution || ''), problem: String(candidate?.problem || ''), solution: String(plan.solution || candidate?.solution || ''),
        targetAudience: String(candidate?.targetUsers || plan.targetAudience || ''),
        features: Array.isArray(plan.mvpFeatures) ? plan.mvpFeatures as unknown[] : [], plan,
        design: { themeId: plan.themeId || '', palette: plan.palette || [], designDNA: plan.designDNA || {}, designDirection: plan.designDirection || '' },
        monetization: { strategy: pricing.strategy, adSupported: pricing.adSupported, premiumFeatures: pricing.premiumFeatures },
        pricing, arion: exp?.arion || {}, myket: exp?.store || {}, store: exp?.store || {},
        screenshots: (exp?.screenshots || []).map((file, index) => ({ index, name: String(file).split(/[\\/]/).pop(), path: file })),
        workers: ['central'], workspaceRef: build.workspacePath || '',
        artifactRefs: exp ? [{ kind: 'apk', path: exp.apkPath, bytes: exp.apkBytes, nodeId: 'central' }, { kind: 'icon', path: exp.iconPath, nodeId: 'central' }] : [],
        metadata: { buildStatus: build.status, buildError: payload.error || '', node: 'central' }, score: Number(candidate?.totalScore || 0), createdAt: build.createdAt,
      }, { nodeId: 'central', eventMessage: payload.ok ? 'ساخت اپ در مرکز کامل شد و دروازه‌های کیفیت پاس شدند' : `ساخت ناموفق بود: ${String(payload.error || '').slice(0, 160)}` });
      networkService.addQaReport({
        projectId: project.id, buildId, workerId: 'central',
        status: payload.ok && exp?.deviceTested ? 'passed' : 'failed',
        summary: payload.ok ? (exp?.deviceTested ? 'کامپایل، تست دستگاه، ARION و خروجی فروشگاه تأیید شد' : 'تست دستگاه انجام نشد') : String(payload.error || 'build failed'),
        checks: [{ id: 'compile', pass: Boolean(payload.ok) }, { id: 'device_test', pass: Boolean(exp?.deviceTested) }, { id: 'expanded_export', pass: Boolean(exp) }],
        screenshots: (exp?.screenshots || []).map((file, index) => ({ index, name: String(file).split(/[\\/]/).pop(), path: file })),
      });
    } catch (err) { logger.debug('build outcome project sync failed', { error: (err as Error).message }); }
  });
  bus.on('myket:deploy', (payload: { buildId?: string; stage?: string; status?: string; error?: string }) => {
    try {
      const buildId = String(payload.buildId || ''); if (!buildId) return;
      const project = networkService.listProjects({ limit: 500 }).find(p => p.buildId === buildId);
      if (!project) return;
      const myket = { ...project.myket, deployStage: payload.stage || '', status: payload.status || '', deployError: payload.error || '', updatedAt: Date.now() };
      networkService.upsertProject({ id: project.id, myket, status: payload.status === 'failed' ? 'needs_repair' : project.status, stage: payload.stage || project.stage }, { nodeId: 'central', eventMessage: `انتشار مایکت: ${payload.stage || ''}${payload.error ? ` — ${String(payload.error).slice(0, 140)}` : ''}` });
    } catch { /* best effort */ }
  });
  bus.on('myket:deployed', (payload: { buildId?: string; packageName?: string; status?: string; published?: boolean; message?: string; appUrl?: string }) => {
    try {
      const buildId = String(payload.buildId || ''); if (!buildId) return;
      const project = networkService.listProjects({ limit: 500 }).find(p => p.buildId === buildId || (payload.packageName && p.packageName === payload.packageName));
      if (!project) return;
      const status = payload.published ? 'published' : payload.status === 'in_review' ? 'under_review' : payload.status || project.status;
      const myket = { ...project.myket, status: payload.status || '', published: Boolean(payload.published), myketUrl: payload.appUrl || project.myket.myketUrl || '', message: payload.message || '', updatedAt: Date.now() };
      networkService.upsertProject({ id: project.id, myket, status, stage: payload.status || 'store', metadata: { publishedConfirmed: Boolean(payload.published) } }, { nodeId: 'central', eventMessage: payload.published ? 'انتشار در مایکت تأیید شد' : `وضعیت مایکت: ${payload.status || ''}` });
    } catch { /* best effort */ }
  });
  try {
    const migration = networkService.migrateLegacyData();
    logger.info('central network data reconciled', migration);
  } catch (err) {
    logger.warn('legacy central migration failed', { error: (err as Error).message });
  }
  bus.on('build:outcome', (payload: { appName?: string; ok?: boolean; error?: string }) => {
    evolution.observeBuildOutcome({ appName: String(payload.appName || 'اپ'), ok: Boolean(payload.ok), error: payload.error });
  });
  for (const buildId of resumableBuilds) {
    try { buildService.resume(buildId, { fromStartup: true }); }
    catch (err) { logger.warn('could not schedule build resume', { buildId, error: (err as Error).message }); }
  }
  const telegram = new TelegramBot(configStore, network, opencode, resources, queue, research, buildService, autopilot, evolution, myketDeploy, secretRequests, keyAgent);

  resources.on('sample', snapshot => bus.emit('resource', snapshot));
  network.on('up', health => bus.emit('network', { status: 'up', health }));
  network.on('down', health => bus.emit('network', { status: 'down', health }));

  const app = await createServer({ configStore, resources, network, opencode, research, telegram, queue, browser, builds: buildService, arion, myket, myketDeploy, autopilot, evolution, requests: secretRequests, keyAgent, upgrader, networkService, centralSync });

  try {
    await app.listen({ port: config.server.port, host: config.server.host });
  } catch (err) {
    logger.error('failed to bind backend port', { error: (err as Error).message, port: config.server.port });
    process.exitCode = 1;
    return;
  }
  configStore.writeRuntime();

  const systemProfile = detectSystemProfile();
  const initialAgents = effectiveBuildAgents(config.autopilot);
  queue.setBuildConcurrency(initialAgents);
  opencode.setMaxActive(initialAgents + 2);
  logger.info('system profile detected', {
    os: systemProfile.osName, arch: systemProfile.arch, cpuThreads: systemProfile.cpuThreads,
    totalMemMb: systemProfile.totalMemMb, freeDiskGb: systemProfile.freeDiskGb,
    recommendedAgents: systemProfile.recommendedAgents, effectiveAgents: initialAgents,
    autoScale: config.autopilot.autoScale !== false,
  });
  resources.start();
  network.start();
  queue.start();
  autopilot.start();
  evolution.start();
  myketDeploy.start();
  keyAgent.start();
  upgrader.start();
  networkService.start();
  centralSync.start();
  if (config.telegram.enabled) {
    try { await telegram.start(); } catch (err) { logger.error('telegram start failed', { error: (err as Error).message }); }
  }

  logger.info('AppFactory core online', { url: `http://${config.server.host}:${config.server.port}`, pid: process.pid, setupComplete: config.app.setupComplete, dataDir: paths.dataDir });
  // Keep a lightweight heartbeat log;
  const heartbeat = setInterval(() => {
    const snapshot = resources.getLatest();
    logger.debug('core heartbeat', { availableMb: snapshot?.availableMb, level: snapshot?.level, research: research.current()?.status, queue: queue.size() });
  }, 120_000);
  heartbeat.unref?.();

  // ---------- OpenCode + memory watchdog ----------
  let lastMemoryFreeAt = 0;
  let lastOpencodeRestartAt = 0;
  let opencodeWasDown = false;
  const runnerBase = (config.build.runnerUrl || 'http://127.0.0.1:4790').replace(/\/$/, '');
  const watchdog = setInterval(() => {
    void (async () => {
      try {
        // 1) OpenCode service health: if it was closed (e.g. OOM), ask the host runner to start it again.
        let alive = false;
        try {
          const disc = opencode.discover();
          const res = await fetch(`${disc.baseUrl}/api/info`, { signal: AbortSignal.timeout(4000) });
          alive = res.status < 500;
        } catch { alive = false; }
        if (!alive) {
          if (!opencodeWasDown) logger.warn('OpenCode service unreachable; requesting auto-restart');
          opencodeWasDown = true;
          if (Date.now() - lastOpencodeRestartAt > 20_000) {
            lastOpencodeRestartAt = Date.now();
            try {
              const res = await fetch(`${runnerBase}/opencode/ensure`, {
                method: 'POST', headers: { 'content-type': 'application/json', 'x-appfactory-token': configStore.getSecrets().apiToken }, body: '{}', signal: AbortSignal.timeout(40_000),
              });
              const data = await res.json().catch(() => ({})) as { ok?: boolean; started?: boolean; already?: boolean; port?: number; error?: string };
              if (res.ok && data.ok) { logger.info('OpenCode service restored by watchdog', { port: data.port, started: data.started, already: data.already }); opencodeWasDown = false; }
              else logger.warn('OpenCode auto-restart not ready yet', data);
            } catch (err) { logger.warn('OpenCode auto-restart request failed', { error: (err as Error).message }); }
          }
        } else if (opencodeWasDown) {
          opencodeWasDown = false;
          logger.info('OpenCode service is back online');
        }
        // 2) Memory guard: free emulator/AI browser before RAM fills up and OOM-kills OpenCode.
        const snap = resources.getLatest();
        const resCfg = configStore.get().resources;
        if (snap && (snap.level !== 'normal' || snap.availableMb < resCfg.warningAvailableMb || snap.swapPercent >= 70)) {
          if (snap.level === 'critical' || snap.availableMb < resCfg.criticalAvailableMb) { try { browser.stop(); } catch { /* optional */ } }
          if (Date.now() - lastMemoryFreeAt > 45_000) {
            lastMemoryFreeAt = Date.now();
            try {
              await fetch(`${runnerBase}/memory/free`, {
                method: 'POST', headers: { 'content-type': 'application/json', 'x-appfactory-token': configStore.getSecrets().apiToken }, body: '{}', signal: AbortSignal.timeout(50_000),
              });
              logger.info('memory guard requested host cleanup', { availableMb: snap.availableMb, swapPercent: snap.swapPercent, level: snap.level });
            } catch { /* best effort */ }
          }
        }
      } catch (err) { logger.debug('watchdog tick error', { error: (err as Error).message }); }
    })();
  }, 20_000);
  watchdog.unref?.();

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info('shutting down', { signal });
    clearInterval(heartbeat);
    clearInterval(watchdog);
    telegram.stop();
    network.stop();
    resources.stop();
    queue.stop();
    autopilot.stop();
    evolution.stop();
    myketDeploy.stop();
    keyAgent.stop();
    upgrader.stop();
    networkService.stop();
    centralSync.stop();
    try { await app.close(); } catch { /* ignore */ }
    try { await browser.stop(); } catch { /* ignore */ }
    try { await research.stop(); } catch { /* keep whatever session existed */ }
    try { getDb().close(); } catch { /* ignore */ }
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('unhandledRejection', reason => logger.error('unhandled rejection', { error: (reason as Error)?.message || String(reason) }));
  process.on('uncaughtException', err => { logger.error('uncaught exception', { error: err.message, stack: err.stack?.split('\n').slice(0, 5) }); });
}

main().catch(err => {
  logger.error('core failed to start', { error: (err as Error).message, stack: (err as Error).stack?.split('\n').slice(0, 8) });
  // eslint-disable-next-line no-console
  console.error((err as Error).message);
  process.exit(1);
});
