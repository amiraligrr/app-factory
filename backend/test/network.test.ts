import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'appfactory-net-'));
process.env.APPFACTORY_DATA_DIR = tmp;
process.env.APPFACTORY_CONFIG_DIR = path.join(tmp, 'config');
process.env.APPFACTORY_BUILDS_DIR = path.join(tmp, 'builds');
process.env.APPFACTORY_EXPORTS_DIR = path.join(tmp, 'exports');

const { ConfigStore } = await import('../src/config/index.js');
const { getDb } = await import('../src/db/index.js');
const { NetworkService } = await import('../src/network/service.js');
const { decidePricing, PRICE_TIERS_TOMAN } = await import('../src/monetization/pricing.js');

const configStore = new ConfigStore();
configStore.load();
const service = new NetworkService(configStore);

test('enrollment, registration, auth, heartbeat and capacity telemetry work', () => {
  const enrollment = service.createEnrollmentToken('test-worker', 1, 'owner');
  assert.ok(enrollment.token.startsWith('enr_'));
  const reg = service.registerWorker({
    enrollmentToken: enrollment.token, name: 'Worker A', hostname: 'host-a', platform: 'linux',
    osName: 'Linux', arch: 'x64', roles: ['idea_validation', 'android_development'],
    hardware: { cpuThreads: 8, totalMemMb: 16384, recommendedAgents: 4 },
  }, '127.0.0.1');
  assert.ok(reg.workerId.startsWith('wrk_'));
  assert.ok(reg.deviceToken.startsWith('wkt_'));
  assert.throws(() => service.registerWorker({ enrollmentToken: enrollment.token, name: 'dup' }), /استفاده/);
  assert.throws(() => service.authenticateWorker(reg.workerId, 'bad-token'));
  const hb = service.heartbeat(reg.workerId, reg.deviceToken, {
    telemetry: { cpuPercent: 12, totalMemMb: 16384, availableMemMb: 9000, opencodeProcesses: 0, opencodeRssMb: 0, activeOpencode: 0, diskFreeGb: 120 },
    testedMaxConcurrency: 0,
  });
  assert.equal(hb.ok, true);
  const cap = hb.capacity as Record<string, unknown>;
  assert.ok(Number(cap.maxBuilds) >= 1);
  assert.ok(Number(cap.maxOpenCode) >= 1);
  const worker = service.getWorker(reg.workerId);
  assert.equal(worker?.online, true);
  assert.equal(worker?.name, 'Worker A');
});

test('adaptive scheduler claims role-matching tasks and project pipeline advances', () => {
  const enrollment = service.createEnrollmentToken('claim-worker', 1, 'owner');
  const reg = service.registerWorker({
    enrollmentToken: enrollment.token, name: 'Worker B', hostname: 'host-b', platform: 'linux',
    osName: 'Linux', arch: 'x64', roles: ['idea_validation', 'product_planning', 'android_development'],
    hardware: { cpuThreads: 16, totalMemMb: 32768, recommendedAgents: 8 },
  }, '127.0.0.1');
  service.heartbeat(reg.workerId, reg.deviceToken, {
    telemetry: { cpuPercent: 5, totalMemMb: 32768, availableMemMb: 20000, opencodeProcesses: 0, opencodeRssMb: 0, activeOpencode: 0 },
    testedMaxConcurrency: 6,
  });
  const db = getDb();
  bindCandidate();
  const project = service.upsertProject({
    id: 'prj_test_pipeline', candidateId: 'cand_test_pipeline', title: 'دفتر خرج هوشمند', appName: 'خرج‌یار',
    status: 'idea', stage: 'discovered', originalIdea: 'مدیریت خرج روزانه', score: 78,
    features: ['ثبت هزینه', 'نمودار', 'دسته‌بندی', 'جستجو', 'پشتیبان'],
  });
  const created = service.createTask({
    projectId: project.id, role: 'idea_validation', title: 'اعتبارسنجی', priority: 80,
    idempotencyKey: 'validation:prj_test_pipeline', prompt: 'validate',
  });
  assert.equal(created.created, true);
  // idempotency
  assert.equal(service.createTask({ projectId: project.id, role: 'idea_validation', idempotencyKey: 'validation:prj_test_pipeline' }).created, false);
  // a heavy-only worker role mismatch: task requiring android_development must not be claimed by research-only
  const researchOnly = service.registerWorker({
    enrollmentToken: service.createEnrollmentToken('research-only', 1, 'owner').token, name: 'Worker C', hostname: 'host-c', platform: 'linux',
    osName: 'Linux', arch: 'x64', roles: ['market_research'], hardware: { cpuThreads: 4, totalMemMb: 8192, recommendedAgents: 2 },
  });
  service.heartbeat(researchOnly.workerId, researchOnly.deviceToken, { telemetry: { availableMemMb: 5000, cpuPercent: 5, totalMemMb: 8192 }, testedMaxConcurrency: 2 });
  const wrongClaim = service.claimTask(researchOnly.workerId, researchOnly.deviceToken);
  assert.equal(wrongClaim.task, null);
  const claim = service.claimTask(reg.workerId, reg.deviceToken);
  assert.ok(claim.task);
  assert.equal(claim.task?.role, 'idea_validation');
  assert.equal(claim.task?.project?.id, project.id);
  service.updateTaskProgress(reg.workerId, reg.deviceToken, claim.task!.id, { progress: 50, message: 'در حال اعتبارسنجی' });
  const done = service.completeTask(reg.workerId, reg.deviceToken, claim.task!.id, {
    ok: true,
    result: { improvedName: 'خرج‌یار', improvedIdea: 'دفتر خرج ساده و نمودار واقعی', features: ['ثبت هزینه', 'نمودار خطی', 'دسته‌بندی', 'جستجو', 'خروجی CSV', 'همگام‌سازی اختیاری'], category: 'finance' },
  });
  assert.equal(done.ok, true);
  const updated = service.getProject(project.id);
  assert.equal(updated?.status, 'validated');
  assert.ok(updated?.pricing && Number((updated.pricing as Record<string, unknown>).priceToman) >= 49000);
  const followup = service.listTasks({ projectId: project.id });
  assert.ok(followup.some(t => t.role === 'product_planning' && t.status === 'queued'));
});

test('worker disconnect recovers leased tasks and marks worker offline', async () => {
  const enrollment = service.createEnrollmentToken('lease-worker', 1, 'owner');
  const reg = service.registerWorker({
    enrollmentToken: enrollment.token, name: 'Worker D', hostname: 'host-d', platform: 'linux', osName: 'Linux', arch: 'x64',
    roles: ['maintenance'], hardware: { cpuThreads: 8, totalMemMb: 16384, recommendedAgents: 4 },
  }, '127.0.0.1');
  service.heartbeat(reg.workerId, reg.deviceToken, { telemetry: { availableMemMb: 9000, cpuPercent: 5, totalMemMb: 16384 } });
  const project = service.upsertProject({ id: 'prj_lease', title: 'پروژهٔ تست', appName: 'تست', status: 'idea' });
  const created = service.createTask({ projectId: project.id, role: 'maintenance', title: 'کار نگهداری', requiredRoles: ['maintenance'], maxAttempts: 2 });
  const claim = service.claimTask(reg.workerId, reg.deviceToken);
  assert.ok(claim.task);
  const db = getDb();
  db.prepare(`UPDATE network_tasks SET lease_until=? WHERE id=?`).run(Date.now() - 1000, claim.task!.id);
  db.prepare(`UPDATE workers SET last_heartbeat=? WHERE id=?`).run(Date.now() - 10 * 60_000, reg.workerId);
  await (service as unknown as { tick: () => Promise<void> }).tick();
  const task = service.getTask(claim.task!.id);
  assert.equal(task?.status, 'queued');
  assert.equal(task?.workerId, '');
  const worker = service.getWorker(reg.workerId);
  assert.equal(worker?.online, false);
  assert.equal(worker?.status, 'offline');
});

test('worker token rotation, revocation and sync are idempotent', () => {
  const enrollment = service.createEnrollmentToken('sync-worker', 1, 'owner');
  const reg = service.registerWorker({
    enrollmentToken: enrollment.token, name: 'Worker E', hostname: 'host-e', platform: 'win32', osName: 'Windows', arch: 'x64',
    roles: ['market_research'], hardware: { cpuThreads: 8, totalMemMb: 16384, recommendedAgents: 4 },
  }, '127.0.0.1');
  const rotated = service.rotateWorkerToken(reg.workerId);
  assert.ok(rotated.deviceToken && rotated.deviceToken !== reg.deviceToken);
  assert.throws(() => service.authenticateWorker(reg.workerId, reg.deviceToken));
  const payload = {
    sessions: [{ id: 'ses_remote_1', title: 'Remote research', status: 'completed', phase: 'completed', summary: 'ok' }],
    candidates: [{ id: 'cand_remote_1', sessionId: 'ses_remote_1', title: 'Remote idea', concept: 'c', totalScore: 77, status: 'new' }],
    projects: [{ id: 'prj_remote_1', title: 'Remote App', packageName: 'amiraligrr.appfactory.remoteapp', status: 'building' }],
  };
  const first = service.syncFromWorker(reg.workerId, rotated.deviceToken, payload);
  const second = service.syncFromWorker(reg.workerId, rotated.deviceToken, payload);
  assert.equal(first.total, 3);
  assert.equal(second.total, 3);
  const db = getDb();
  assert.equal(Number((db.prepare(`SELECT COUNT(*) AS c FROM candidates WHERE id='cand_remote_1'`).get() as { c: number }).c), 1);
  assert.equal(Number((db.prepare(`SELECT COUNT(*) AS c FROM projects WHERE id='prj_remote_1'`).get() as { c: number }).c), 1);
  assert.equal(service.revokeWorker(reg.workerId).ok, true);
  assert.throws(() => service.authenticateWorker(reg.workerId, rotated.deviceToken));
});

test('pricing engine selects justified tiers from documented reference list', () => {
  assert.deepEqual(Array.from(PRICE_TIERS_TOMAN), [49000, 69000, 79000, 99000, 119000, 149000, 179000, 199000]);
  const low = decidePricing({ category: 'utility', score: 25, features: ['a'] });
  const high = decidePricing({ category: 'finance', score: 95, features: Array.from({ length: 10 }, (_, i) => `f${i}`), hasIap: true });
  assert.ok(low.priceToman >= 49000 && high.priceToman > low.priceToman);
  assert.ok(high.reason.length > 10);
  assert.equal(high.products[0].skuId, 'premium_unlock');
});

function bindCandidate() {
  const db = getDb();
  db.prepare(`INSERT OR IGNORE INTO research_sessions(id,title,query,status,phase,phase_index,options_json,counters_json,summary,created_at,updated_at) VALUES('ses_test_pipeline','test','','completed','completed',0,'{}','{}','',?,?)`).run(Date.now(), Date.now());
  db.prepare(`INSERT OR IGNORE INTO candidates(id,session_id,title,normalized,concept,problem,target_users,solution,gaps,differentiators,complexity,monetization_json,score_json,total_score,confidence,evidence_json,status,created_at,updated_at) VALUES('cand_test_pipeline','ses_test_pipeline','دفتر خرج هوشمند','دفتر خرج هوشمند','concept','problem','users','solution','','','MEDIUM','{}','{}',78,'medium','[]','approved',?,?)`).run(Date.now(), Date.now());
}

test.after(() => {
  service.stop();
  try { getDb().close(); } catch { /* ignore */ }
  fs.rmSync(tmp, { recursive: true, force: true });
});
