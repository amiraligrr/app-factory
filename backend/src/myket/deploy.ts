import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ConfigStore } from '../config/index.js';
import type { TaskQueue } from '../queue/queue.js';
import { paths } from '../config/index.js';
import { appendExportedUpdate, getExportedApp, listExportedApps, updateExportedStoreMeta } from '../build/exports.js';
import { getBuild } from '../db/builds.js';
import { getDb } from '../db/index.js';
import { pricingFromPlan } from '../monetization/pricing.js';
import type { SecretRequestsService } from '../requests/service.js';
import { audit } from '../db/research.js';
import { bus } from '../lib/bus.js';
import { logger } from '../lib/logger.js';

export interface DeployPayload {
  buildId: string;
  auto?: boolean;
}

/**
 * 4th arm: continuously uploads finished apps (APK + description + icon +
 * screenshots) to the Myket developer panel through the host runner, and
 * submits them for review when autoSubmitForReview is enabled.
 */
export class MyketDeployService {
  private timer: NodeJS.Timeout | null = null;
  private ticking = false;
  private activeBuildId: string | null = null;
  private lastQueuedBuildId: string | null = null;
  private lastRunAt = 0;
  private lastResult: { buildId: string; ok: boolean; stage: string; message: string; at: number; productsCreated?: Array<Record<string, unknown>> } | null = null;
  private lastError: string | null = null;
  private retryAt = new Map<string, number>();
  private createLimitUntil = 0;

  constructor(
    private configStore: ConfigStore,
    private queue: TaskQueue,
    private requests?: SecretRequestsService,
  ) {
    this.queue.register('myket_deploy', async task => {
      await this.execute(String(task.payload.buildId || ''));
    });
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, 20_000);
    this.timer.unref?.();
    setTimeout(() => { void this.tick(); }, 25_000).unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  status() {
    const cfg = this.configStore.get().myket;
    const secrets = this.configStore.getSecrets();
    return {
      enabled: Boolean(cfg.deployArm),
      autoSubmitForReview: Boolean(cfg.autoSubmitForReview),
      hasPanelCredentials: Boolean(secrets.myketPanelUsername && secrets.myketPanelPassword),
      activeBuildId: this.activeBuildId,
      lastQueuedBuildId: this.lastQueuedBuildId,
      lastRunAt: this.lastRunAt || null,
      lastResult: this.lastResult,
      lastError: this.lastError,
      pending: this.pendingApps().length,
    };
  }

  private pendingApps() {
    return listExportedApps().filter(app => this.needsDeploy(app));
  }

  private exportedQa(app: ReturnType<typeof listExportedApps>[number]): Record<string, unknown> | null {
    try {
      const row = getDb().prepare(`SELECT qa_json FROM projects WHERE build_id=? ORDER BY updated_at DESC LIMIT 1`).get(app.buildId) as { qa_json?: string } | undefined;
      if (!row?.qa_json) return null;
      return JSON.parse(row.qa_json) as Record<string, unknown>;
    } catch { return null; }
  }

  private needsDeploy(app: ReturnType<typeof listExportedApps>[number]): boolean {
    const qa = this.exportedQa(app);
    if (qa && String(qa.status || '') === 'failed') return false;
    const status = app.store?.uploadStatus || (app.store?.published ? 'published' : 'not_uploaded');
    const pendingUpdateId = app.store?.pendingUpdateBuildId || '';
    const pendingUpdate = Boolean(pendingUpdateId || status === 'needs_update');
    if (status === 'uploading' || status === 'in_review' || status === 'published' || pendingUpdate) {
      if (!pendingUpdateId) return false;
      const updateBuild = getBuild(pendingUpdateId);
      // Wait until the update build finished AND its artifacts were exported under the new build id.
      if (!updateBuild || updateBuild.status !== 'completed') return false;
      if (app.buildId !== updateBuild.id) return false;
    }
    if (status === 'needs_attention') return false; // requires owner action (OTP / manual fix)
    if (Number(app.store?.nextRetryAt || 0) > Date.now()) return false;
    if (status === 'failed') {
      const attempts = Number(app.store?.deployAttempts || 0);
      if (attempts >= 3) return false;
      const retry = this.retryAt.get(app.buildId) || 0;
      if (Date.now() < retry) return false;
    }
    if (!app.apkPath || !fs.existsSync(app.apkPath)) return false;
    if (!app.screenshots?.length) return false;
    // Auto-deploy only verified ARION-connected exports (new quality-gated builds).
    if (app.arion?.appId && app.arion.connectionStatus && app.arion.connectionStatus !== 'connected') return false;
    if (!app.arion?.appId) return false;
    return true;
  }

  async tick(): Promise<void> {
    if (this.ticking) return;
    this.ticking = true;
    try {
      const cfg = this.configStore.get().myket;
      if (!cfg.deployArm || this.configStore.get().app.paused) return;
      if (Date.now() < this.createLimitUntil) return;
      const secrets = this.configStore.getSecrets();
      if (!secrets.myketPanelUsername || !secrets.myketPanelPassword) return;
      if (this.activeBuildId || this.queue.hasPendingOrRunning('myket_deploy')) return;
      const app = this.pendingApps()[0];
      if (!app) return;
      this.lastQueuedBuildId = app.buildId;
      this.queue.enqueue('myket_deploy', { buildId: app.buildId, auto: true }, { priority: 25, maxAttempts: 1 });
      logger.info('myket deploy arm queued app', { buildId: app.buildId, appName: app.appName });
    } finally {
      this.ticking = false;
    }
  }

  /** Manual trigger from panel/Telegram: deploys or re-submits a finished app. */
  trigger(buildId: string): { ok: boolean; message: string } {
    const app = getExportedApp(buildId);
    if (!app) return { ok: false, message: 'اپ صادرشده پیدا نشد' };
    const secrets = this.configStore.getSecrets();
    if (!secrets.myketPanelUsername || !secrets.myketPanelPassword) return { ok: false, message: 'ورود پنل مایکت ذخیره نشده است' };
    if (this.activeBuildId === buildId || this.queue.hasPendingOrRunning('myket_deploy')) return { ok: false, message: 'بازوی انتشار مایکت همین حالا مشغول است' };
    this.retryAt.delete(buildId);
    this.createLimitUntil = 0;
    updateExportedStoreMeta(buildId, { uploadStatus: 'ready_to_upload', deployError: '', deployAttempts: 0, nextRetryAt: 0 });
    this.queue.enqueue('myket_deploy', { buildId, auto: false }, { priority: 30, maxAttempts: 1 });
    return { ok: true, message: 'در صف انتشار به مایکت قرار گرفت' };
  }

  private async execute(buildId: string): Promise<void> {
    const app = getExportedApp(buildId);
    if (!app) throw new Error('اپ صادرشده پیدا نشد');
    const cfg = this.configStore.get().myket;
    const secrets = this.configStore.getSecrets();
    if (!secrets.myketPanelUsername || !secrets.myketPanelPassword) {
      throw new Error('ورود پنل مایکت ذخیره نشده است');
    }
    this.activeBuildId = buildId;
    this.lastError = null;
    const previousAttempts = Number(app.store?.deployAttempts || 0);
    const startedAt = Date.now();
    const setStage = (stage: string) => {
      updateExportedStoreMeta(buildId, { uploadStatus: 'uploading', deployStage: stage, lastDeployAt: new Date().toISOString() });
      bus.emit('myket:deploy', { buildId, appName: app.appName, stage, status: 'uploading' });
    };
    try {
      setStage('آماده‌سازی بستهٔ انتشار');
      const description = (() => {
        for (const candidate of [app.storeDescriptionPath, app.descriptionPath]) {
          try {
            if (candidate && fs.existsSync(candidate)) {
              const raw = fs.readFileSync(candidate, 'utf8');
              // STORE_DESCRIPTION.md is plain Persian with emojis; DESCRIPTION.md has markdown headings.
              const text = raw.replace(/^# .+\n+/, '').replace(/\*\*/g, '').replace(/^#{1,6}\s*/gm, '').replace(/\n{3,}/g, '\n\n').trim();
              if (text) return text.slice(0, 1800);
            }
          } catch { /* try next */ }
        }
        return String((app.plan as Record<string, unknown>)?.storeDescription || app.tagline || app.appName);
      })();
      const providerSecrets = (() => { try { return JSON.parse(secrets.providerSecrets || '{}') as Record<string, Record<string, string>>; } catch { return {}; } })();
      const billingAnswers = providerSecrets[`${app.packageName.toLowerCase()}:myket_billing`] || {};
      const planText = JSON.stringify(app.plan || {});
      const needsIap = /خرید درون|درون[‌\s]?برنامه|اشتراک|premium|iap|in.?app|billing|پرداخت درون/i.test(planText);
      const projectRow = (() => { try { return getDb().prepare(`SELECT score, pricing_json, qa_json FROM projects WHERE build_id=? ORDER BY updated_at DESC LIMIT 1`).get(buildId) as Record<string, unknown> | undefined; } catch { return undefined; } })();
      let projectQa: Record<string, unknown> = {};
      try { projectQa = projectRow?.qa_json ? JSON.parse(String(projectRow.qa_json)) : {}; } catch { projectQa = {}; }
      if (String(projectQa.status || '') === 'failed') {
        throw new Error(`انتشار به‌دلیل ناموفق‌بودن دروازهٔ کیفیت (QA) مسدود شد: ${String(projectQa.summary || '')}`);
      }
      const pricing = pricingFromPlan(app.plan as Record<string, unknown>, Number(projectRow?.score || 60), { appName: app.appName });
      let products: Array<Record<string, unknown>> = [];
      try {
        if (billingAnswers.productsJson) products = JSON.parse(billingAnswers.productsJson) as Array<Record<string, unknown>>;
      } catch { products = []; }
      if (!products.length && (needsIap || pricing.products.length)) {
        products = pricing.products.map(item => ({ skuId: item.skuId, farsiTitle: item.title, title: item.title, price: pricing.priceToman }));
      }
      const payload = {
        buildId,
        appName: app.appName,
        packageName: app.packageName,
        version: app.version,
        tagline: app.tagline,
        category: String((app.plan as Record<string, unknown>)?.category || 'utility'),
        plan: app.plan,
        apkPath: app.apkPath,
        iconPath: app.iconPath,
        screenshots: app.screenshots,
        description,
        products,
        username: secrets.myketPanelUsername,
        password: secrets.myketPanelPassword,
        autoSubmit: Boolean(cfg.autoSubmitForReview),
        isUpdate: Boolean(app.store?.pendingUpdateBuildId && app.store.pendingUpdateBuildId === buildId),
        baseUrl: cfg.baseUrl || 'https://developer.myket.ir',
        profileDir: process.env.APPFACTORY_MYKET_PROFILE || (process.platform === 'win32' ? path.join(os.tmpdir(), 'opencode', 'myket-profile') : '/tmp/opencode/myket-profile'),
      };
      setStage('ورود به پنل و آپلود در مایکت');
      const token = secrets.apiToken;
      const runnerUrl = (this.configStore.get().build.runnerUrl || 'http://127.0.0.1:4790').replace(/\/$/, '');
      let response: Response;
      try {
        response = await fetch(`${runnerUrl}/myket/deploy`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-appfactory-token': token },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(720_000),
        });
      } catch (err) {
        throw new Error(`ارتباط با عامل پنل مایکت ممکن نشد: ${(err as Error).message}`);
      }
      const text = await response.text();
      let data: { ok?: boolean; published?: boolean; inReview?: boolean; reserved?: boolean; needsOtp?: boolean; stage?: string; message?: string; appUrl?: string; billingPublicKey?: string; productsCreated?: Array<Record<string, unknown>>; productErrors?: string[]; log?: string[] } = {};
      try { data = JSON.parse(text); } catch { data = { ok: false, message: text.slice(0, 400) }; }
      this.lastRunAt = Date.now();
      if (response.ok && data.ok) {
        const published = Boolean(data.published);
        const reservedOnly = Boolean(data.reserved) || (!data.inReview && !published);
        const status = published ? 'published' : data.inReview ? 'in_review' : 'needs_attention';
        const nowIso = new Date().toISOString();
        const validUrl = data.appUrl && /myket\.ir\/(app|fa\/applications\/(?!new))/.test(data.appUrl) ? data.appUrl : '';
        updateExportedStoreMeta(buildId, {
          uploadStatus: status,
          published,
          publishedAt: published ? nowIso : (app.store?.publishedAt || null),
          ...(validUrl ? { myketUrl: validUrl } : {}),
          deployStage: data.stage || (data.inReview ? 'ارسال برای بررسی' : 'پیش‌نویس/رزرو ذخیره شد'),
          deployError: reservedOnly ? 'شناسهٔ اپ در پنل مایکت رزرو/ذخیره شد؛ برای آپلود نهایی APK و ارسال بررسی، از پنل مایکت یا دکمهٔ تلگرام «ارسال به مایکت» دوباره تلاش کن.' : '',
          lastDeployAt: nowIso,
          deployAttempts: previousAttempts + 1,
          nextRetryAt: 0,
          pendingUpdateBuildId: '',
        });
        appendExportedUpdate(buildId, {
          id: `dep_${Date.now().toString(36)}`,
          type: 'deploy',
          createdAt: nowIso,
          status,
          message: data.message || (published ? 'منتشر شد' : 'برای بررسی ارسال شد'),
          durationMs: Date.now() - startedAt,
        });
        if (data.billingPublicKey) {
          try {
            const latestSecrets = this.configStore.getSecrets();
            const map = JSON.parse(latestSecrets.providerSecrets || '{}') as Record<string, Record<string, string>>;
            const key = `${app.packageName.toLowerCase()}:myket_billing`;
            map[key] = { ...(map[key] || {}), billingPublicKey: data.billingPublicKey, ...(data.productsCreated?.length ? { productsJson: JSON.stringify(data.productsCreated) } : {}) };
            const billingKeys = (() => { try { return JSON.parse(latestSecrets.myketBillingKeys || '{}') as Record<string, string>; } catch { return {}; } })();
            billingKeys[app.packageName.toLowerCase()] = data.billingPublicKey;
            this.configStore.update({}, { providerSecrets: JSON.stringify(map), myketBillingKeys: JSON.stringify(billingKeys) });
            // Auto-complete pending Myket billing questionnaire with the fetched key/SKUs.
            if (this.requests) {
              const pending = this.requests.list({ status: 'pending', packageName: app.packageName }).find(item => item.provider === 'myket_billing');
              if (pending) {
                try {
                  this.requests.answer(pending.id, {
                    billingPublicKey: data.billingPublicKey,
                    ...(data.productsCreated?.length ? { productsJson: JSON.stringify(data.productsCreated) } : {}),
                  }, 'myket-publish-agent · کلید عمومی RSA و محصولات از پنل مایکت دریافت شد');
                } catch { /* optional */ }
              }
            }
          } catch { /* optional */ }
        }
        this.lastResult = { buildId, ok: true, stage: data.stage || 'done', message: data.message || (data.inReview ? 'ارسال شد' : 'پیش‌نویس ذخیره شد'), at: Date.now(), ...(data.productsCreated?.length ? { productsCreated: data.productsCreated } : {}) };
        audit('deploy', 'myket.app_deployed', `${app.appName} (${app.packageName}) · ${status}`);
        bus.emit('myket:deployed', { buildId, appName: app.appName, packageName: app.packageName, status, published, message: data.message || '', appUrl: data.appUrl || '' });
        return;
      }
      throw Object.assign(new Error(data.message || 'عامل پنل مایکت خطا برگرداند'), {
        needsOtp: Boolean(data.needsOtp),
        stage: data.stage,
        rawLog: data.log,
      });
    } catch (err) {
      const e = err as Error & { needsOtp?: boolean };
      this.lastRunAt = Date.now();
      const message = e.message.slice(0, 800);
      this.lastError = message;
      const nowIso = new Date().toISOString();
      const limitReached = /ReachingMaxAppCreationLimit|سقف مجاز ایجاد برنامه/.test(message);
      let displayMessage = message;
      if (e.needsOtp) {
        updateExportedStoreMeta(buildId, {
          uploadStatus: 'needs_attention',
          deployStage: 'نیاز به کد تأیید پنل مایکت',
          deployError: message,
          lastDeployAt: nowIso,
          deployAttempts: previousAttempts + 1,
        });
      } else if (limitReached) {
        const nextDay = new Date();
        nextDay.setHours(24, 15, 0, 0);
        const retryAt = nextDay.getTime();
        this.retryAt.set(buildId, retryAt);
        this.createLimitUntil = retryAt;
        displayMessage = 'سقف مجاز ساخت اپ جدید در مایکت برای امروز پر شده است؛ فردا به‌صورت خودکار دوباره تلاش می‌شود.';
        updateExportedStoreMeta(buildId, {
          uploadStatus: 'failed',
          deployStage: 'سقف روزانهٔ ساخت اپ مایکت',
          deployError: displayMessage,
          lastDeployAt: nowIso,
          deployAttempts: 0,
          nextRetryAt: retryAt,
        });
      } else {
        this.retryAt.set(buildId, Date.now() + 15 * 60_000);
        updateExportedStoreMeta(buildId, {
          uploadStatus: 'failed',
          deployStage: 'ناموفق',
          deployError: message,
          lastDeployAt: nowIso,
          deployAttempts: previousAttempts + 1,
        });
      }
      appendExportedUpdate(buildId, { id: `dep_${Date.now().toString(36)}`, type: 'deploy', createdAt: nowIso, status: 'failed', message: displayMessage });
      this.lastResult = { buildId, ok: false, stage: limitReached ? 'limit' : 'failed', message: displayMessage, at: Date.now() };
      logger.warn('myket deploy failed', { buildId, appName: app.appName, error: displayMessage, needsOtp: Boolean(e.needsOtp), limitReached });
      bus.emit('myket:deploy', { buildId, appName: app.appName, stage: e.needsOtp ? 'نیاز به کد تأیید' : 'ناموفق', status: e.needsOtp ? 'needs_attention' : 'failed', error: message, needsOtp: Boolean(e.needsOtp) });
      throw err;
    } finally {
      this.activeBuildId = null;
    }
  }
}
