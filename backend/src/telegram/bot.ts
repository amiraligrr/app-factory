import fs from 'node:fs';
import path from 'node:path';
import type { ConfigStore } from '../config/index.js';
import { paths } from '../config/index.js';
import type { NetworkManager } from '../network/manager.js';
import type { OpencodeClient } from '../opencode/client.js';
import type { ResourceManager } from '../resource/manager.js';
import type { TaskQueue } from '../queue/queue.js';
import type { ResearchService } from '../research/service.js';
import type { BuildService } from '../build/service.js';
import {
  audit, candidateStats, getCandidate, listCandidates, listSessions, logTelegram, queueStats, updateCandidateStatus,
} from '../db/research.js';
import { bus } from '../lib/bus.js';
import { logger } from '../lib/logger.js';
import { truncate } from '../lib/text.js';
import FormData from 'form-data';
import { getBuild, listBuildEvents, listBuilds } from '../db/builds.js';
import { getExportedApp, listExportedApps } from '../build/exports.js';
import type { MyketDeployService } from '../myket/deploy.js';
import type { SecretRequestsService } from '../requests/service.js';
import type { KeyAgentService } from '../requests/agent.js';
import type { ResearchSession } from '../db/research.js';
import type { AutoPilotService } from '../autopilot/service.js';
import type { SelfImproveService } from '../evolution/service.js';

interface TgUser { id: number; first_name?: string; username?: string }
interface TgChat { id: number; type: string }
interface TgMessage { message_id: number; from?: TgUser; chat: TgChat; text?: string; date: number }
interface TgCallbackQuery { id: string; from?: TgUser; message?: TgMessage; data?: string }
interface TgUpdate { update_id: number; message?: TgMessage; edited_message?: TgMessage; callback_query?: TgCallbackQuery }
interface InlineKeyboard { inline_keyboard: Array<Array<{ text: string; callback_data?: string; url?: string }>> }

interface TelegramErrorLike { description?: string; error_code?: number }

class TelegramApiError extends Error {
  code: number;
  constructor(message: string, code = 0) { super(message); this.name = 'TelegramApiError'; this.code = code; }
}

export interface TelegramStatus {
  configured: boolean;
  enabled: boolean;
  running: boolean;
  botUsername: string | null;
  ownerConfigured: boolean;
  lastPollAt: number | null;
  lastError: string | null;
  updatesReceived: number;
  commandsHandled: number;
  proxy: string;
}

export function isAuthorizedTelegramUser(ownerUserId: string, userId: string | number | undefined, chatType: string): boolean {
  if (!ownerUserId || userId === undefined) return false;
  return chatType === 'private' && String(userId) === ownerUserId;
}

export function splitTelegramMessage(text: string, max = 3800): string[] {
  return splitMessage(text, max);
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export class TelegramBot {
  private running = false;
  private runId = 0;
  private offset = 0;
  private lastPollAt: number | null = null;
  private lastError: string | null = null;
  private botUsername: string | null = null;
  private updatesReceived = 0;
  private commandsHandled = 0;
  private lastSendAt = 0;
  private rejected = new Map<string, number>();
  private sessionKey = 'telegram-assistant';
  private startedAt = Date.now();
  private restartTimer: NodeJS.Timeout | null = null;
  private lastNotifiedLevel: string | null = null;
  private buildProgress = new Map<string, { chatId: number; messageId: number; lastText: string; lastEditAt: number; phase: string; finished: boolean }>();
  private researchProgress = new Map<string, { chatId: number; messageId: number; lastText: string; lastEditAt: number; phase: string; sessionId: string; finished: boolean }>();
  private deployProgress = new Map<string, { chatId: number; messageId: number; lastText: string; lastEditAt: number; stage: string; finished: boolean }>();
  private artifactNotified = new Set<string>();
  private panelMessages = new Map<string, number>();
  private panelFile = path.join(paths.dataDir, 'telegram-panels.json');

  constructor(
    private configStore: ConfigStore,
    private network: NetworkManager,
    private opencode: OpencodeClient,
    private resources: ResourceManager,
    private queue: TaskQueue,
    private research: ResearchService,
    private builds: BuildService,
    private autopilot?: AutoPilotService,
    private evolution?: SelfImproveService,
    private deploy?: MyketDeployService,
    private requests?: SecretRequestsService,
    private keyAgent?: KeyAgentService,
  ) {
    try {
      const raw = JSON.parse(fs.readFileSync(this.panelFile, 'utf8')) as Record<string, number>;
      for (const [k, v] of Object.entries(raw)) if (Number.isFinite(Number(v))) this.panelMessages.set(k, Number(v));
    } catch { /* first run */ }
    this.configStore.subscribe(() => this.scheduleRestart());
    bus.on('research:event', (event: { sessionId: string; phase: string; type: string; message: string; data?: Record<string, unknown> }) => {
      void this.onResearchEvent(event);
    });
    // Unsolicited resource/RAM and network warnings are intentionally disabled.
    // Telegram only receives processing stages (edited in place), final outputs and requested answers.
    bus.on('build:event', (payload: { buildId: string; event: { type: string; phase: string; message: string } }) => { void this.onBuildEvent(payload); });
    bus.on('build:status', (build: { id?: string; phase?: string; status?: string } | null) => { if (build?.id) void this.onBuildStatus(build.id); });
    bus.on('build:artifacts', (payload: { buildId: string; appName: string; folder: string; screenshots: string[]; apkPath: string; descriptionPath: string; device: string | null; deviceTested: boolean }) => { void this.onBuildArtifacts(payload); });
    bus.on('research:status', (session: ResearchSession) => { void this.onResearchStatus(session); });
    bus.on('myket:deploy', (payload: { buildId: string; appName?: string; stage?: string; status?: string; error?: string; needsOtp?: boolean }) => { void this.onDeployProgress(payload); });
    bus.on('myket:deployed', (payload: { buildId: string; appName: string; packageName: string; status: string; published: boolean; message?: string; appUrl?: string }) => { void this.onDeployDone(payload); });
  }

  private configured(): { token: string; owner: string } | null {
    const config = this.configStore.get();
    const token = this.configStore.getSecrets().telegramBotToken;
    if (!token || !config.telegram.ownerUserId) return null;
    return { token, owner: config.telegram.ownerUserId };
  }

  status(): TelegramStatus {
    const config = this.configStore.get();
    return {
      configured: Boolean(this.configured()),
      enabled: config.telegram.enabled,
      running: this.running,
      botUsername: this.botUsername,
      ownerConfigured: Boolean(config.telegram.ownerUserId),
      lastPollAt: this.lastPollAt,
      lastError: this.lastError,
      updatesReceived: this.updatesReceived,
      commandsHandled: this.commandsHandled,
      proxy: this.network.proxyLabel,
    };
  }

  private token(): string {
    const token = this.configStore.getSecrets().telegramBotToken;
    if (!token) throw new TelegramApiError('Telegram bot token is not configured');
    return token;
  }

  private async api<T = unknown>(method: string, payload: Record<string, unknown> = {}, timeoutMs = 20_000): Promise<T> {
    const token = this.token();
    const url = `https://api.telegram.org/bot${token}/${method}`;
    let result;
    try {
      result = await this.network.fetchText(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
        timeoutMs,
        maxBytes: 1_000_000,
        retries: 0,
      });
    } catch (err) {
      throw new TelegramApiError(`Telegram API request failed: ${(err as Error).message.replace(/bot[^/\s]+/g, 'bot[REDACTED]')}`);
    }
    let data: { ok?: boolean; result?: T; description?: string; error_code?: number };
    try { data = JSON.parse(result.text) as typeof data; }
    catch { throw new TelegramApiError(`Telegram returned an invalid response (HTTP ${result.status})`, result.status); }
    if (!result.ok || !data.ok) {
      throw new TelegramApiError(data.description || `Telegram API error (HTTP ${result.status})`, data.error_code || result.status);
    }
    return data.result as T;
  }

  async testConnection(): Promise<{ ok: boolean; username: string | null; error: string | null }> {
    try {
      const me = await this.api<{ username?: string; first_name?: string }>('getMe', {}, 15_000);
      this.botUsername = me.username || me.first_name || null;
      return { ok: true, username: this.botUsername, error: null };
    } catch (err) {
      return { ok: false, username: null, error: (err as Error).message };
    }
  }

  async sendTestMessage(): Promise<{ ok: boolean; error: string | null }> {
    const cfg = this.configured();
    if (!cfg) return { ok: false, error: 'Telegram bot token or authorized owner user ID is missing' };
    try {
      await this.send(cfg.owner, '✅ AppFactory Telegram test message. Your bot is connected through the configured Psiphon proxy.');
      return { ok: true, error: null };
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
  }

  async start(): Promise<void> {
    const config = this.configStore.get();
    if (!config.telegram.enabled) { this.running = false; return; }
    const cfg = this.configured();
    if (!cfg) { logger.warn('telegram enabled but not configured'); this.running = false; return; }
    if (this.running) return;
    this.running = true;
    this.runId++;
    this.startedAt = Date.now();
    const myRun = this.runId;
    void this.pollLoop(myRun);
    void this.syncCommands();
    logger.info('telegram long polling started', { proxy: this.network.proxyLabel });
  }

  stop(): void {
    this.running = false;
    this.runId++;
    logger.info('telegram long polling stopped');
  }

  private async restart(): Promise<void> {
    this.stop();
    await sleep(500);
    try { await this.start(); } catch (err) { logger.error('telegram restart failed', { error: (err as Error).message }); }
  }

  private scheduleRestart(): void {
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = setTimeout(() => { this.restartTimer = null; void this.restart(); }, 800);
  }

  private async pollLoop(myRun: number): Promise<void> {
    let backoff = 4000;
    while (this.running && this.runId === myRun) {
      try {
        const pollTimeout = this.configStore.get().telegram.pollTimeoutSec;
        const updates = await this.api<TgUpdate[]>('getUpdates', {
          offset: this.offset,
          timeout: pollTimeout,
          allowed_updates: ['message', 'callback_query'],
        }, (pollTimeout + 20) * 1000);
        this.lastPollAt = Date.now();
        this.lastError = null;
        backoff = 4000;
        for (const update of updates || []) {
          this.offset = Math.max(this.offset, update.update_id + 1);
          if (update.callback_query) {
            this.updatesReceived++;
            try { await this.handleCallback(update.callback_query); }
            catch (err) {
              logger.error('telegram callback handler failed', { error: (err as Error).message });
              if (update.callback_query.message?.chat.id) await this.sendSafe(update.callback_query.message.chat.id, `⚠️ ${(err as Error).message.slice(0, 400)}`);
            }
            continue;
          }
          const message = update.message || update.edited_message;
          if (!message?.text) continue;
          this.updatesReceived++;
          try { await this.handleMessage(message); }
          catch (err) {
            logger.error('telegram message handler failed', { error: (err as Error).message });
            await this.sendSafe(message.chat.id, `⚠️ نتوانستم درخواست را کامل کنم: ${(err as Error).message.slice(0, 500)}`);
          }
        }
      } catch (err) {
        if (!this.running || this.runId !== myRun) break;
        this.lastError = (err as Error).message;
        logger.warn('telegram polling error', { error: this.lastError, retryInMs: backoff });
        await sleep(backoff);
        backoff = Math.min(60_000, Math.round(backoff * 1.7));
      }
    }
  }

  private isAuthorized(message: TgMessage): boolean {
    const cfg = this.configured();
    if (!cfg) return false;
    return isAuthorizedTelegramUser(cfg.owner, message.from?.id, message.chat.type);
  }

  private async reject(message: TgMessage): Promise<void> {
    if (!message.from) return;
    const key = String(message.from.id);
    const last = this.rejected.get(key) || 0;
    if (Date.now() - last < 10 * 60_000) return;
    this.rejected.set(key, Date.now());
    const text = message.chat.type === 'private'
      ? `⛔ این ربات AppFactory خصوصی است.\nشناسهٔ تلگرام شما ${message.from.id} است. مالک باید دقیقاً همین شناسه را در تنظیمات AppFactory مجاز کند.`
      : '⛔ فرمان‌های AppFactory فقط در چت خصوصی با مالک مجاز پذیرفته می‌شوند.';
    await this.sendSafe(message.chat.id, text);
    audit('telegram', 'telegram.unauthorized', `user=${message.from.id} chat=${message.chat.id}`, 'warn');
  }

  private async handleCallback(cb: TgCallbackQuery): Promise<void> {
    const cfg = this.configured();
    const chatId = cb.message?.chat.id;
    const messageId = cb.message?.message_id;
    void this.api('answerCallbackQuery', { callback_query_id: cb.id }, 10_000).catch(() => undefined);
    if (!cfg || !chatId) return;
    if (String(cb.from?.id || '') !== String(cfg.owner) || cb.message?.chat.type !== 'private') {
      await this.sendSafe(chatId, '⛔ این دکمه فقط برای مالک خصوصی ربات است.');
      return;
    }
    const data = cb.data || '';
    const sep = data.indexOf(':');
    const action = sep >= 0 ? data.slice(0, sep) : data;
    const arg = sep >= 0 ? data.slice(sep + 1) : '';
    const show = async (text: string, keyboard?: InlineKeyboard) => {
      if (messageId) {
        // Replying to a button always edits the very same message. If that message was a live
        // progress message, detach it first so its own updater never overwrites this reply.
        for (const [key, st] of this.buildProgress) if (st.chatId === Number(chatId) && st.messageId === messageId && !st.finished) this.buildProgress.delete(key);
        for (const [key, st] of this.researchProgress) if (st.chatId === Number(chatId) && st.messageId === messageId && !st.finished) this.researchProgress.delete(key);
        for (const [key, st] of this.deployProgress) if (st.chatId === Number(chatId) && st.messageId === messageId && !st.finished) this.deployProgress.delete(key);
        const ok = await this.editMessage(Number(chatId), messageId, text, keyboard);
        if (ok) return;
      }
      await this.send(Number(chatId), text, keyboard);
    };
    try {
      switch (action) {
        case 'menu':
          await show(this.menuText(), this.mainMenu());
          return;
        case 'stopall': {
          this.configStore.update({ autopilot: { enabled: false }, app: { paused: true } });
          this.queue.pause();
          try { await this.research.stop(); } catch { /* ignore */ }
          let cancelled = 0;
          for (const build of listBuilds(50).filter(b => ['queued', 'planning', 'scaffolding', 'coding', 'building'].includes(b.status))) {
            try { await this.builds.cancel(build.id); cancelled++; } catch { /* ignore */ }
          }
          audit('telegram', 'autopilot.stop_all', `cancelled=${cancelled}`);
          await show(`⏹ همه‌چیز متوقف شد. خلبان خودکار خاموش شد، پژوهش و ${cancelled} ساخت فعال لغو شدند.\nبرای شروع دوباره دکمهٔ روشن‌کردن خلبان را بزن.`, this.mainMenu());
          return;
        }
        case 'help':
          await show(this.helpText(), this.menuKeyboard());
          return;
        case 'cancel': {
          const build = getBuild(arg);
          if (!build) { await this.sendSafe(chatId, 'ساخت پیدا نشد.'); return; }
          await this.builds.cancel(arg);
          await show(`⏹ ساخت «${String(build.plan.appName || build.candidateTitle || arg)}» لغو شد.`, this.menuKeyboard());
          return;
        }
        case 'resume_build': {
          try {
            const resumed = this.builds.resume(arg);
            await show(`▶️ ساخت «${String(resumed.plan.appName || resumed.candidateTitle || arg)}» از نقطهٔ ذخیره‌شده ادامه می‌یابد. پیشرفت روی همان پیام درصدی ویرایش می‌شود.`, this.menuKeyboard());
          } catch (err) {
            await show(`⚠️ ${(err as Error).message}`, this.menuKeyboard());
          }
          return;
        }
        case 'status':
          await show(await this.statusText(), this.menuKeyboard());
          return;
        case 'requests':
          await show(this.requestsText(), this.requestsKeyboard());
          return;
        case 'keysrun': {
          if (!this.keyAgent) return;
          await this.keyAgent.tick(true);
          await show('🤖 عامل وب کلیدها اجرا شد؛ نتیجهٔ هر درخواست در همین پنل/تلگرام به‌روزرسانی می‌شود.', this.requestsKeyboard());
          return;
        }
        case 'ideas':
          await show(this.ideasMenuText(), this.ideasKeyboard());
          return;
        case 'apps':
          await show(this.appsMenuText(), this.appsKeyboard());
          return;
        case 'deploy_status':
          await show(this.deployText(), this.deployKeyboard());
          return;
        case 'build': {
          const candidate = getCandidate(arg);
          if (!candidate) { await this.sendSafe(chatId, 'ایده پیدا نشد.'); return; }
          if (!['approved', 'new', 'revisit'].includes(candidate.status)) {
            await this.sendSafe(chatId, `این ایده در وضعیت «${candidate.status}» است و قابل ساخت نیست.`);
            return;
          }
          if (candidate.status !== 'approved') updateCandidateStatus(candidate.id, 'approved');
          const active = listBuilds(50).filter(build => ['queued', 'planning', 'scaffolding', 'coding', 'building'].includes(build.status));
          const maxB = this.autopilot?.status().maxConcurrentBuilds || 2;
          if (active.length >= maxB) {
            await this.sendSafe(chatId, `هر دو بازوی ساخت مشغول‌اند (${active.map(b => `${String(b.plan.appName || b.id)} ${this.buildPercent(b.phase)}٪`).join(' · ')}). ایده در صف بعدی ساخته می‌شود.`);
          }
          const build = this.builds.start(candidate.id, { auto: true });
          await show(`🚀 ساخت «${candidate.title}» آغاز شد (${candidate.totalScore}/۱۰۰).\nشناسه: ${build.id}\nپیشرفت را روی همان پیام درصدی زنده ویرایش می‌کنم.`, this.menuKeyboard());
          return;
        }
        case 'report': {
          const text = this.reportText(arg);
          await show(text.slice(0, 3900), this.ideasKeyboard());
          return;
        }
        case 'req': {
          const item = this.requests?.find(arg);
          if (!item) { await this.sendSafe(chatId, 'درخواست پیدا نشد.'); return; }
          const text = [`📝 ${item.title}`, `اپ: ${item.appName} (${item.packageName})`, `وضعیت: ${item.status}`, item.reason, '', 'فیلدهای پرسشنامه:', ...item.fields.map((f, i) => `${i + 1}. ${f.label}${f.required ? ' *' : ''}`), '', 'برای تکمیل، بخش «کلیدها و درخواست‌ها» را در پنل باز کن.'].join('\n');
          await show(text, this.requestsKeyboard());
          return;
        }
        case 'app': {
          const app = getExportedApp(arg);
          if (!app) { await this.sendSafe(chatId, 'اپ پیدا نشد.'); return; }
          const text = this.appDetailText(app);
          await show(text, this.appKeyboard(arg));
          return;
        }
        case 'deliver': {
          const app = getExportedApp(arg);
          if (!app) { await this.sendSafe(chatId, 'اپ پیدا نشد.'); return; }
          await this.sendDeliverables(arg);
          return;
        }
        case 'deploy': {
          if (!this.deploy) { await this.sendSafe(chatId, 'بازوی انتشار مایکت فعال نیست.'); return; }
          const result = this.deploy.trigger(arg);
          await show(result.ok ? `📦 ${result.message}\nپیشرفت انتشار را روی پیام زندهٔ انتشار ویرایش می‌کنم.` : `⚠️ ${result.message}`, this.menuKeyboard());
          return;
        }
        case 'deploy_all': {
          if (!this.deploy) { await this.sendSafe(chatId, 'بازوی انتشار مایکت فعال نیست.'); return; }
          const pending = listExportedApps().filter(app => !app.store?.published && app.store?.uploadStatus !== 'in_review' && app.store?.uploadStatus !== 'uploading');
          let queued = 0;
          for (const app of pending) { if (this.deploy.trigger(app.buildId).ok) queued++; }
          await show(queued ? `📦 ${queued} اپ برای انتشار در صف مایکت قرار گرفت.` : 'اپ دیگری برای ارسال به مایکت نیست.', this.menuKeyboard());
          return;
        }
        case 'autopilot': {
          if (!this.autopilot) return;
          const next = arg === 'on' ? true : arg === 'off' ? false : !this.configStore.get().autopilot.enabled;
          this.configStore.update({ autopilot: { enabled: next }, app: { paused: !next } });
          if (next) this.queue.resume(); else this.queue.pause();
          audit('telegram', 'autopilot.toggled', next ? 'on' : 'off');
          await show(this.autopilotText(''), this.menuKeyboard());
          return;
        }
        case 'evolve': {
          if (!this.evolution) return;
          await show('🧬 چرخهٔ ارتقای خودکار در حال اجراست… ژنوم بعدی ساخته می‌شود.', this.menuKeyboard());
          try {
            const text = await this.evolveText('');
            await show(text, this.menuKeyboard());
          } catch (err) {
            await show(`⚠️ ارتقای خودکار ناموفق بود: ${(err as Error).message.slice(0, 300)}`, this.menuKeyboard());
          }
          return;
        }
        case 'research': {
          if (arg === 'start') { await show(await this.startResearch(), this.menuKeyboard()); return; }
          if (arg === 'pause') { await show(this.pauseText(), this.menuKeyboard()); return; }
          if (arg === 'resume') { await show(this.resumeText(), this.menuKeyboard()); return; }
          if (arg === 'stop') { await show(await this.stopText(), this.menuKeyboard()); return; }
          return;
        }
        default:
          await this.sendSafe(chatId, 'دکمهٔ ناشناخته.');
      }
    } catch (err) {
      await this.sendSafe(chatId, `⚠️ ${(err as Error).message.slice(0, 500)}`);
    }
  }

  private async handleMessage(message: TgMessage): Promise<void> {
    if (!this.isAuthorized(message)) { await this.reject(message); return; }
    const text = (message.text || '').trim();
    if (!text) return;
    logTelegram(String(message.chat.id), String(message.from?.id || ''), 'in', text);
    if (text.startsWith('/')) { this.commandsHandled++; await this.handleCommand(message, text); return; }
    await this.handleNaturalLanguage(message, text);
  }

  private async reply(chatId: number, text: string, keyboard?: InlineKeyboard): Promise<void> {
    await this.send(chatId, text, keyboard || this.menuKeyboard());
  }

  private async send(chatId: number | string, text: string, keyboard?: InlineKeyboard): Promise<number | null> {
    const chunks = splitMessage(text, 3800);
    let firstId: number | null = null;
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const wait = Math.max(0, 140 - (Date.now() - this.lastSendAt));
      if (wait) await sleep(wait);
      const payload: Record<string, unknown> = {
        chat_id: chatId,
        text: chunk,
        disable_web_page_preview: true,
      };
      if (keyboard && i === chunks.length - 1) payload.reply_markup = keyboard;
      const result = await this.api<{ message_id?: number }>('sendMessage', payload, 20_000);
      if (firstId === null && result?.message_id) firstId = result.message_id;
      this.lastSendAt = Date.now();
      logTelegram(String(chatId), 'bot', 'out', chunk);
    }
    return firstId;
  }

  private async editMessage(chatId: number, messageId: number, text: string, keyboard?: InlineKeyboard): Promise<boolean> {
    const trimmed = text.length > 3900 ? text.slice(0, 3880) + '…' : text;
    try {
      const payload: Record<string, unknown> = {
        chat_id: chatId,
        message_id: messageId,
        text: trimmed,
        disable_web_page_preview: true,
      };
      if (keyboard) payload.reply_markup = keyboard;
      await this.api('editMessageText', payload, 20_000);
      return true;
    } catch (err) {
      const message = (err as Error).message || '';
      if (/message is not modified/i.test(message)) return true;
      return false;
    }
  }

  private async sendSafe(chatId: number | string, text: string): Promise<void> {
    try { await this.send(chatId, text); }
    catch (err) { logger.warn('telegram send failed', { error: (err as Error).message }); }
  }

  private async notify(text: string, pref: keyof ReturnType<ConfigStore['get']>['telegram']['notify']): Promise<void> {
    const config = this.configStore.get();
    if (!config.telegram.enabled || !config.telegram.notify[pref]) return;
    const cfg = this.configured();
    if (!cfg) return;
    await this.sendSafe(cfg.owner, text);
  }

  async sendBuildTimeline(buildId: string): Promise<void> {
    const cfg = this.configured();
    if (!cfg) throw new Error('تلگرام تنظیم نشده است');
    const build = getBuild(buildId);
    if (!build) throw new Error('ساخت پیدا نشد');
    const events = listBuildEvents(buildId);
    await this.sendSafe(cfg.owner, `🏗️ تایم‌لاین ساخت «${String(build.plan.appName || build.candidateTitle || 'اپلیکیشن')}»`);
    for (const event of events) {
      if (!['info', 'report', 'warning', 'error'].includes(event.type)) continue;
      const icon = event.type === 'error' ? '🛑' : event.type === 'warning' ? '⚠️' : event.type === 'report' ? '📦' : '▫️';
      await this.sendSafe(cfg.owner, `${icon} [${this.buildPercent(event.phase)}%] ${event.message}`);
    }
  }

  private buildPercent(phase: string): number {
    return ({ queued: 5, planning: 15, scaffolding: 30, coding: 50, building: 78, testing: 92, verifying: 97, completed: 100, failed: 100, cancelled: 100 } as Record<string, number>)[phase] ?? 10;
  }

  private async onBuildArtifacts(payload: { buildId: string; appName: string; folder: string; screenshots: string[]; apkPath: string; descriptionPath: string; storeDescriptionPath?: string; iconPath?: string; arion?: { appId?: string; connectionStatus?: string } | null; device: string | null; deviceTested: boolean }): Promise<void> {
    const config = this.configStore.get();
    if (!config.telegram.enabled || !config.telegram.notify.reports) return;
    const cfg = this.configured();
    if (!cfg) return;
    const appName = payload.appName;
    // Final output summary is edited into the existing progress message (no extra stage message).
    const arionLine = payload.arion?.appId ? `ARION: ${payload.arion.appId} · ${payload.arion.connectionStatus === 'connected' ? 'متصل ✓' : 'در انتظار اولین اجرا'}` : 'ARION: ثبت‌نشده';
    const summary = [
      `✅ ساخت «${appName}» کامل شد — ۱۰۰٪`,
      `${this.progressBar(100)}  100٪`,
      `مرحله: تحویل خروجی${payload.deviceTested ? ' · تست دستگاه موفق ✓' : ' · تست دستگاه تأیید نشد'}`,
      `📁 پوشه: ${payload.folder}`,
      `📦 APK: ${payload.apkPath}`,
      `📝 توضیحات فروشگاه: ${payload.storeDescriptionPath || payload.descriptionPath}`,
      `🖼 اسکرین‌شات‌ها: ${payload.screenshots.length} تصویر ۹:۱۶`,
      arionLine,
    ].join('\n');
    const keyboard: InlineKeyboard = { inline_keyboard: [
      [{ text: '📱 جزئیات و ارسال به مایکت', callback_data: `app:${payload.buildId}` }],
      [{ text: '💡 ایدهٔ بعدی', callback_data: 'ideas' }, { text: '📊 وضعیت', callback_data: 'status' }],
    ] };
    const progress = this.buildProgress.get(payload.buildId);
    if (progress) {
      const ok = await this.editMessage(progress.chatId, progress.messageId, summary, keyboard);
      if (ok) { progress.lastText = summary; progress.finished = true; progress.lastEditAt = Date.now(); }
      else { progress.finished = false; await this.updateBuildProgress(payload.buildId, true); }
    } else {
      try {
        const id = await this.send(Number(cfg.owner), summary, keyboard);
        if (id) this.buildProgress.set(payload.buildId, { chatId: Number(cfg.owner), messageId: id, lastText: summary, lastEditAt: Date.now(), phase: 'completed', finished: true });
      } catch { /* ignore */ }
    }
    if (this.artifactNotified.has(payload.buildId)) return;
    this.artifactNotified.add(payload.buildId);
    // Outputs only: screenshots, custom icon and APK.
    for (let i = 0; i < payload.screenshots.length; i++) {
      await this.sendPhoto(cfg.owner, payload.screenshots[i], `🖼 ${appName} — ${i + 1}/${payload.screenshots.length}`);
    }
    if (payload.iconPath) await this.sendPhoto(cfg.owner, payload.iconPath, `🎨 آیکون ${appName}`);
    if (payload.apkPath) await this.sendDocument(cfg.owner, payload.apkPath, `📦 APK ${appName}`);
  }

  async sendDeliverables(buildId: string): Promise<void> {
    const build = getBuild(buildId);
    if (!build) throw new Error('ساخت پیدا نشد');
    const cfg = this.configured();
    if (!cfg) throw new Error('تلگرام تنظیم نشده است');
    const folder = path.join(paths.exportsDir, String(build.plan.appName || '').replace(/[\/:*?"<>|\r\n]/g, ' ').replace(/\s+/g, ' ').trim());
    const screenshots = fs.existsSync(path.join(folder, 'screenshots'))
      ? fs.readdirSync(path.join(folder, 'screenshots')).filter(name => /^\d{2}.*\.(png|jpg|jpeg|webp)$/i.test(name)).sort().map(name => path.join(folder, 'screenshots', name))
      : [];
    for (let i = 0; i < screenshots.length; i++) await this.sendPhoto(cfg.owner, screenshots[i], `📱 ${String(build.plan.appName || 'اپ')} — اسکرین‌شات ${i + 1} از ${screenshots.length}`);
    const icon = path.join(folder, 'app-icon.png');
    if (fs.existsSync(icon)) await this.sendPhoto(cfg.owner, icon, `🎨 آیکون ${String(build.plan.appName || 'اپ')}`);
    const apk = build.apkPath && fs.existsSync(build.apkPath) ? build.apkPath : path.join(folder, 'app-release.apk');
    if (fs.existsSync(apk)) await this.sendDocument(cfg.owner, apk, `📦 APK ریلیز ${String(build.plan.appName || 'اپ')}`);
  }

  private async sendDocument(chatId: number | string, filePath: string, caption: string): Promise<void> {
    if (!fs.existsSync(filePath)) return;
    try {
      const size = fs.statSync(filePath).size;
      if (size > 48 * 1024 * 1024) { await this.sendSafe(chatId, '⚠️ حجم APK بیش از حد مجاز تلگرام است؛ فایل را از پوشهٔ خروجی بردار.'); return; }
      const form = new FormData();
      form.append('chat_id', String(chatId));
      form.append('caption', caption.slice(0, 900));
      form.append('document', fs.createReadStream(filePath));
      const result = await this.network.fetchForm(`https://api.telegram.org/bot${this.token()}/sendDocument`, form, 120_000);
      const data = JSON.parse(result.text) as { ok?: boolean; description?: string };
      if (!result.ok || !data.ok) throw new TelegramApiError(data.description || `sendDocument failed (${result.status})`, result.status);
      logTelegram(String(chatId), 'bot', 'out', `[document] ${caption}`);
    } catch (err) {
      logger.warn('telegram document send failed', { error: (err as Error).message, file: path.basename(filePath) });
      await this.sendSafe(chatId, `⚠️ ارسال فایل ممکن نشد: ${(err as Error).message.slice(0, 300)}`);
    }
  }

  private async sendPhoto(chatId: number | string, filePath: string, caption: string): Promise<void> {
    if (!fs.existsSync(filePath)) return;
    try {
      const form = new FormData();
      form.append('chat_id', String(chatId));
      form.append('caption', caption.slice(0, 900));
      form.append('photo', fs.createReadStream(filePath));
      const result = await this.network.fetchForm(`https://api.telegram.org/bot${this.token()}/sendPhoto`, form, 60_000);
      const data = JSON.parse(result.text) as { ok?: boolean; description?: string };
      if (!result.ok || !data.ok) throw new TelegramApiError(data.description || `sendPhoto failed (${result.status})`, result.status);
      logTelegram(String(chatId), 'bot', 'out', `[photo] ${caption}`);
    } catch (err) {
      logger.warn('telegram photo send failed', { error: (err as Error).message, file: path.basename(filePath) });
    }
  }

  private async handleCommand(message: TgMessage, raw: string): Promise<void> {
    const [first, ...restParts] = raw.split(/\s+/);
    const command = first.split('@')[0].toLowerCase();
    const args = restParts.join(' ').trim();
    const chatId = message.chat.id;
    try {
      switch (command) {
        case '/start':
        case '/menu':
          await this.send(chatId, this.menuText(), this.mainMenu());
          return;
        case '/help':
          await this.reply(chatId, this.helpText());
          return;
        case '/status':
          await this.send(chatId, await this.statusText(), this.menuKeyboard());
          return;
        case '/idea':
          await this.reply(chatId, this.ideaText(args));
          return;
        case '/apps':
          await this.send(chatId, this.appsMenuText(), this.appsKeyboard());
          return;
        case '/app': {
          const build = this.findApp(args.trim());
          const app = build ? getExportedApp(build.id) : null;
          if (app) await this.send(chatId, this.appDetailText(app), this.appKeyboard(app.buildId));
          else await this.sendApp(chatId, args);
          return;
        }
        case '/build':
          if (args.trim()) await this.reply(chatId, await this.startBuildText(args));
          else await this.send(chatId, '🏗️ یک ایده را انتخاب کن؛ با دکمهٔ ساخت همان لحظه وارد بازوی ساخت می‌شود:', this.ideasKeyboard());
          return;
        case '/continue':
          await this.reply(chatId, this.resumeBuildText(args));
          return;
        case '/research':
          if (args === 'status') { await this.reply(chatId, await this.statusText()); return; }
          await this.reply(chatId, await this.startResearch(args || undefined));
          return;
        case '/pause':
          await this.reply(chatId, this.pauseText());
          return;
        case '/resume':
          await this.reply(chatId, this.resumeText());
          return;
        case '/stop':
          await this.reply(chatId, await this.stopText());
          return;
        case '/stopall':
        case '/halt': {
          this.configStore.update({ autopilot: { enabled: false }, app: { paused: true } });
          this.queue.pause();
          let stopped = 'خلبان خودکار خاموش شد.';
          try { await this.research.stop(); stopped += ' پژوهش متوقف شد.'; } catch { /* already idle */ }
          let cancelled = 0;
          for (const build of listBuilds(50).filter(b => ['queued', 'planning', 'scaffolding', 'coding', 'building'].includes(b.status))) {
            try { await this.builds.cancel(build.id); cancelled++; } catch { /* ignore */ }
          }
          audit('telegram', 'autopilot.stop_all', `cancelled=${cancelled}`);
          await this.send(chatId, `⏹ توقف کامل انجام شد.\n${stopped}\n${cancelled ? `${cancelled} ساخت فعال لغو شد.` : 'ساخت فعالی نبود.'}\nبرای شروع دوباره: /autopilot on`, this.mainMenu());
          return;
        }
        case '/history':
          await this.reply(chatId, this.historyText());
          return;
        case '/ideas':
          await this.send(chatId, this.ideasMenuText(), this.ideasKeyboard());
          return;
        case '/network':
          if (args === 'test') {
            await this.reply(chatId, 'Testing proxy routing and fail-closed behavior. This can take up to a minute…');
            await this.reply(chatId, await this.networkTestText());
          } else {
            await this.reply(chatId, await this.networkText());
          }
          return;
        case '/ram':
          await this.reply(chatId, this.ramText());
          return;
        case '/settings':
          await this.reply(chatId, this.settingsText());
          return;
        case '/report':
          await this.reply(chatId, this.reportText(args));
          return;
        case '/autopilot':
          if (args.trim()) await this.reply(chatId, this.autopilotText(args));
          else await this.send(chatId, this.autopilotText(''), this.menuKeyboard());
          return;
        case '/evolve':
          await this.reply(chatId, await this.evolveText(args));
          return;
        case '/requests':
        case '/keys':
          await this.send(chatId, this.requestsText(), this.requestsKeyboard());
          return;
        case '/deploy': {
          if (!this.deploy) { await this.reply(chatId, 'بازوی انتشار مایکت در دسترس نیست.'); return; }
          if (!args.trim()) { await this.send(chatId, this.deployText(), this.deployKeyboard()); return; }
          if (args.trim().toLowerCase() === 'all') {
            const pending = listExportedApps().filter(app => {
              const st = app.store?.uploadStatus || (app.store?.published ? 'published' : 'not_uploaded');
              return !['published', 'in_review', 'uploading', 'needs_attention'].includes(st);
            });
            let queued = 0;
            for (const app of pending) if (this.deploy.trigger(app.buildId).ok) queued++;
            await this.send(chatId, queued ? `📦 ${queued} اپ در صف انتشار مایکت قرار گرفت.` : 'اپ جدیدی برای ارسال نیست.', this.menuKeyboard());
            return;
          }
          const build = this.findApp(args.trim());
          const result = build ? this.deploy.trigger(build.id) : { ok: false, message: 'اپ پیدا نشد' };
          await this.send(chatId, result.ok ? `📦 ${result.message}` : `⚠️ ${result.message}`, this.menuKeyboard());
          return;
        }
        default:
          await this.reply(chatId, `Unknown command ${command}.\n\n${this.helpText()}`);
      }
      audit('telegram', `command.${command.slice(1)}`, `owner chat=${chatId}`);
    } catch (err) {
      await this.reply(chatId, `⚠️ ${(err as Error).message}`);
    }
  }

  private progressBar(percent: number): string {
    const safe = Math.max(0, Math.min(100, Math.round(percent)));
    const filled = Math.round(safe / 10);
    return '█'.repeat(filled) + '░'.repeat(10 - filled);
  }

  private phaseFa(phase: string): string {
    return ({ queued: 'در صف', planning: 'برنامه‌ریزی', scaffolding: 'اسکلت پروژه', coding: 'کدنویسی', building: 'کامپایل', testing: 'تست روی دستگاه', verifying: 'بازبینی نهایی', completed: 'تکمیل‌شده', failed: 'ناموفق', cancelled: 'لغو‌شده' } as Record<string, string>)[phase] || phase || 'در حال اجرا';
  }

  private requestsText(): string {
    if (!this.requests) return 'سرویس درخواست‌ها فعال نیست.';
    const pending = this.requests.list({ status: 'pending' });
    if (!pending.length) return '📝 درخواست کلید بازی وجود ندارد. همهٔ کلیدهای لازم ثبت شده‌اند.';
    return [
      `📝 درخواست‌های کلید و اطلاعات (${pending.length} مورد در انتظار)`,
      '',
      ...pending.slice(0, 8).map((item, i) => `${i + 1}. ${item.title}\n   اپ: ${item.appName} (${item.packageName})\n   نیاز: ${item.fields.map(f => f.label).join(' · ')}`),
      '',
      '🤖 عامل وب کلیدها به‌صورت خودکار تلاش می‌کند در پنل تپسل/مایکت اپ و زون بسازد و کلیدها را بردارد. اگر لاگین/OTP لازم بود، از دکمهٔ اجرا یا تکمیل پرسشنامه استفاده کن.',
    ].join('\n');
  }

  private requestsKeyboard(): InlineKeyboard {
    const pending = this.requests?.list({ status: 'pending' }) || [];
    const rows: Array<Array<{ text: string; callback_data?: string }>> = [];
    for (const item of pending.slice(0, 5)) {
      rows.push([{ text: `📝 ${String(item.title).slice(0, 34)}`, callback_data: `req:${item.id}` }]);
    }
    rows.push([{ text: '🤖 اجرای عامل وب (استخراج کلیدها)', callback_data: 'keysrun' }]);
    rows.push([{ text: '🔄 به‌روزرسانی', callback_data: 'requests' }, { text: '🏠 منو', callback_data: 'menu' }]);
    return { inline_keyboard: rows };
  }

  private savePanelMessages(): void {
    try {
      fs.mkdirSync(paths.dataDir, { recursive: true });
      fs.writeFileSync(this.panelFile, JSON.stringify(Object.fromEntries(this.panelMessages), null, 2), { mode: 0o600 });
    } catch { /* optional */ }
  }

  /** Edit the single persistent control message for this chat (no new update spam). */
  private async showPanel(chatId: number, text: string, keyboard?: InlineKeyboard): Promise<void> {
    const key = String(chatId);
    const existing = this.panelMessages.get(key);
    if (existing) {
      const ok = await this.editMessage(chatId, existing, text, keyboard);
      if (ok) return;
    }
    const id = await this.send(chatId, text, keyboard);
    if (id) { this.panelMessages.set(key, id); this.savePanelMessages(); }
  }

  private async setPanelMessage(chatId: number, messageId: number): Promise<void> {
    this.panelMessages.set(String(chatId), messageId);
    this.savePanelMessages();
  }

  /** Registers the visible command menu under the bot (equivalent to BotFather Edit Commands). */
  async syncCommands(): Promise<void> {
    const commands = [
      { command: 'start', description: 'منوی اصلی و دکمه‌های کنترل' },
      { command: 'menu', description: 'نمایش منوی دکمه‌ای' },
      { command: 'status', description: 'وضعیت زندهٔ ۴ بازو با درصد' },
      { command: 'ideas', description: 'ایده‌ها + دکمهٔ ساخت و گزارش' },
      { command: 'build', description: 'ساخت ایده: /build شماره' },
      { command: 'research', description: 'شروع پژوهش: /research [موضوع]' },
      { command: 'pause', description: 'توقف موقت پژوهش' },
      { command: 'resume', description: 'ادامهٔ پژوهش' },
      { command: 'stop', description: 'توقف پژوهش' },
      { command: 'apps', description: 'اپ‌های من + ارسال به مایکت' },
      { command: 'deploy', description: 'ارسال به پنل مایکت: /deploy [شماره|all]' },
      { command: 'requests', description: 'درخواست‌های کلید و پرسشنامه‌ها' },
      { command: 'autopilot', description: 'خلبان خودکار: /autopilot on|off' },
      { command: 'evolve', description: 'ارتقای خودکار پرامپت‌ها و کیفیت' },
      { command: 'continue', description: 'ادامهٔ ساخت متوقف‌شده' },
      { command: 'history', description: 'تاریخچهٔ پژوهش‌ها' },
      { command: 'help', description: 'راهنمای فرمان‌ها' },
    ];
    try {
      await this.api('setMyCommands', { commands, scope: { type: 'default' }, language_code: 'fa' }, 15_000);
      await this.api('setMyCommands', { commands }, 15_000).catch(() => undefined);
    } catch (err) { logger.warn('telegram setMyCommands failed', { error: (err as Error).message }); }
    try {
      await this.api('setChatMenuButton', { menu_button: { type: 'commands' } }, 15_000);
    } catch (err) { logger.warn('telegram setChatMenuButton failed', { error: (err as Error).message }); }
  }

  private menuText(): string {
    return [
      '🏭 AppFactory — مرکز فرمان',
      '',
      'یکی از گزینه‌ها را انتخاب کن:',
      '• پژوهش و ایده‌ها: کشف و انتخاب ایده برای ساخت',
      '• دو بازوی ساخت: هر لحظه تا ۲ اپ همزمان با درصد زنده',
      '• بازوی مایکت: آپلود APK، توضیحات، آیکون و اسکرین‌شات‌ها',
      '• خلبان خودکار: تأیید و ساخت پیوستهٔ ایده‌های بالای حد امتیاز',
    ].join('\n');
  }

  private mainMenu(): InlineKeyboard {
    const ap = this.configStore.get().autopilot;
    const deployReady = Boolean(this.deploy?.status().hasPanelCredentials);
    return {
      inline_keyboard: [
        [{ text: '📊 وضعیت زنده', callback_data: 'status' }, { text: '💡 ایده‌ها و ساخت', callback_data: 'ideas' }],
        [{ text: '🚀 پژوهش جدید', callback_data: 'research:start' }, { text: '⏸ توقف پژوهش', callback_data: 'research:pause' }],
        [{ text: ap.enabled ? '🤖 خلبان خودکار: روشن' : '🤖 خلبان خودکار: خاموش', callback_data: `autopilot:${ap.enabled ? 'off' : 'on'}` }, { text: '🧬 ارتقای خودکار', callback_data: 'evolve' }],
        [{ text: '📱 اپ‌های من', callback_data: 'apps' }, { text: deployReady ? '📦 صف انتشار مایکت' : '📦 مایکت (ورود ثبت نشده)', callback_data: 'deploy_status' }],
        [{ text: `📝 درخواست‌های کلید (${this.requests?.status().pending ?? 0})`, callback_data: 'requests' }, { text: '⏹ توقف کامل', callback_data: 'stopall' }],
        [{ text: '📜 راهنما', callback_data: 'help' }],
      ],
    };
  }

  private menuKeyboard(): InlineKeyboard {
    const ap = this.configStore.get().autopilot;
    return {
      inline_keyboard: [
        [{ text: '🔄 به‌روزرسانی وضعیت', callback_data: 'status' }, { text: '💡 ایده‌ها', callback_data: 'ideas' }],
        [{ text: '📱 اپ‌ها', callback_data: 'apps' }, { text: ap.enabled ? '⏸ خاموش‌کردن خلبان' : '▶️ روشن‌کردن خلبان', callback_data: `autopilot:${ap.enabled ? 'off' : 'on'}` }],
        [{ text: '📜 راهنما', callback_data: 'help' }, { text: '🏠 منوی اصلی', callback_data: 'menu' }],
      ],
    };
  }

  private ideasMenuText(): string {
    const items = listCandidates({ limit: 8, sort: 'score' });
    if (!items.length) return '💡 هنوز ایده‌ای نیست. با دکمهٔ «شروع پژوهش» یا /research یک چرخه شروع کن.';
    return [
      '💡 ایده‌های آماده (به ترتیب امتیاز)',
      '',
      ...items.map((c, i) => `${i + 1}. ${c.title}\n   امتیاز ${c.totalScore}/۱۰۰ · ${c.confidence} · وضعیت: ${c.status}`),
      '',
      'روی «🚀 ساخت» هر ایده بزن تا همان لحظه وارد بازوی ساخت شود. حداکثر ۲ اپ همزمان ساخته می‌شوند.',
    ].join('\n');
  }

  private ideasKeyboard(): InlineKeyboard {
    const items = listCandidates({ limit: 8, sort: 'score' });
    const rows: Array<Array<{ text: string; callback_data?: string }>> = [];
    for (const c of items) {
      const buildable = ['approved', 'new', 'revisit'].includes(c.status);
      rows.push([
        { text: `${buildable ? '🚀 ساخت' : '🔒'} ${String(c.title).slice(0, 24)} · ${c.totalScore}`, ...(buildable ? { callback_data: `build:${c.id}` } : { callback_data: `report:${c.id}` }) },
        { text: '📄 گزارش', callback_data: `report:${c.id}` },
      ]);
    }
    rows.push([{ text: '📊 وضعیت', callback_data: 'status' }, { text: '🏠 منو', callback_data: 'menu' }]);
    return { inline_keyboard: rows };
  }

  private appsMenuText(): string {
    const apps = listExportedApps();
    if (!apps.length) return '📱 هنوز اپ صادرشده‌ای نیست. ایده‌ها را ببین و یکی را برای ساخت انتخاب کن.';
    return [
      '📱 اپ‌های من',
      '',
      ...apps.map((app, i) => {
        const store = app.store || {};
        const status = store.uploadStatus || (store.published ? 'published' : 'not_uploaded');
        return `${i + 1}. ${app.appName} — v${app.version}\n   پکیج: ${app.packageName}\n   مایکت: ${this.deployStatusFa(status)}${store.deployStage ? ` · ${store.deployStage}` : ''}`;
      }),
      '',
      'برای دیدن جزئیات یا ارسال به مایکت روی دکمه‌ها بزن.',
    ].join('\n');
  }

  private appsKeyboard(): InlineKeyboard {
    const apps = listExportedApps().slice(0, 8);
    const rows: Array<Array<{ text: string; callback_data?: string }>> = [];
    for (const app of apps) {
      const status = app.store?.uploadStatus || (app.store?.published ? 'published' : 'not_uploaded');
      const canDeploy = !['published', 'in_review', 'uploading', 'needs_attention'].includes(status);
      rows.push([
        { text: `📱 ${String(app.appName).slice(0, 18)}`, callback_data: `app:${app.buildId}` },
        { text: canDeploy ? '🚀 ارسال به مایکت' : `📦 ${this.deployStatusFa(status)}`, ...(canDeploy ? { callback_data: `deploy:${app.buildId}` } : { callback_data: `app:${app.buildId}` }) },
      ]);
    }
    rows.push([{ text: '📦 وضعیت بازوی انتشار', callback_data: 'deploy_status' }, { text: '🏠 منو', callback_data: 'menu' }]);
    return { inline_keyboard: rows };
  }

  private deployStatusFa(status: string): string {
    return ({
      published: 'منتشرشده ✓', in_review: 'در صف بررسی مایکت', uploading: 'در حال آپلود به مایکت،',
      ready_to_upload: 'آمادهٔ ارسال', not_uploaded: 'ارسال‌نشده', failed: 'ناموفق', needs_attention: 'نیاز به توجه مالک،',
      needs_update: 'نیاز به به‌روزرسانی',
    } as Record<string, string>)[status]?.replace('،', '') || status || 'نامشخص';
  }

  private deployText(): string {
    const st = this.deploy?.status();
    const apps = listExportedApps();
    if (!this.deploy) return '📦 بازوی انتشار مایکت در دسترس نیست.';
    const lines = [
      '📦 بازوی انتشار مایکت',
      `وضعیت: ${st?.enabled ? 'فعال' : 'خاموش'}${st?.hasPanelCredentials ? ' · ورود پنل ذخیره‌شده ✓' : ' · ورود پنل ثبت نشده'}`,
      `ارسال خودکار برای بررسی: ${st?.autoSubmitForReview ? 'بله' : 'خیر (پیش‌نویس)'}`, 
      st?.activeBuildId ? `در حال ارسال: ${getExportedApp(st.activeBuildId)?.appName || st.activeBuildId}` : 'در حال ارسال: ندارد',
      st?.lastError ? `آخرین خطا: ${truncate(st.lastError, 300)}` : '',
      `اپ‌های آماده/در انتظار: ${st?.pending ?? 0}`,
      '',
    ];
    if (apps.length) {
      for (const app of apps.slice(0, 8)) {
        const status = app.store?.uploadStatus || (app.store?.published ? 'published' : 'not_uploaded');
        lines.push(`• ${app.appName} — ${this.deployStatusFa(status)}${app.store?.deployError ? `\n  ${truncate(app.store.deployError, 180)}` : ''}`);
      }
    } else lines.push('هنوز اپ صادرشده‌ای برای انتشار نیست.');
    return lines.filter(Boolean).join('\n');
  }

  private deployKeyboard(): InlineKeyboard {
    const apps = listExportedApps();
    const pending = apps.filter(app => {
      const status = app.store?.uploadStatus || (app.store?.published ? 'published' : 'not_uploaded');
      return !['published', 'in_review', 'uploading', 'needs_attention'].includes(status);
    });
    const rows: Array<Array<{ text: string; callback_data?: string }>> = [];
    for (const app of pending.slice(0, 5)) {
      rows.push([{ text: `🚀 ارسال «${String(app.appName).slice(0, 22)}» به مایکت`, callback_data: `deploy:${app.buildId}` }]);
    }
    if (pending.length > 1) rows.push([{ text: `📤 ارسال همه به صف (${pending.length} اپ)`, callback_data: 'deploy_all' }]);
    rows.push([{ text: '📱 اپ‌ها', callback_data: 'apps' }, { text: '🏠 منو', callback_data: 'menu' }]);
    return { inline_keyboard: rows };
  }

  private appDetailText(app: NonNullable<ReturnType<typeof getExportedApp>>): string {
    const store = app.store || {};
    const status = store.uploadStatus || (store.published ? 'published' : 'not_uploaded');
    const arionLine = app.arion?.appId ? `ARION: ${app.arion.appId} · ${app.arion.connectionStatus === 'connected' ? 'متصل ✓' : 'در انتظار اتصال'}` : 'ARION: ثبت‌نشده';
    return [
      `📱 ${app.appName} — نسخه ${app.version}`,
      `پکیج: ${app.packageName}`,
      `مایکت: ${this.deployStatusFa(status)}${store.myketUrl ? `\nلینک: ${store.myketUrl}` : ''}`,
      store.deployStage ? `مرحله: ${store.deployStage}` : '',
      store.deployError ? `خطا: ${truncate(store.deployError, 300)}` : '',
      `اسکرین‌شات‌ها: ${app.screenshots.length} · آیکون: ${app.iconPath ? '✓' : '—'} · APK: ${app.apkPath ? '✓' : '—'}`,
      arionLine,
      `پوشه: ${app.folder}`,
    ].filter(Boolean).join('\n');
  }

  private appKeyboard(buildId: string): InlineKeyboard {
    const app = getExportedApp(buildId);
    const status = app?.store?.uploadStatus || (app?.store?.published ? 'published' : 'not_uploaded');
    const canDeploy = !['published', 'in_review', 'uploading', 'needs_attention'].includes(status);
    return {
      inline_keyboard: [
        [{ text: '📤 ارسال خروجی‌ها (APK/عکس)', callback_data: `deliver:${buildId}` }, ...(canDeploy ? [{ text: '🚀 ارسال به مایکت', callback_data: `deploy:${buildId}` }] : [])],
        [{ text: '📱 اپ‌ها', callback_data: 'apps' }, { text: '🏠 منو', callback_data: 'menu' }],
      ],
    };
  }

  // ---------- live progress messages (edited in place, never spammed) ----------

  private async onBuildStatus(buildId: string): Promise<void> {
    await this.updateBuildProgress(buildId);
  }

  private async onBuildEvent(payload: { buildId: string; event: { type: string; phase: string; message: string } }): Promise<void> {
    await this.updateBuildProgress(payload.buildId, payload.event.type === 'error' || payload.event.type === 'report');
  }

  private async updateBuildProgress(buildId: string, force = false): Promise<void> {
    const config = this.configStore.get();
    if (!config.telegram.enabled) return;
    const cfg = this.configured();
    if (!cfg) return;
    const build = getBuild(buildId);
    if (!build) return;
    const state = this.buildProgress.get(buildId);
    if (state?.finished) return;
    const appName = String(build.plan.appName || build.candidateTitle || 'اپلیکیشن');
    const percent = this.buildPercent(build.phase);
    const events = listBuildEvents(buildId);
    const last = events[events.length - 1];
    const activeBuilds = listBuilds(50).filter(item => ['queued', 'planning', 'scaffolding', 'coding', 'building'].includes(item.status));
    const slot = activeBuilds.findIndex(item => item.id === buildId) + 1;
    const finished = ['completed', 'failed', 'cancelled'].includes(build.status);
    const lines = [
      `${build.status === 'completed' ? '✅' : build.status === 'failed' ? '🛑' : '🏗️'} ساخت «${appName}» — ${percent}٪`,
      `${this.progressBar(percent)}  ${percent}٪`,
      `مرحله: ${this.phaseFa(build.phase)}${slot > 0 ? ` · بازوی ساخت ${slot}/${Math.max(1, this.autopilot?.status().maxConcurrentBuilds || 2)}` : ''}`,
      last?.message ? truncate(last.message, 420) : '',
      finished ? '' : `به‌روزرسانی زنده — شناسه: ${build.id}`,
    ].filter(Boolean);
    const text = lines.join('\n');
    if (state && text === state.lastText && !force) return;
    const now = Date.now();
    const phaseChanged = state?.phase !== build.phase;
    if (state && !force && !finished && !phaseChanged && now - state.lastEditAt < 9000) return;
    const keyboard: InlineKeyboard = finished
      ? { inline_keyboard: [
          [{ text: '📱 جزئیات اپ', callback_data: `app:${buildId}` }, { text: '📊 وضعیت', callback_data: 'status' }],
          ...(build.status === 'failed' ? [[{ text: '▶️ ادامهٔ ساخت', callback_data: `resume_build:${buildId}` }, { text: '💡 ایده‌ها', callback_data: 'ideas' }]] : []),
        ] }
      : { inline_keyboard: [
          [{ text: '📊 وضعیت زنده', callback_data: 'status' }, { text: '⏹ لغو ساخت', callback_data: `cancel:${buildId}` }],
          [{ text: '💡 ایده‌ها', callback_data: 'ideas' }, { text: '📱 اپ‌ها', callback_data: 'apps' }],
        ] };
    if (state) {
      const ok = await this.editMessage(state.chatId, state.messageId, text, keyboard);
      if (ok) {
        state.lastText = text; state.lastEditAt = now; state.phase = build.phase; state.finished = finished;
        return;
      }
    }
    try {
      const id = await this.send(Number(cfg.owner), text, keyboard);
      if (id) this.buildProgress.set(buildId, { chatId: Number(cfg.owner), messageId: id, lastText: text, lastEditAt: now, phase: build.phase, finished });
    } catch (err) { logger.warn('telegram build progress send failed', { error: (err as Error).message }); }
  }

  private async onResearchStatus(session: ResearchSession): Promise<void> {
    const config = this.configStore.get();
    if (!config.telegram.enabled) return;
    const cfg = this.configured();
    if (!cfg) return;
    const finished = ['completed', 'failed', 'stopped'].includes(session.status);
    const phaseIndex = Math.max(0, Math.min(9, Number((session as unknown as { phaseIndex?: number }).phaseIndex ?? 0)));
    const percent = finished && session.status === 'completed' ? 100 : Math.min(96, Math.max(8, Math.round(((phaseIndex + 1) / 10) * 100)));
    const counters = (session.counters || {}) as Record<string, number>;
    const summary = finished
      ? session.status === 'completed'
        ? `✅ پژوهش کامل شد — ${counters.candidates ?? 0} ایدهٔ جدید، ${counters.sources ?? 0} منبع بررسی شد.`
        : session.status === 'failed' ? `🛑 پژوهش ناموفق: ${truncate(session.error || 'خطای نامشخص', 300)}` : '⏹ پژوهش متوقف شد.'
      : `مرحله: ${session.phase}\nمنابع: ${counters.sources ?? 0} · خوشه‌های مشکل: ${counters.problems ?? 0} · ایده‌ها: ${counters.candidates ?? 0}`;
    const text = [`🔬 بازوی پژوهش — ${percent}٪`, `${this.progressBar(percent)}  ${percent}٪`, `جلسه: ${truncate(session.title, 100)}`, summary].join('\n');
    const state = this.researchProgress.get(session.id);
    const keyboard: InlineKeyboard = finished
      ? { inline_keyboard: [
          [{ text: '💡 دیدن ایده‌ها و ساخت', callback_data: 'ideas' }, { text: '🚀 پژوهش جدید', callback_data: 'research:start' }],
          [{ text: '📊 وضعیت', callback_data: 'status' }, { text: '🏠 منو', callback_data: 'menu' }],
        ] }
      : { inline_keyboard: [
          [{ text: session.status === 'paused' ? '▶️ ادامهٔ پژوهش' : '⏸ توقف موقت', callback_data: session.status === 'paused' ? 'research:resume' : 'research:pause' }, { text: '⏹ پایان پژوهش', callback_data: 'research:stop' }],
          [{ text: '📊 وضعیت', callback_data: 'status' }, { text: '🏠 منو', callback_data: 'menu' }],
        ] };
    const now = Date.now();
    if (state && state.sessionId === session.id && state.lastText === text && !finished) return;
    if (state && state.sessionId === session.id && !finished && now - state.lastEditAt < 8000) return;
    if (state) {
      const ok = await this.editMessage(state.chatId, state.messageId, text, keyboard);
      if (ok) {
        state.lastText = text; state.lastEditAt = now; state.phase = session.phase; state.finished = finished;
        return;
      }
    }
    try {
      const id = await this.send(Number(cfg.owner), text, keyboard);
      if (id) this.researchProgress.set(session.id, { chatId: Number(cfg.owner), messageId: id, lastText: text, lastEditAt: now, phase: session.phase, sessionId: session.id, finished });
    } catch (err) { logger.warn('telegram research progress send failed', { error: (err as Error).message }); }
  }

  private async onResearchEvent(event: { sessionId?: string; type: string; phase: string; message: string }): Promise<void> {
    if (!event.sessionId) return;
    const sessions = listSessions(30);
    const session = sessions.find(item => item.id === event.sessionId);
    if (!session) return;
    if (event.type === 'phase' || event.type === 'candidate' || event.type === 'warning' || event.type === 'error') {
      await this.onResearchStatus(session);
    }
  }

  private async onDeployProgress(payload: { buildId: string; appName?: string; stage?: string; status?: string; error?: string; needsOtp?: boolean }): Promise<void> {
    const config = this.configStore.get();
    if (!config.telegram.enabled) return;
    const cfg = this.configured();
    if (!cfg) return;
    const app = getExportedApp(payload.buildId);
    const appName = payload.appName || app?.appName || 'اپ';
    const stage = payload.stage || 'در حال آماده‌سازی';
    const status = payload.status || 'uploading';
    const percent = status === 'failed' || status === 'needs_attention' ? 100 : /ورود/.test(stage) ? 15 : /آپلود/.test(stage) ? 45 : /ارسال|بررسی/.test(stage) ? 90 : 25;
    const icon = status === 'failed' ? '🛑' : status === 'needs_attention' ? '⚠️' : '📦';
    const text = [
      `${icon} انتشار «${appName}» در مایکت — ${percent}٪`,
      `${this.progressBar(percent)}  ${percent}٪`,
      `مرحله: ${stage}`,
      payload.error ? truncate(payload.error, 380) : '',
      payload.needsOtp ? 'برای ادامه کد تأیید (OTP) پنل مایکت لازم است؛ از مرورگر وارد شوید.' : '',
    ].filter(Boolean).join('\n');
    const now = Date.now();
    const state = this.deployProgress.get(payload.buildId);
    if (state && state.lastText === text && !['failed', 'needs_attention'].includes(status)) return;
    if (state && now - state.lastEditAt < 5000 && !['failed', 'needs_attention'].includes(status)) return;
    const dkb: InlineKeyboard = { inline_keyboard: [[{ text: '📊 وضعیت', callback_data: 'status' }, { text: '📱 اپ‌ها', callback_data: 'apps' }]] };
    if (state) {
      const ok = await this.editMessage(state.chatId, state.messageId, text, dkb);
      if (ok) {
        state.lastText = text; state.lastEditAt = now; state.stage = stage; state.finished = false;
        return;
      }
    }
    try {
      const id = await this.send(Number(cfg.owner), text, dkb);
      if (id) this.deployProgress.set(payload.buildId, { chatId: Number(cfg.owner), messageId: id, lastText: text, lastEditAt: now, stage, finished: false });
    } catch (err) { logger.warn('telegram deploy progress send failed', { error: (err as Error).message }); }
  }

  private async onDeployDone(payload: { buildId: string; appName: string; packageName: string; status: string; published: boolean; message?: string; appUrl?: string }): Promise<void> {
    const cfg = this.configured();
    if (!cfg) return;
    const text = [
      `✅ انتشار «${payload.appName}» در مایکت — ۱۰۰٪`,
      `${this.progressBar(100)}  100٪`,
      `وضعیت: ${this.deployStatusFa(payload.status)}`,
      payload.message ? truncate(payload.message, 260) : '',
      payload.appUrl ? `لینک: ${payload.appUrl}` : '',
    ].filter(Boolean).join('\n');
    const keyboard: InlineKeyboard = { inline_keyboard: [[{ text: '📱 جزئیات اپ', callback_data: `app:${payload.buildId}` }, { text: '📱 اپ‌ها', callback_data: 'apps' }]] };
    const now = Date.now();
    const existing = this.deployProgress.get(payload.buildId);
    if (existing) {
      const ok = await this.editMessage(existing.chatId, existing.messageId, text, keyboard);
      if (ok) {
        existing.lastText = text; existing.lastEditAt = now; existing.stage = 'done'; existing.finished = true;
        return;
      }
    }
    const id = await this.send(Number(cfg.owner), text, keyboard);
    if (id) this.deployProgress.set(payload.buildId, { chatId: Number(cfg.owner), messageId: id, lastText: text, lastEditAt: now, stage: 'done', finished: true });
  }

  private welcomeText(): string {
    return this.menuText();
  }

  private helpText(): string {
    return [
      '🏭 فرمان‌های ربات AppFactory',
      '',
      '/start یا /menu — منوی دکمه‌ای و انتخاب آسان',
      '/status — وضعیت زندهٔ هر ۴ بازو با درصد',
      '/ideas — ایده‌ها با دکمهٔ «ساخت» و دکمهٔ گزارش',
      '/build [شماره یا شناسه] — ساخت ایده (حداکثر ۲ اپ همزمان)',
      '/research [موضوع] — شروع بازوی پژوهش',
      '/pause /resume /stop — کنترل پژوهش',
      '/stopall — توقف کامل ساخت، پژوهش و خلبان خودکار',
      '/apps — اپ‌های من با دکمهٔ جزئیات و ارسال به مایکت',
      '/deploy [شماره|شناسه|all] — ارسال به پنل مایکت',
      '/autopilot [on|off] — خلبان خودکار ساخت پیوسته',
      '/evolve [status] — ارتقای خودکار پرامپت‌ها و قواعد',
      '/continue — ادامهٔ ساخت متوقف‌شده',
      '/history — تاریخچهٔ پژوهش‌ها',
      '/report [شماره] — گزارش کامل ایده',
      '',
      'درصد پیشرفت هر ساخت و پژوهش روی همان یک پیام ویرایش می‌شود؛ فقط خروجی‌ها و مراحل پردازش ارسال می‌شوند.',
    ].join('\n');
  }

  private async statusText(): Promise<string> {
    const current = this.research.current();
    const stats = candidateStats();
    const ap = this.autopilot?.status();
    const evo = this.evolution?.status();
    const buildViews = ap?.currentBuilds || listBuilds(20).filter(build => ['queued', 'planning', 'scaffolding', 'coding', 'building'].includes(build.status)).map(build => ({
      id: build.id, appName: String(build.plan.appName || build.candidateTitle || 'اپ'), status: String(build.status), phase: build.phase, percent: this.buildPercent(build.phase), updatedAt: build.updatedAt,
    }));
    const deploy = this.deploy?.status();
    const rawPhaseIdx = Number((current as unknown as { phaseIndex?: number } | null)?.phaseIndex ?? 0);
    const researchPercent = current ? (current.status === 'completed' ? 100 : Math.min(96, Math.max(8, Math.round(((rawPhaseIdx + 1) / 10) * 100)))) : 0;
    const lines = [
      '📊 وضعیت زندهٔ AppFactory',
      '',
      `🔬 بازوی پژوهش (۱ بازو): ${current ? `${this.progressBar(researchPercent)} ${researchPercent}٪ · ${current.phase}` : 'بی‌کار — در انتظار شروع'}`,
      ...(buildViews.length
        ? buildViews.map((build, i) => `🏗️ بازوی ساخت ${i + 1}/${ap?.maxConcurrentBuilds || 2}: «${build.appName}» — ${this.progressBar(build.percent)} ${build.percent}٪ · ${this.phaseFa(build.phase)}`)
        : ['🏗️ بازوهای ساخت (۲ بازو): بی‌کار']),
      `📦 بازوی مایکت (۱ بازو): ${deploy?.activeBuildId ? `در حال ارسال ${getExportedApp(deploy.activeBuildId)?.appName || ''}` : `${deploy?.pending ?? 0} اپ در انتظار · ${deploy?.hasPanelCredentials ? 'ورود پنل ✓' : 'ورود پنل ثبت نشده'}`}`,
      '',
      `🤖 خلبان خودکار: ${ap?.enabled ? 'روشن' : 'خاموش'} · حد امتیاز ${ap?.minScore ?? 60} · ${ap?.label || '—'}`,
      `🧬 تکامل خودکار: ژنوم v${evo?.genome.version ?? 0}${evo?.running ? ' · در حال اجرا' : ''}`,
      `💡 ایده‌ها: ${stats.total} کل · ${stats.approved} تأییدشده · میانگین ${stats.avgScore}/۱۰۰`,
      `🧠 مدل: ${this.configStore.get().opencode.provider}/${this.configStore.get().opencode.model}`,
    ];
    if (ap?.lastError) lines.push(`⚠️ آخرین خطا: ${truncate(ap.lastError, 240)}`);
    return lines.join('\n');
  }

  private autopilotText(args = ''): string {
    if (!this.autopilot) return 'سرویس خلبان خودکار در دسترس نیست.';
    const mode = args.trim().toLowerCase();
    if (mode === 'on' || mode === 'off' || mode === 'روشن' || mode === 'خاموش') {
      const enabled = mode === 'on' || mode === 'روشن';
      this.configStore.update({ autopilot: { enabled }, app: { paused: !enabled } });
      if (enabled) this.queue.resume(); else this.queue.pause();
      audit('telegram', 'autopilot.toggled', enabled ? 'on' : 'off');
      return enabled
        ? '🤖 خلبان خودکار روشن شد؛ ایده‌های با امتیاز بالای حد تعیین‌شده به‌صورت پیوسته ساخته می‌شوند.'
        : '⏸ خلبان خودکار خاموش شد؛ پژوهش و ساخت جدید خودکار شروع نمی‌شود.';
    }
    const st = this.autopilot.status();
    return [
      '🤖 خلبان خودکار AppFactory',
      `وضعیت: ${st.enabled ? 'روشن' : 'خاموش'} · ${st.state}`,
      st.label,
      `حد امتیاز ساخت: ${st.minScore} از ۱۰۰`,
      st.currentResearch ? `پژوهش: ${st.currentResearch.status} · ${st.currentResearch.phase} · ${st.currentResearch.candidates} کاندید` : 'پژوهش فعال: ندارد',
      st.currentBuild ? `ساخت: ${st.currentBuild.appName} · ${st.currentBuild.phase} · ${st.currentBuild.percent}٪` : 'ساخت فعال: ندارد',
      st.lastError ? `آخرین خطا: ${truncate(st.lastError, 300)}` : '',
      '',
      'برای روشن/خاموش کردن: /autopilot on یا /autopilot off',
    ].filter(Boolean).join('\n');
  }

  private async evolveText(args = ''): Promise<string> {
    if (!this.evolution) return 'سرویس تکامل خودکار در دسترس نیست.';
    if (args.trim().toLowerCase() === 'status') {
      const st = this.evolution.status();
      return `🧬 تکامل خودکار AppFactory\nژنوم نسخهٔ ${st.genome.version}\nآخرین اجرا: ${st.lastRunAt ? new Date(st.lastRunAt).toLocaleString('fa-IR') : 'هنوز اجرا نشده'}\nخلاصه: ${st.genome.summary || '—'}\nخطا: ${st.lastError || 'ندارد'}`;
    }
    const genome = await this.evolution.run('telegram', /deep|عمیق/i.test(args));
    return `🧬 ژنوم AppFactory به نسخهٔ ${genome.version} ارتقا یافت.\n${genome.summary}\n\nقواعد جدید در پرامپت‌های پژوهش و ساخت اپ‌های بعدی اعمال می‌شوند.`;
  }

  private ideaText(args = ''): string {
    const items = listCandidates({ limit: 30, sort: 'score' });
    if (!items.length) return 'هنوز فرصتی ذخیره نشده. برای شروع چرخهٔ مستند /research بفرست.';
    const top = items.find(c => c.id === args || c.id.startsWith(args)) || items[Number(args) - 1] || items[0];
    const comp = top.competitors || [];
    const bazaar = comp.filter(c => c.store === 'cafebazaar').length;
    const myket = comp.filter(c => c.store === 'myket').length;
    const play = comp.filter(c => c.store === 'google_play').length;
    return [
      `💡 ${top.title}`,
      `امتیاز ${top.totalScore} از ۱۰۰ · اطمینان ${top.confidence} · ${top.complexity}`,
      '',
      truncate(top.concept || top.problem, 1200),
      '',
      `رقبای تأییدشده: مایکت ${myket}، کافه‌بازار ${bazaar}، گوگل‌پلی ${play}`,
      `وضعیت: ${top.status}`,
      `ID: ${top.id}`,
      '',
      'برای متن کامل گزارش /report را بفرست.',
    ].join('\n');
  }

  private appsText(): string {
    const apps = listBuilds(30).filter(build => build.status === 'completed');
    if (!apps.length) return 'هنوز اپ ساخته‌شده‌ای وجود ندارد. یک فرصت را تأیید کن یا /build را با شمارهٔ فرصت بزن.';
    return ['📱 اپ‌های ساخته‌شده', '', ...apps.map((build, i) => `${i + 1}. ${String(build.plan.appName || build.candidateTitle || build.id)} — ${build.plan.packageName || build.id}\n   وضعیت: ${build.status}${build.apkPath ? ' · APK آماده' : ''}`)].join('\n');
  }

  private findApp(args: string) {
    const apps = listBuilds(30).filter(build => build.status === 'completed');
    const index = Number(args) - 1;
    return apps.find((item, i) => i === index || item.id === args || item.id.startsWith(args)) || apps[0] || null;
  }

  private async sendApp(chatId: number, args: string): Promise<void> {
    const build = this.findApp(args.trim());
    if (!build) { await this.reply(chatId, 'هنوز اپ ساخته‌شده‌ای وجود ندارد.'); return; }
    const appName = String(build.plan.appName || build.candidateTitle || build.id);
    const folder = String(build.plan.appName || '').trim();
    const summary = [
      `📱 ${appName}`,
      `پکیج: ${build.plan.packageName || '—'}`,
      `وضعیت: ${build.status}`,
      `APK: ${build.apkPath || 'در انتظار'}`,
      folder ? `پوشه: ~/Desktop/AppFactoryApps/${folder}` : '',
      '',
      'تصاویر و فایل APK را همین‌جا می‌فرستم…',
    ].filter(Boolean).join('\n');
    await this.reply(chatId, summary);
    await this.sendDeliverables(build.id);
  }

  private resumeBuildText(args: string): string {
    const failed = listBuilds(30).filter(build => build.status === 'failed' || build.status === 'cancelled');
    if (!failed.length) return 'ساخت متوقف‌شده‌ای برای ادامه وجود ندارد.';
    const build = failed.find(item => item.id === args.trim() || item.id.startsWith(args.trim())) || failed[0];
    if (!build) return 'ساخت پیدا نشد.';
    const resumed = this.builds.resume(build.id);
    return [
      `▶️ ساخت «${String(build.plan.appName || build.candidateTitle || build.id)}» از آخرین نقطهٔ ذخیره‌شده ادامه می‌یابد.`,
      `شناسه: ${resumed.id}`,
      'برنامه، فایل‌های کدنویسی‌شده و APK قبلی (اگر ساخته شده باشد) دوباره از صفر ساخته نمی‌شوند.',
      'درصد پیشرفت را همین‌جا می‌فرستم.',
    ].join('\n');
  }

  private async startBuildText(args: string): Promise<string> {
    const approved = listCandidates({ limit: 40, sort: 'score' }).filter(c => c.status === 'approved');
    const buildable = listCandidates({ limit: 40, sort: 'score' }).filter(c => ['approved', 'new', 'revisit'].includes(c.status));
    if (!args.trim()) {
      if (!buildable.length) return 'فرصتی برای ساخت نیست. اول /research را بفرست.';
      return ['🏗️ یک ایده را انتخاب کن و ساخت را شروع کن:', '', ...buildable.slice(0, 8).map((c, i) => `${i + 1}. ${c.title} — ${c.totalScore}/۱۰۰ · ${c.status}`), '', 'مثال: /build 1', 'برای دیدن گزارش: /report 1'].join('\n');
    }
    const index = Number(args.trim()) - 1;
    const candidate = buildable.find((c, i) => i === index || c.id === args.trim() || c.id.startsWith(args.trim()));
    if (!candidate) return `ایده‌ای با «${args}» پیدا نشد. /ideas را بزن.`;
    if (candidate.status !== 'approved') updateCandidateStatus(candidate.id, 'approved');
    const build = this.builds.start(candidate.id, { auto: true });
    return [
      `🚀 ساخت «${candidate.title}» شروع شد.`,
      `شناسهٔ ساخت: ${build.id}`,
      'مراحل با درصد پیشرفت همین‌جا می‌آید:',
      '۱۵٪ برنامه‌ریزی · ۳۰٪ اسکلت · ۵۰٪ کدنویسی · ۷۸٪ کامپایل · ۹۲٪ تست · ۱۰۰٪ تحویل',
      'وقتی آماده شد، APK، اسکرین‌شات‌ها و متن فروشگاه را می‌فرستم.',
    ].join('\n');
  }

  private ideasText(): string {
    const items = listCandidates({ limit: 8, sort: 'score' });
    if (!items.length) return 'هنوز ایده‌ای در حافظهٔ پژوهش نیست.';
    return ['🏆 فرصت‌های ذخیره‌شده', '', ...items.map((c, i) => `${i + 1}. ${c.title} — ${c.totalScore} از ۱۰۰ · ${c.confidence} · ${c.status}\n   ${c.id}`)].join('\n');
  }

  private historyText(): string {
    const sessions = listSessions(8);
    if (!sessions.length) return 'هنوز تاریخچه‌ای نیست.';
    return ['🗂 تاریخچهٔ پژوهش', '', ...sessions.map(s => {
      const when = new Date(s.createdAt).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });
      return `• ${when} — ${s.status} — ${s.title}\n  ${s.phase} · منابع ${s.sourceCount ?? 0} · ایده‌ها ${s.candidateCount ?? 0}`;
    })].join('\n');
  }

  private async startResearch(input?: string): Promise<string> {
    const niche = input && !/^(new|generic|autonomous|app|application)/i.test(input) && input.length <= 80 ? input : '';
    const session = await this.research.start({ request: input || 'Autonomous discovery of a validated mobile app opportunity', niche });
    return `🚀 پژوهش در صف قرار گرفت.\nجلسه: ${session.id}\nحالت: مبتنی بر شواهد، یک تسک سنگین.\n\nبه‌روزرسانی، هشدار و خلاصهٔ گزارش می‌فرستم. /pause یا /stop هر زمان ممکن است.`;
  }

  private pauseText(): string {
    const session = this.research.pause();
    return `⏸ پژوهش متوقف شد (${session.id}). در اولین نقطهٔ امن منتظر می‌ماند.`;
  }

  private resumeText(): string {
    const session = this.research.resume();
    return `▶️ پژوهش ادامه یافت (${session.id}).`;
  }

  private async stopText(): Promise<string> {
    const session = await this.research.stop();
    return `⏹ پژوهش متوقف شد (${session.id}). منابع و ایده‌های تکمیل‌شده در حافظه می‌مانند.`;
  }

  private ramText(): string {
    const s = this.resources.getLatest() || this.resources.sampleOnce();
    return [
      '🧠 منابع',
      `سطح: ${s.level} — ${s.levelReason}`,
      `رم: ${s.availableMb} MB آزاد از ${s.totalMb} MB (${s.usedMb} MB مصرف‌شده)`,
      `سواپ: ${s.swapUsedMb} / ${s.swapTotalMb} MB (${s.swapPercent}٪)`,
      `پردازنده: ${s.cpuPercent}٪ · بار ${s.load1}`,
      `هستهٔ AppFactory: ${s.ownRssMb} MB`,
      `مرورگر پژوهش: ${s.browser.rssMb} MB (${s.browser.count} پردازش)`,
      `پردازش‌های OpenCode: ${s.opencode.rssMb} MB (${s.opencode.count} پردازش)`,
      `صف: ${s.queueSize} تسک · حد همزمانی ${s.concurrencyLimit}`,
      `Thresholds: warning ${s.thresholds.warningAvailableMb} MB · critical ${s.thresholds.criticalAvailableMb} MB · recovery ${s.thresholds.recoveryAvailableMb} MB`,
      ...(s.recommendations.length ? ['', ...s.recommendations.map(r => `• ${r}`)] : []),
    ].join('\n');
  }

  private async networkText(): Promise<string> {
    const config = this.configStore.get();
    const health = await this.network.healthCheck(true);
    return [
      '🔌 شبکه / سایفون',
      `وضعیت: ${health.ok ? 'سالم' : 'قطع'}`,
      `Proxy: ${config.network.protocol}://${config.network.host}:${config.network.port}`,
      `IP خروج: ${health.exitIp || 'نامشخص'}`,
      `تأخیر: ${health.latencyMs ?? '?'} میلی‌ثانیه`,
      `به دلیل سیاست فقط-پروکسی، خطاها با اینترنت مستقیم دوباره تلاش نمی‌شوند.`,
      health.error ? `Last error: ${truncate(health.error, 300)}` : '',
      '',
      'برای تست نشتی fail-closed دستور /network test را بفرست.',
    ].filter(Boolean).join('\n');
  }

  private async networkTestText(): Promise<string> {
    const result = await this.network.leakTest();
    return [
      `${result.passed ? '✅' : '⚠️'} تست نشتی پروکسی`,
      `بررسی پروکسی: ${result.proxyCheckOk ? 'موفق' : 'ناموفق'} · exit ${result.proxiedExitIp || 'unknown'}`,
      `IP مستقیم (فقط تشخیصی): ${result.directExitIp || 'نامشخص'}`,
      `IPهای خروج متفاوت: ${result.distinctExitIps === null ? 'نامشخص' : result.distinctExitIps ? 'بله' : 'نه — بررسی کن'}`,
      `پروکسی مرده / fail-closed: ${result.noSilentFallback ? 'موفق' : 'ناموفق'}`,
      `میزبان‌های فقط-پروکسی: ${result.proxyOnlyHosts.join('، ')}`,
      ...result.notes.map(n => `• ${n}`),
    ].join('\n');
  }

  private settingsText(): string {
    const config = this.configStore.get();
    const secrets = this.configStore.getSecrets();
    return [
      '⚙️ خلاصهٔ تنظیمات (اطلاعات حساس پوشیده)',
      `مدل: ${config.opencode.provider}/${config.opencode.model}`,
      `سرور OpenCode: ${config.opencode.autoDiscover ? 'سرویس محلی کشف‌شده' : config.opencode.baseUrl || 'تنظیم نشده'}`,
      `توکن تلگرام: ${secrets.telegramBotToken ? 'تنظیم‌شده' : 'ندارد'}`,
      `Authorized owner ID: ${config.telegram.ownerUserId ? config.telegram.ownerUserId.slice(0, 3) + '…' + config.telegram.ownerUserId.slice(-2) : 'missing'}`,
      `پروکسی: ${config.network.protocol}://${config.network.host}:${config.network.port} (سیاست فروشگاه: ${config.network.storePolicy})`,
      `Memory thresholds: warn ${config.resources.warningAvailableMb} MB / critical ${config.resources.criticalAvailableMb} MB`,
      `پژوهش: حداکثر ${config.research.maxCandidates} کاندید، ${config.research.maxSources} منبع، بودجه ${config.research.cycleTimeoutMin} دقیقه`,
      `Notifications: progress=${config.telegram.notify.progress}, reports=${config.telegram.notify.reports}, errors=${config.telegram.notify.errors}, resources=${config.telegram.notify.resources}, network=${config.telegram.notify.network}`,
      '',
      'اطلاعات حساس و تنظیمات را در صفحهٔ تنظیمات دسکتاپ AppFactory تغییر بده. توکن ربات و رمزها هرگز از تلگرام ارسال نمی‌شوند.',
    ].join('\n');
  }

  private reportText(args: string): string {
    const items = listCandidates({ limit: 20, sort: 'score' });
    let candidate = items.find(c => c.id === args || c.id.startsWith(args));
    if (!candidate && args) {
      const idx = Number(args);
      if (Number.isInteger(idx) && idx >= 1 && idx <= items.length) candidate = items[idx - 1];
    }
    if (!candidate) candidate = items[0];
    if (!candidate) return 'No opportunity report exists yet. Start research with /research.';
    const detail = getCandidate(candidate.id);
    if (!detail?.reportMdPath) return `“${candidate.title}” does not have a stored report yet.`;
    try {
      const resolved = fs.realpathSync(detail.reportMdPath);
      const root = fs.realpathSync(paths.reportsDir);
      if (!resolved.startsWith(root + path.sep)) return 'Report path failed the safety check.';
      const content = fs.readFileSync(resolved, 'utf8');
      return truncate(content, 20_000);
    } catch (err) {
      return `Could not read the report: ${(err as Error).message}`;
    }
  }

  private async handleNaturalLanguage(message: TgMessage, text: string): Promise<void> {
    const chatId = message.chat.id;
    const lower = text.toLowerCase();
    if (/^(status|وضعیت|وضعیت سیستم)[.?!]?$/i.test(text.trim())) { await this.reply(chatId, await this.statusText()); return; }
    if (/^(ram|memory|حافظه|رم)[.?!]?$/i.test(text.trim())) { await this.reply(chatId, this.ramText()); return; }
    if (/^(network|proxy|شبکه|پروکسی)[.?!]?$/i.test(text.trim())) { await this.reply(chatId, await this.networkText()); return; }
    if (/(stop research|stop the research|توقف تحقیق|تحقیق رو متوقف|تحقیق را متوقف)/i.test(lower)) { await this.reply(chatId, await this.stopText()); return; }
    if (/(pause research|تحقیق رو نگه|تحقیق را متوقف کن موقت)/i.test(lower) && /pause|نگه/i.test(lower)) { await this.reply(chatId, this.pauseText()); return; }
    if (/(resume research|ادامه تحقیق)/i.test(lower)) { await this.reply(chatId, this.resumeText()); return; }

    const startMatch = text.match(/^(?:please\s+)?(?:research|find|investigate|discover|look for)\s+(.+)$/i)
      || text.match(/^(?:لطفا\s+)?(?:تحقیق|بررسی|پیدا|کشف|جستجو)\s*(?:کن|کنید)?\s*(?:برای|درباره|در مورد)?\s*(.+)$/i);
    if (startMatch) {
      const remainder = startMatch[1].trim();
      const generic = /^(a\s+)?(new\s+)?(application|app|idea|opportunity|mobile app)/i.test(remainder) && remainder.length < 35;
      await this.reply(chatId, await this.startResearch(generic ? undefined : remainder));
      return;
    }

    // Free-form answer via the read-only assistant session.
    try {
      const ocSession = await this.opencode.ensureSession(this.sessionKey, 'AppFactory Telegram Assistant');
      const context = await this.statusText();
      const recentIdeas = listCandidates({ limit: 6, sort: 'recent' }).map(c => `${c.title} | score ${c.totalScore} | ${c.status} | ${c.confidence}`).join('\n');
      const prompt = `You are the AppFactory assistant talking to the owner on Telegram. Be concise (under 2500 characters), practical and honest. Reply in the same language as the owner's message. Never reveal bot tokens, API keys, passwords or authorization headers. Never claim an action happened unless the supplied status proves it. If the owner asks to start/stop research, tell them to use /research, /pause, /resume or /stop (the desktop app shows full details).

<system_status>
${context}
</system_status>

<recent_ideas>
${recentIdeas}
</recent_ideas>

Owner message:
${text.slice(0, 4000)}`;
      const result = await this.opencode.prompt(ocSession, prompt, { timeoutMs: 120_000 });
      await this.reply(chatId, result.text.slice(0, 3800));
    } catch (err) {
      await this.reply(chatId, `دستیار هوش مصنوعی الان در دسترس نیست: ${truncate((err as Error).message, 500)}\n\nاز /status، /research، /network، /ram یا /help استفاده کن.`);
    }
  }
}

function splitMessage(text: string, max: number): string[] {
  const clean = text.replace(/\u0000/g, '').trim();
  if (clean.length <= max) return [clean || '—'];
  const chunks: string[] = [];
  let remaining = clean;
  while (remaining.length > max) {
    let cut = remaining.lastIndexOf('\n', max);
    if (cut < max * 0.5) cut = remaining.lastIndexOf(' ', max);
    if (cut < max * 0.5) cut = max;
    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}
