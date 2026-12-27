import fs from 'node:fs';
import type { ConfigStore } from '../config/index.js';
import { logger } from '../lib/logger.js';

export interface MyketProduct {
  skuId: string;
  farsiTitle: string;
  price: number;
  isActive?: boolean;
}

export interface MyketProductSyncResult {
  packageName: string;
  created: string[];
  updated: string[];
  skipped: string[];
  products: Array<Record<string, unknown>>;
}

export interface MyketPublishInput {
  packageName: string;
  apkPath: string;
  title: string;
  releaseNotesFa?: string;
  releaseNotesEn?: string;
  isManualPublish?: boolean;
  reviewerMessage?: string;
}

export interface MyketPublishResult {
  packageName: string;
  bundle: unknown;
  unrestricted: boolean;
  commit: unknown;
}

function parseMap(raw: string): Record<string, string> {
  try {
    const parsed = JSON.parse(raw || '{}') as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed as Record<string, unknown>).filter(([, v]) => typeof v === 'string') as Array<[string, string]>);
  } catch { return {}; }
}

function validateProduct(product: MyketProduct): string | null {
  if (!product || typeof product !== 'object') return 'محصول نامعتبر است';
  if (!product.skuId || !/^[A-Za-z0-9._-]{1,100}$/.test(product.skuId)) return 'skuId نامعتبر است';
  if (!product.farsiTitle || product.farsiTitle.length > 150) return 'عنوان فارسی محصول الزامی و حداکثر ۱۵۰ کاراکتر است';
  if (!Number.isInteger(product.price) || product.price < 1000 || product.price > 2_000_000_000) return 'قیمت باید عدد صحیح بین ۱٬۰۰۰ تا ۲٬۰۰۰٬۰۰۰٬۰۰۰ ریال باشد';
  return null;
}

/**
 * Official Myket Developer Partner API connector.
 *
 * Release publishing, in-app product management and server-side purchase
 * validation use the app-specific X-Access-Token issued by the Myket Developer
 * Panel (tokens page). The token is confidential and stored AES-256-GCM
 * encrypted in AppFactory secrets; it never enters an APK or build workspace.
 *
 * Creating/reserving a brand-new app and reading its billing public key are
 * panel-UI operations not covered by the documented Partner API; the owner
 * enters the public key once in AppFactory/panel.
 */
export class MyketClient {
  constructor(private configStore: ConfigStore) {}

  private get baseUrl(): string {
    return (this.configStore.get().myket.baseUrl || 'https://developer.myket.ir').replace(/\/+$/, '');
  }

  private tokenMap(): Record<string, string> { return parseMap(this.configStore.getSecrets().myketAppTokens); }
  private keyMap(): Record<string, string> { return parseMap(this.configStore.getSecrets().myketBillingKeys); }

  tokenFor(packageName: string): string {
    return this.tokenMap()[packageName.toLowerCase()] || '';
  }

  billingKeyFor(packageName: string): string {
    return this.keyMap()[packageName.toLowerCase()] || '';
  }

  setAppCredentials(packageName: string, input: { accessToken?: string; billingPublicKey?: string }): { hasToken: boolean; hasBillingKey: boolean } {
    const pkg = packageName.trim().toLowerCase();
    const tokens = this.tokenMap();
    const keys = this.keyMap();
    if (typeof input.accessToken === 'string' && input.accessToken.trim()) tokens[pkg] = input.accessToken.trim();
    if (typeof input.billingPublicKey === 'string') {
      const key = input.billingPublicKey.replace(/\s+/g, ' ').trim();
      if (key) keys[pkg] = key; else delete keys[pkg];
    }
    this.configStore.update({}, { myketAppTokens: JSON.stringify(tokens), myketBillingKeys: JSON.stringify(keys) });
    return { hasToken: Boolean(tokens[pkg]), hasBillingKey: Boolean(keys[pkg]) };
  }

  status() {
    const tokens = this.tokenMap();
    const keys = this.keyMap();
    const packages = Array.from(new Set([...Object.keys(tokens), ...Object.keys(keys)])).sort();
    return {
      enabled: this.configStore.get().myket.enabled,
      baseUrl: this.baseUrl,
      panelUrl: 'https://developer.myket.ir',
      tokensUrl: 'https://developer.myket.ir/fa/tokens',
      configuredApps: packages.map(pkg => ({ packageName: pkg, hasToken: Boolean(tokens[pkg]), hasBillingKey: Boolean(keys[pkg]) })),
      hasPanelCredentials: Boolean(this.configStore.getSecrets().myketPanelUsername && this.configStore.getSecrets().myketPanelPassword),
      panelUsername: this.configStore.getSecrets().myketPanelUsername || '',
      apiCapabilities: ['publish-release', 'manage-products', 'purchase-verification', 'purchase-consume-support'],
      limitations: [
        'ساخت/رزرو اپ جدید و دریافت کلید عمومی پرداخت درون‌برنامه‌ای فقط از پنل توسعه‌دهندگان مایکت انجام می‌شود.',
        'ورود پنل ممکن است کد دو‌مرحله‌ای (OTP) بخواهد؛ برای خودکارسازی کامل مرورگر، نشست یا ورود مالک لازم است.',
      ],
    };
  }

  private async request<T>(packageName: string, path: string, init: RequestInit = {}): Promise<T> {
    const token = this.tokenFor(packageName);
    if (!token && this.configStore.get().myket.enabled) throw new Error('X-Access-Token مایکت برای این پکیج ثبت نشده است');
    const headers: Record<string, string> = {
      accept: 'application/json',
      ...(token ? { 'X-Access-Token': token } : {}),
      ...(init.headers as Record<string, string> | undefined),
    };
    const response = await fetch(`${this.baseUrl}${path}`, { ...init, headers, signal: AbortSignal.timeout(60_000) });
    const text = await response.text();
    let parsed: unknown = null;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = { raw: text.slice(0, 500) }; }
    if (!response.ok) {
      const err = parsed as { message?: string; messageCode?: string; error?: string; title?: string };
      throw new Error(`Myket ${init.method || 'GET'} ${path} failed (${response.status}): ${err?.message || err?.messageCode || err?.error || err?.title || text.slice(0, 240)}`);
    }
    return parsed as T;
  }

  setPanelCredentials(input: { username?: string; password?: string }): { hasPanelCredentials: boolean } {
    const secrets = this.configStore.getSecrets();
    const patch: { myketPanelUsername?: string; myketPanelPassword?: string } = {};
    if (typeof input.username === 'string') patch.myketPanelUsername = input.username.trim();
    if (typeof input.password === 'string') patch.myketPanelPassword = input.password;
    this.configStore.update({}, patch);
    const s = this.configStore.getSecrets();
    return { hasPanelCredentials: Boolean(secrets.myketPanelUsername && s.myketPanelPassword) || Boolean(patch.myketPanelUsername && patch.myketPanelPassword) };
  }

  async listProducts(packageName: string): Promise<Array<Record<string, unknown>>> {
    const data = await this.request<{ skus?: Array<Record<string, unknown>>; items?: Array<Record<string, unknown>> }>(packageName, `/api/partners/applications/${encodeURIComponent(packageName)}/products?limit=1000&offset=0`);
    return Array.isArray(data) ? data : (data.skus || data.items || []);
  }

  async syncProducts(packageName: string, products: MyketProduct[]): Promise<MyketProductSyncResult> {
    const invalid = products.map(product => ({ product, error: validateProduct(product) })).filter(item => item.error);
    if (invalid.length) throw new Error(`محصول نامعتبر: ${invalid[0].product?.skuId || '?'} — ${invalid[0].error}`);
    const unique = new Set<string>();
    for (const product of products) {
      const lower = product.skuId.toLowerCase();
      if (unique.has(lower)) throw new Error(`SKU تکراری در درخواست: ${product.skuId}`);
      unique.add(lower);
    }
    const existing = await this.listProducts(packageName);
    const bySku = new Map(existing.map(item => [String(item.skuId ?? item.sku ?? '').toLowerCase(), item]));
    const toCreate: MyketProduct[] = [];
    const toUpdate: Array<{ skuId: string; body: Record<string, unknown>; key: string }> = [];
    const skipped: string[] = [];
    for (const product of products) {
      const previous = bySku.get(product.skuId.toLowerCase());
      if (!previous) { toCreate.push(product); continue; }
      const currentTitle = String(previous.farsiTitle ?? previous.title ?? '');
      const currentPrice = Number(previous.price ?? 0);
      const currentActive = previous.isActive ?? previous.active;
      if (currentTitle === product.farsiTitle && currentPrice === product.price && (product.isActive === undefined || Boolean(currentActive) === product.isActive)) {
        skipped.push(product.skuId);
        continue;
      }
      toUpdate.push({
        skuId: String(previous.skuId ?? previous.sku ?? product.skuId),
        key: product.skuId,
        body: {
          farsiTitle: product.farsiTitle,
          price: product.price,
          ...(product.isActive === undefined ? {} : { isActive: product.isActive }),
        },
      });
    }
    if (toCreate.length) {
      // Batch create expects a direct JSON array, 1-200 per request.
      for (let i = 0; i < toCreate.length; i += 200) {
        const chunk = toCreate.slice(i, i + 200).map(item => ({ skuId: item.skuId, farsiTitle: item.farsiTitle, price: item.price, ...(item.isActive === undefined ? {} : { isActive: item.isActive }) }));
        await this.request(packageName, `/api/partners/applications/${encodeURIComponent(packageName)}/products/batch`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(chunk),
        });
      }
    }
    for (const update of toUpdate) {
      await this.request(packageName, `/api/partners/applications/${encodeURIComponent(packageName)}/products/${encodeURIComponent(update.skuId)}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(update.body),
      });
    }
    const after = await this.listProducts(packageName).catch(() => existing);
    return {
      packageName,
      created: toCreate.map(item => item.skuId),
      updated: toUpdate.map(item => item.key),
      skipped,
      products: after,
    };
  }

  async publishRelease(input: MyketPublishInput): Promise<MyketPublishResult> {
    const pkg = input.packageName;
    if (!fs.existsSync(input.apkPath)) throw new Error('فایل APK پیدا نشد');
    const base = `/api/partners/applications/${encodeURIComponent(pkg)}/release-bundle`;
    const stagedRolloutPercent = 100;
    const translationInfos: Array<{ description: string; language: string }> = [];
    if (input.releaseNotesEn) translationInfos.push({ description: input.releaseNotesEn, language: 'en' });
    if (input.releaseNotesFa) translationInfos.push({ description: input.releaseNotesFa, language: 'fa' });
    const bundle = await this.request<unknown>(pkg, base, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: input.title, stagedRolloutPercent, ...(translationInfos.length ? { translationInfos } : {}) }),
    });
    const buffer = fs.readFileSync(input.apkPath);
    const upload = async (fieldName: string) => {
      const form = new FormData();
      form.append(fieldName, new Blob([buffer], { type: 'application/vnd.android.package-archive' }), 'app-release.apk');
      return this.request<unknown>(pkg, `${base}/upload`, { method: 'PUT', body: form });
    };
    let uploaded: unknown;
    try {
      uploaded = await upload('');
    } catch (firstError) {
      // Some gateways reject an empty multipart field name; retry with the conventional "file" field.
      uploaded = await upload('file').catch(() => { throw firstError; });
    }
    const commit = await this.request<unknown>(pkg, `${base}/commit`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ isManualPublish: Boolean(input.isManualPublish), ...(input.reviewerMessage ? { message: input.reviewerMessage } : {}) }),
    });
    logger.info('Myket release submitted', { packageName: pkg, manual: Boolean(input.isManualPublish) });
    return { packageName: pkg, bundle, unrestricted: true, commit };
  }

  async verifyPurchase(packageName: string, skuId: string, tokenId: string): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>(packageName, `/api/partners/applications/${encodeURIComponent(packageName)}/purchases/products/${encodeURIComponent(skuId)}/verify`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ tokenId }),
    });
  }

  async consumePurchase(packageName: string, skuId: string, token: string): Promise<Record<string, unknown>> {
    return this.request<Record<string, unknown>>(packageName, `/api/partners/applications/${encodeURIComponent(packageName)}/purchases/products/${encodeURIComponent(skuId)}/tokens/${encodeURIComponent(token)}/consume`, { method: 'PUT' });
  }
}
