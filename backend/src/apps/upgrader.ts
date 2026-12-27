import fs from 'node:fs';
import type { ConfigStore } from '../config/index.js';
import type { NetworkManager } from '../network/manager.js';
import type { OpencodeClient } from '../opencode/client.js';
import type { BuildService } from '../build/service.js';
import { fetchStoreReviews, reviewsToText, analyzeAppUpdate } from './updates.js';
import { listExportedApps, updateExportedStoreMeta, appendExportedUpdate, type ExportedApp } from '../build/exports.js';
import { activeBuilds, getBuild } from '../db/builds.js';
import { audit } from '../db/research.js';
import type { TaskQueue } from '../queue/queue.js';
import { bus } from '../lib/bus.js';
import { logger } from '../lib/logger.js';

interface UpgradeStatus {
  running: boolean;
  lastResult: { appName: string; packageName: string; buildId?: string; ok: boolean; message: string; at: number } | null;
  lastError: string | null;
  ownedApps: number;
  eligible: number;
}

/**
 * Idle-time upgrader: whenever no build is running, inspects AppFactory-owned
 * published apps, reads store reviews/rating, asks the AI for an improvement
 * brief, starts an update build (version bump), which the deploy arm then
 * submits to Myket automatically. Includes cooldowns to avoid infinite loops.
 */
export class AppUpgradeService {
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  private lastError: string | null = null;
  private lastResult: UpgradeStatus['lastResult'] = null;
  private retryAt = new Map<string, number>();

  constructor(
    private configStore: ConfigStore,
    private network: NetworkManager,
    private opencode: OpencodeClient,
    private builds: BuildService,
    private queue: TaskQueue,
  ) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => { void this.tick(); }, 90_000);
    this.timer.unref?.();
    setTimeout(() => { void this.tick(); }, 45_000).unref?.();
  }

  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private ownedApps(): ExportedApp[] {
    return listExportedApps().filter(app => {
      const pkg = app.packageName.toLowerCase();
      if (!/^(amiraligrr|ir)\.appfactory\./.test(pkg)) return false;
      if (pkg === 'ir.appfactory.ghoregroup') return false;
      if (!app.arion?.appId || app.arion.connectionStatus !== 'connected') return false;
      if (!app.apkPath || !fs.existsSync(app.apkPath)) return false;
      return true;
    });
  }

  private isEligible(app: ExportedApp, force = false): boolean {
    if (!force && Date.now() < (this.retryAt.get(app.buildId) || 0)) return false;
    const status = app.store?.uploadStatus || (app.store?.published ? 'published' : 'not_uploaded');
    const pendingUpdate = app.store?.pendingUpdateBuildId || '';
    if (pendingUpdate) {
      const pendingBuild = getBuild(pendingUpdate);
      if (pendingBuild && pendingBuild.status === 'completed' && pendingBuild.id === app.buildId) return true;
      if (!pendingBuild || !['failed', 'cancelled'].includes(pendingBuild.status)) return false;
      // Update build failed (e.g. OpenCode was briefly down): allow retry after 10 minutes.
      const lastTry = app.store?.lastUpgradeAt ? Date.parse(app.store.lastUpgradeAt) : 0;
      return Date.now() - lastTry > 10 * 60_000;
    }
    if (status === 'in_review' || status === 'uploading' || status === 'needs_attention' || status === 'failed') return false;
    const isPublished = Boolean(app.store?.published) || status === 'published' || /myket\.ir\/app\//.test(app.store?.myketUrl || '');
    if (!isPublished) return false;
    const last = app.store?.lastUpgradeAt ? Date.parse(app.store.lastUpgradeAt) : 0;
    // Cooldown per app: at most one automatic quality upgrade every 8 hours.
    return Date.now() - last > 8 * 3600_000;
  }

  status(): UpgradeStatus {
    const owned = this.ownedApps();
    return {
      running: this.running,
      lastResult: this.lastResult,
      lastError: this.lastError,
      ownedApps: owned.length,
      eligible: owned.filter(app => this.isEligible(app)).length,
    };
  }

  async tick(force = false): Promise<void> {
    if (this.running) return;
    if (this.configStore.get().app.paused) return;
    // Upgrade arm only works when build arms are idle.
    if (!force && activeBuilds().length > 0) return;
    if (!force && this.queue.hasPendingOrRunning('build_app')) return;
    this.running = true;
    try {
      const candidates = this.ownedApps()
        .filter(app => this.isEligible(app, force))
        .sort((a, b) => {
          const la = a.store?.lastUpgradeAt ? Date.parse(a.store.lastUpgradeAt) : 0;
          const lb = b.store?.lastUpgradeAt ? Date.parse(b.store.lastUpgradeAt) : 0;
          return la - lb;
        });
      if (!candidates.length) return;
      const app = candidates[0];
      await this.upgradeOne(app);
    } catch (err) {
      this.lastError = (err as Error).message.slice(0, 500);
      logger.warn('auto-upgrade arm failed', { error: this.lastError });
    } finally {
      this.running = false;
    }
  }

  private async upgradeOne(app: ExportedApp): Promise<void> {
    const url = app.store?.myketUrl || `https://myket.ir/app/${app.packageName}`;
    let reviewsText = '';
    let reviewCount = 0;
    try {
      const sources = await fetchStoreReviews(this.network, [url]);
      reviewsText = reviewsToText(sources);
      reviewCount = sources.reduce((sum, source) => sum + source.reviews.length, 0);
    } catch (err) {
      logger.warn('auto-upgrade could not fetch reviews', { packageName: app.packageName, error: (err as Error).message });
    }
    if (reviewsText.length > 6000) reviewsText = reviewsText.slice(0, 6000);
    let analysis = '';
    try {
      analysis = await analyzeAppUpdate(this.opencode, app, {
        instruction: 'این اپ را برای نسخهٔ بعدی ارتقا بده: UI را ساده، تمیز، وسط‌چین و خوانا کن؛ تم فقط دارک شیشه‌ای یا لایت؛ متن‌ها را کوتاه و جمع‌وجور کن؛ آیکون و اسکرین‌شات‌ها را بهتر کن؛ جایگاه تبلیغات ARION و Tapsell را در خانه داشته باش؛ همهٔ قابلیت‌های ARION و داده‌های کاربر حفظ شوند.',
        reviewsText,
        storeSources: [],
      });
      analysis = String(analysis || '').slice(0, 3500);
    } catch (err) {
      logger.warn('auto-upgrade analysis failed; using standard brief', { packageName: app.packageName, error: (err as Error).message });
    }
    const brief = [
      `به‌روزرسانی خودکار کیفیت برای «${app.appName}» (نسخهٔ بعدی).`,
      'هدف: UI ساده‌تر، تمیزتر و وسط‌چین با تم دارک شیشه‌ای/لایت (بدون تم‌های رنگی عجیب و بدون نوشتن نام تم)، متن‌های کوتاه‌تر، آیکون و اسکرین‌شات‌های بهتر، حفظ کامل ARION (ورود، برندینگ، رویدادها، OurApps) و داده‌های کاربر، و وجود هر دو جایگاه تبلیغات ArionAdSlot و TapsellAdSlot در صفحهٔ اصلی.',
      reviewsText ? `نظرات واقعی فروشگاه (${reviewCount} نظر):\n${reviewsText.slice(0, 2500)}` : 'نظر عمومی قابل‌استخراجی در صفحهٔ فروشگاه پیدا نشد؛ ارتقای کیفیت بر اساس استانداردهای جدید AppFactory انجام شود.',
      analysis ? `تحلیل بهبود:\n${analysis}` : '',
    ].filter(Boolean).join('\n\n').slice(0, 5200);
    const updateBuild = this.builds.startUpdate(app.buildId, brief);
    const nowIso = new Date().toISOString();
    updateExportedStoreMeta(app.buildId, {
      pendingUpdateBuildId: updateBuild.id,
      lastUpgradeAt: nowIso,
      uploadStatus: app.store?.uploadStatus || 'published',
    });
    appendExportedUpdate(app.buildId, {
      id: `upg_${Date.now().toString(36)}`,
      type: 'auto-upgrade',
      createdAt: nowIso,
      buildId: updateBuild.id,
      reviewsCount: reviewCount,
      reviewsText: reviewsText.slice(0, 2000),
      analysis: analysis.slice(0, 3000),
    });
    this.lastResult = { appName: app.appName, packageName: app.packageName, buildId: updateBuild.id, ok: true, message: `ساخت به‌روزرسانی برای «${app.appName}» شروع شد (${reviewCount} نظر بررسی شد).`, at: Date.now() };
    this.lastError = null;
    audit('upgrader', 'app.auto_upgrade_started', `${app.packageName} · ${updateBuild.id} · reviews=${reviewCount}`);
    logger.info('auto-upgrade arm started update build', { packageName: app.packageName, buildId: updateBuild.id, reviews: reviewCount });
    bus.emit('upgrader:status', this.status());
  }
}
