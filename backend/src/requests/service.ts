import fs from 'node:fs';
import path from 'node:path';
import type { ConfigStore } from '../config/index.js';
import { paths } from '../config/index.js';
import { audit } from '../db/research.js';
import { bus } from '../lib/bus.js';
import { logger } from '../lib/logger.js';

export interface RequestField {
  key: string;
  label: string;
  type: 'text' | 'password' | 'textarea' | 'url';
  required: boolean;
  placeholder?: string;
}

export type RequestProvider = 'tapsell' | 'myket_billing' | 'custom_api' | 'arion' | 'store';

export interface SecretRequest {
  id: string;
  createdAt: number;
  updatedAt: number;
  provider: RequestProvider;
  title: string;
  reason: string;
  appName: string;
  packageName: string;
  buildId?: string;
  status: 'pending' | 'answered' | 'skipped';
  fields: RequestField[];
  preview?: Record<string, string>;
  answeredAt?: number;
  answerNote?: string;
}

interface RequestsFile {
  version: number;
  requests: SecretRequest[];
}

const FILE = () => path.join(paths.dataDir, 'requests.json');

function readFile(): RequestsFile {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE(), 'utf8')) as Partial<RequestsFile>;
    return { version: 1, requests: Array.isArray(raw.requests) ? raw.requests as SecretRequest[] : [] };
  } catch { return { version: 1, requests: [] }; }
}

function writeFile(data: RequestsFile): void {
  fs.mkdirSync(paths.dataDir, { recursive: true, mode: 0o700 });
  const tmp = `${FILE()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, FILE());
}

function secretMap(configStore: ConfigStore): Record<string, Record<string, string>> {
  try {
    const parsed = JSON.parse(configStore.getSecrets().providerSecrets || '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, v]) => v && typeof v === 'object') as Array<[string, Record<string, string>]>);
  } catch { return {}; }
}

function providerTemplates(provider: RequestProvider, appName: string, packageName: string, reason: string): { title: string; reason: string; fields: RequestField[] } {
  if (provider === 'tapsell') {
    return {
      title: `کلیدهای تبلیغات تپسل برای «${appName}»`,
      reason: reason || 'این اپ تبلیغات دارد؛ برای نمایش تبلیغات به شناسه‌های تپسل نیاز است. می‌توانی پنل تپسل را دستی پر کنی یا اطلاعات ورود را بدهی تا عامل خودکار اپ و زون‌ها را بسازد.',
      fields: [
        { key: 'appKey', label: 'Tapsell App Key (شناسهٔ اپ در تپسل)', type: 'text', required: false, placeholder: 'مثلاً xxxxxxxx-xxxx...' },
        { key: 'bannerZoneId', label: 'شناسهٔ زون بنر', type: 'text', required: false },
        { key: 'nativeZoneId', label: 'شناسهٔ زون بنری/نیتیو', type: 'text', required: false },
        { key: 'rewardedZoneId', label: 'شناسهٔ زون ویدیوی جایزه‌دار', type: 'text', required: false },
        { key: 'panelUsername', label: 'ایمیل/نام کاربری پنل تپسل (اختیاری، برای ساخت خودکار)', type: 'text', required: false },
        { key: 'panelPassword', label: 'رمز پنل تپسل (اختیاری، رمزنگاری‌شده)', type: 'password', required: false },
      ],
    };
  }
  if (provider === 'myket_billing') {
    return {
      title: `اطلاعات خرید درون‌برنامه‌ای مایکت برای «${appName}»`,
      reason: reason || 'این اپ خرید درون‌برنامه‌ای/اشتراک دارد؛ برای فعال‌سازی پرداخت مایکت به توکن دسترسی، کلید عمومی RSA و محصولات نیاز است.',
      fields: [
        { key: 'accessToken', label: 'X-Access-Token مایکت (اختیاری؛ عامل انتشار می‌تواند از پنل بگیرد)', type: 'password', required: false },
        { key: 'billingPublicKey', label: 'کلید عمومی RSA پرداخت (از پنل مایکت)', type: 'textarea', required: false },
        { key: 'productsJson', label: 'محصولات (JSON؛ هر آیتم skuId، farsiTitle، price به ریال)', type: 'textarea', required: false, placeholder: '[{"skuId":"premium_unlock","farsiTitle":"نسخهٔ کامل","price":50000}]' },
        { key: 'panelUsername', label: 'ایمیل پنل مایکت برای ساخت خودکار (اختیاری)', type: 'text', required: false },
        { key: 'panelPassword', label: 'رمز پنل مایکت (اختیاری)', type: 'password', required: false },
      ],
    };
  }
  return {
    title: `اطلاعات سرویس بیرونی برای «${appName}»`,
    reason: reason || 'اپ به یک کلید/سرویس بیرونی نیاز دارد؛ اطلاعات را اینجا وارد کن تا در ساخت/به‌روزرسانی بعدی اعمال شود.',
    fields: [
      { key: 'apiKey', label: 'API Key / توکن', type: 'password', required: false },
      { key: 'endpoint', label: 'آدرس سرویس (اختیاری)', type: 'url', required: false },
      { key: 'notes', label: 'توضیح یا اطلاعات تکمیلی', type: 'textarea', required: false },
    ],
  };
}

/**
 * "Credentials needed" queue + owner questionnaire. When the planner detects
 * ads / IAP / an external API that needs owner keys, the app is queued here.
 * Answers are stored encrypted in ConfigStore.providerSecrets, never in logs.
 */
export class SecretRequestsService {
  constructor(private configStore: ConfigStore) {}

  list(filter: { status?: string; packageName?: string } = {}): SecretRequest[] {
    const items = readFile().requests;
    return items.filter(item =>
      (!filter.status || item.status === filter.status) &&
      (!filter.packageName || item.packageName === filter.packageName),
    ).sort((a, b) => b.createdAt - a.createdAt);
  }

  status() {
    const all = readFile().requests;
    return {
      total: all.length,
      pending: all.filter(item => item.status === 'pending').length,
      answered: all.filter(item => item.status === 'answered').length,
      skipped: all.filter(item => item.status === 'skipped').length,
    };
  }

  find(id: string): SecretRequest | null {
    return readFile().requests.find(item => item.id === id) || null;
  }

  ensure(input: {
    provider: RequestProvider;
    appName: string;
    packageName: string;
    buildId?: string;
    reason?: string;
    title?: string;
    fields?: RequestField[];
  }): SecretRequest {
    const data = readFile();
    const existing = data.requests.find(item => item.packageName === input.packageName && item.provider === input.provider && item.status !== 'skipped');
    if (existing) return existing;
    const template = providerTemplates(input.provider, input.appName, input.packageName, input.reason || '');
    const request: SecretRequest = {
      id: `req_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      provider: input.provider,
      title: input.title || template.title,
      reason: input.reason || template.reason,
      appName: input.appName,
      packageName: input.packageName,
      buildId: input.buildId,
      status: 'pending',
      fields: input.fields || template.fields,
    };
    data.requests.unshift(request);
    writeFile(data);
    audit('requests', 'request.created', `${request.provider} · ${input.appName} (${input.packageName})`);
    bus.emit('requests:changed', this.status());
    logger.info('secret request queued', { id: request.id, provider: request.provider, packageName: input.packageName });
    return request;
  }

  private storeAnswers(packageName: string, provider: string, answers: Record<string, string>): Record<string, string> {
    const map = secretMap(this.configStore);
    const key = `${packageName.toLowerCase()}:${provider}`;
    map[key] = { ...(map[key] || {}), ...answers };
    this.configStore.update({}, { providerSecrets: JSON.stringify(map) });
    return map[key];
  }

  getAnswers(packageName: string, provider: string): Record<string, string> {
    const map = secretMap(this.configStore);
    return map[`${packageName.toLowerCase()}:${provider}`] || {};
  }

  answer(id: string, rawAnswers: Record<string, unknown>, note = ''): SecretRequest {
    const data = readFile();
    const request = data.requests.find(item => item.id === id);
    if (!request) throw new Error('درخواست پیدا نشد');
    const answers: Record<string, string> = {};
    const preview: Record<string, string> = {};
    for (const field of request.fields) {
      const value = rawAnswers[field.key];
      if (value === undefined || value === null) continue;
      const text = String(value).trim();
      if (!text) continue;
      if (field.type === 'password' || /key|token|password|secret/i.test(field.key)) {
        answers[field.key] = text;
        preview[field.key] = `••••${text.slice(-4)}`;
      } else {
        answers[field.key] = text;
        preview[field.key] = text.length > 120 ? `${text.slice(0, 117)}…` : text;
      }
    }
    const requiredMissing = request.fields.filter(field => field.required && !answers[field.key]);
    if (requiredMissing.length) throw new Error(`این فیلدها الزامی‌اند: ${requiredMissing.map(f => f.label).join('، ')}`);
    this.storeAnswers(request.packageName, request.provider, answers);
    request.status = 'answered';
    request.preview = preview;
    request.answeredAt = Date.now();
    request.updatedAt = Date.now();
    request.answerNote = String(note || '').slice(0, 500);
    writeFile(data);
    audit('requests', 'request.answered', `${request.provider} · ${request.packageName}`);
    bus.emit('requests:changed', this.status());
    return request;
  }

  skip(id: string): SecretRequest {
    const data = readFile();
    const request = data.requests.find(item => item.id === id);
    if (!request) throw new Error('درخواست پیدا نشد');
    request.status = 'skipped';
    request.updatedAt = Date.now();
    writeFile(data);
    audit('requests', 'request.skipped', `${request.provider} · ${request.packageName}`);
    bus.emit('requests:changed', this.status());
    return request;
  }

  /** Queue only requests that truly need owner-supplied external API credentials.
   *  Myket billing/IAP (public key + SKUs) and ARION ads are handled fully automatically
   *  by the publish agent, so apps are NOT queued for those anymore. */
  ensureForPlan(plan: Record<string, unknown>, appName: string, packageName: string, buildId?: string): SecretRequest[] {
    const text = [
      appName, packageName,
      ...Object.values(plan).filter(value => typeof value === 'string') as string[],
      ...(Array.isArray(plan.mvpFeatures) ? plan.mvpFeatures.map(String) : []),
      ...(Array.isArray(plan.coreFeatures) ? plan.coreFeatures.map(String) : []),
    ].join(' ').replace(/ARION|آریون|OpenStreetMap|osmdroid|ARIONBrandingView|Myket|مایکت|Tapsell|تپسل/gi, ' ');
    const explicitExternal = /(openweather|weather\s*api|کلید\s*API|API\s*key|api[_-]?key|پنل پیامک|sms\s*panel|external\s*api|سرویس بیرونی|توکن سرویس)/i.test(text);
    if (!explicitExternal) return [];
    const existing = this.list({ packageName });
    if (existing.some(item => item.provider === 'custom_api' && item.status !== 'skipped')) return [];
    const req = this.ensure({ provider: 'custom_api', appName, packageName, buildId, reason: 'اپ به یک سرویس/کلید بیرونی اشاره دارد؛ مشخصات و کلید را وارد کن.' });
    return req.status === 'pending' ? [req] : [];
  }
}
