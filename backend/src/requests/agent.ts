import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ConfigStore } from '../config/index.js';
import type { TaskQueue } from '../queue/queue.js';
import type { SecretRequest, SecretRequestsService } from './service.js';
import { getExportedApp, listExportedApps } from '../build/exports.js';
import { bus } from '../lib/bus.js';
import { logger } from '../lib/logger.js';
import { audit } from '../db/research.js';


function ocTmpDir(): string {
  return process.env.APPFACTORY_TMP_DIR || (process.platform === 'win32' ? path.join(os.tmpdir(), 'opencode') : '/tmp/opencode');
}

interface AgentResult {
  ok?: boolean;
  answers?: Record<string, string>;
  message?: string;
  stage?: string;
  needsLogin?: boolean;
  needsOtp?: boolean;
  log?: Array<string | { stage?: string }>;
}

/**
 * 5th arm: autonomous web key-extraction agent. Picks pending credential
 * requests (Tapsell app/zone keys, Myket billing RSA/products) and drives the
 * host browser agent (Playwright) to log in, create the app/zones/products and
 * return answers into the encrypted request store.
 */
export class KeyAgentService {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private activeRequestId: string | null = null;
  private lastError: string | null = null;
  private lastResult: { requestId: string; ok: boolean; stage: string; message: string; at: number } | null = null;
  private retryAt = new Map<string, number>();

  constructor(
    private configStore: ConfigStore,
    private requests: SecretRequestsService,
    private queue: TaskQueue,
  ) {
    this.queue.register('key_agent', async task => {
      await this.execute(String(task.payload.requestId || ''));
    });
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, 25_000);
    this.timer.unref?.();
    setTimeout(() => { void this.tick(); }, 35_000).unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  status() {
    const pending = this.requests.list({ status: 'pending' });
    return {
      enabled: true,
      activeRequestId: this.activeRequestId,
      pending: pending.length,
      lastError: this.lastError,
      lastResult: this.lastResult,
      note: `عامل وب کلیدها: تپسل (ساخت اپ/زون) و مایکت (RSA/محصولات). برای تپسل یا باید پروفایل مرورگر ${ocTmpDir()}/tapsell-profile لاگین باشد یا نام کاربری/رمز پنل در پرسشنامه ثبت شود.`,
    };
  }

  private ensureTapsellRequests(): void {
    try {
      for (const app of listExportedApps()) {
        if (!app.arion?.appId || app.arion.connectionStatus !== 'connected') continue;
        if (!/^(amiraligrr|ir)\.appfactory\./i.test(app.packageName)) continue;
        const answers = this.requests.getAnswers(app.packageName, 'tapsell');
        if (answers.appKey) continue;
        const existing = this.requests.list({ packageName: app.packageName }).find(item => item.provider === 'tapsell' && item.status !== 'skipped');
        if (existing) continue;
        const created = this.requests.ensure({
          provider: 'tapsell', appName: app.appName, packageName: app.packageName, buildId: app.buildId,
          reason: `برای نمایش تبلیغات تپسل در این اپ، عامل وب باید اپ و زون‌ها را در پنل تپسل بسازد و شناسه‌ها را برگرداند. اگر عامل به پنل تپسل دسترسی ندارد، ایمیل/رمز پنل تپسل را در پرسشنامه وارد کن یا در پروفایل ${ocTmpDir()}/tapsell-profile یک‌بار وارد شو.`,
        });
        logger.info('key agent ensured Tapsell request for exported app', { packageName: app.packageName, requestId: created.id });
      }
    } catch (err) { logger.warn('ensureTapsellRequests failed', { error: (err as Error).message }); }
  }

  async tick(force = false): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      if (this.configStore.get().app.paused) return;
      this.ensureTapsellRequests();
      if (this.activeRequestId || this.queue.hasPendingOrRunning('key_agent')) return;
      const pending = this.requests.list({ status: 'pending' }).filter(item => {
        if (!['tapsell', 'myket_billing'].includes(item.provider)) return false;
        // Tapsell needs the exported app icon; wait until build artifacts exist.
        if (item.provider === 'tapsell' && !getExportedApp(item.buildId || '')) return false;
        return force || Date.now() >= (this.retryAt.get(item.id) || 0);
      });
      // Prioritise key requests for apps that are currently building/finished.
      const item = pending.find(req => req.buildId || getExportedApp(req.buildId || '')) || pending[0];
      if (!item) return;
      this.queue.enqueue('key_agent', { requestId: item.id }, { priority: 15, maxAttempts: 1 });
      logger.info('key agent queued request', { requestId: item.id, provider: item.provider, packageName: item.packageName });
    } finally {
      this.ticking = false;
    }
  }

  triggerRequest(requestId: string): { ok: boolean; message: string } {
    const request = this.requests.find(requestId);
    if (!request) return { ok: false, message: 'درخواست پیدا نشد' };
    if (request.status !== 'pending') return { ok: false, message: 'این درخواست دیگر در انتظار نیست' };
    if (this.activeRequestId || this.queue.hasPendingOrRunning('key_agent')) return { ok: false, message: 'عامل کلیدها همین حالا مشغول است' };
    this.retryAt.delete(requestId);
    this.queue.enqueue('key_agent', { requestId }, { priority: 30, maxAttempts: 1 });
    return { ok: true, message: 'عامل وب برای استخراج کلیدها اجرا شد' };
  }

  private async execute(requestId: string): Promise<void> {
    const request = this.requests.find(requestId) as SecretRequest | null;
    if (!request || request.status !== 'pending') return;
    this.activeRequestId = requestId;
    this.lastError = null;
    const setStage = (stage: string) => bus.emit('keys:progress', { requestId, provider: request.provider, appName: request.appName, stage });
    try {
      setStage('آماده‌سازی اطلاعات عامل');
      const app = request.buildId ? getExportedApp(request.buildId) : null;
      const existingAnswers = this.requests.getAnswers(request.packageName, request.provider);
      const secrets = this.configStore.getSecrets();
      const providerSecrets = (() => { try { return JSON.parse(secrets.providerSecrets || '{}') as Record<string, Record<string, string>>; } catch { return {}; } })();
      const payload = {
        requestId,
        provider: request.provider,
        appName: request.appName,
        packageName: request.packageName,
        fields: request.fields,
        plan: app?.plan || {},
        iconPath: app?.iconPath || '',
        description: app ? (() => { try { return fs.readFileSync(app.storeDescriptionPath || app.descriptionPath, 'utf8').slice(0, 1800); } catch { return app.tagline; } })() : '',
        username: existingAnswers.panelUsername || (request.provider === 'myket_billing' ? (secrets.myketPanelUsername || providerSecrets[`${request.packageName}:myket_billing`]?.panelUsername || '') : (providerSecrets[`${request.packageName}:tapsell`]?.panelUsername || '')),
        password: existingAnswers.panelPassword || (request.provider === 'myket_billing' ? (secrets.myketPanelPassword || providerSecrets[`${request.packageName}:myket_billing`]?.panelPassword || '') : (providerSecrets[`${request.packageName}:tapsell`]?.panelPassword || '')),
        profileDir: request.provider === 'tapsell' ? (process.env.APPFACTORY_TAPSELL_PROFILE || (process.platform === 'win32' ? path.join(os.tmpdir(), 'opencode', 'tapsell-agent-me') : '/tmp/opencode/tapsell-agent-me')) : (process.env.APPFACTORY_MYKET_PROFILE || (process.platform === 'win32' ? path.join(os.tmpdir(), 'opencode', 'myket-profile') : '/tmp/opencode/myket-profile')),
        autoSubmit: Boolean(this.configStore.get().myket.autoSubmitForReview),
      };
      setStage('اجرای عامل وب در پنل');
      const runnerUrl = (this.configStore.get().build.runnerUrl || 'http://127.0.0.1:4790').replace(/\/$/, '');
      let data: AgentResult = {};
      try {
        const response = await fetch(`${runnerUrl}/agent/keys`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-appfactory-token': secrets.apiToken },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(600_000),
        });
        const text = await response.text();
        try { data = JSON.parse(text) as AgentResult; } catch { data = { ok: false, message: text.slice(0, 400) }; }
      } catch (err) {
        throw new Error(`ارتباط با عامل وب ممکن نشد: ${(err as Error).message}`);
      }
      const answers = data.answers && typeof data.answers === 'object' ? data.answers : {};
      if (data.ok && Object.keys(answers).length) {
        try {
          this.requests.answer(requestId, answers, `key-agent · ${data.message || data.stage || 'done'}`);
        } catch (answerErr) {
          // Non-required fields only: store raw answers into the request preview via answer if possible.
          logger.warn('key agent answer validation issue', { requestId, error: (answerErr as Error).message });
        }
        this.lastResult = { requestId, ok: true, stage: data.stage || 'done', message: data.message || 'کلیدها استخراج شد', at: Date.now() };
        audit('key-agent', 'requests.keys_extracted', `${request.provider} · ${request.packageName} · ${Object.keys(answers).join(',')}`);
        logger.info('key agent extracted credentials', { requestId, provider: request.provider, fields: Object.keys(answers) });
        bus.emit('keys:updated', { requestId, ok: true, provider: request.provider, appName: request.appName, message: data.message || '' });
      } else {
        const message = data.message || 'عامل وب نتوانست کلیدها را استخراج کند';
        this.lastError = message;
        this.lastResult = { requestId, ok: false, stage: data.stage || 'needs_owner', message, at: Date.now() };
        this.retryAt.set(requestId, Date.now() + 30 * 60_000);
        audit('key-agent', 'requests.keys_pending', `${request.provider} · ${request.packageName} · ${message.slice(0, 120)}`, 'warn');
        logger.warn('key agent needs owner action', { requestId, provider: request.provider, message: message.slice(0, 300), needsLogin: Boolean(data.needsLogin), needsOtp: Boolean(data.needsOtp) });
        bus.emit('keys:updated', { requestId, ok: false, provider: request.provider, appName: request.appName, message, needsLogin: Boolean(data.needsLogin), needsOtp: Boolean(data.needsOtp) });
      }
    } catch (err) {
      const message = (err as Error).message.slice(0, 600);
      this.lastError = message;
      this.lastResult = { requestId, ok: false, stage: 'error', message, at: Date.now() };
      this.retryAt.set(requestId, Date.now() + 15 * 60_000);
      logger.warn('key agent failed', { requestId, error: message });
      bus.emit('keys:updated', { requestId, ok: false, provider: request.provider, appName: request.appName, message });
    } finally {
      this.activeRequestId = null;
      this.ticking = false;
    }
  }
}
