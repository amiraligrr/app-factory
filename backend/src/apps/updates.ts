import type { NetworkManager } from '../network/manager.js';
import type { OpencodeClient } from '../opencode/client.js';
import type { ExportedApp } from '../build/exports.js';
import { logger } from '../lib/logger.js';

export interface StoreReview {
  author: string;
  rating: number | null;
  text: string;
  date: string;
}

export interface StoreReviewSource {
  url: string;
  store: string;
  rating: number | null;
  ratingCount: number | null;
  reviews: StoreReview[];
  warning: string | null;
}

function storeName(url: string): string {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    if (host.includes('myket')) return 'Myket / مایکت';
    if (host.includes('cafebazaar') || host.includes('bazaar')) return 'Cafe Bazaar / کافه‌بازار';
    if (host.includes('play.google')) return 'Google Play';
    return host;
  } catch { return 'store'; }
}

function collectReviewsFromJson(node: unknown, out: StoreReview[], depth = 0): void {
  if (!node || depth > 8 || out.length >= 60) return;
  if (Array.isArray(node)) {
    for (const item of node) collectReviewsFromJson(item, out, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  const body = obj.reviewBody || obj.description || obj.comment || obj.reviewText || obj.text;
  const isReview = obj['@type'] === 'Review' || (typeof body === 'string' && (obj.reviewRating || obj.rating || obj.author));
  if (isReview && typeof body === 'string') {
    const text = body.replace(/\s+/g, ' ').trim();
    if (text.length >= 8 && text.length <= 2500) {
      const authorObj = obj.author as { name?: string } | string | undefined;
      const ratingObj = obj.reviewRating as { ratingValue?: number | string } | number | undefined;
      const ratingRaw = typeof ratingObj === 'object' && ratingObj ? ratingObj.ratingValue : ratingObj;
      const rating = ratingRaw == null ? null : Number(ratingRaw);
      out.push({
        author: typeof authorObj === 'string' ? authorObj : (authorObj?.name || 'کاربر'),
        rating: Number.isFinite(rating) ? rating : null,
        text,
        date: String(obj.datePublished || obj.date || ''),
      });
    }
  }
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object') collectReviewsFromJson(value, out, depth + 1);
  }
}

function collectRating(node: unknown, out: { rating: number | null; count: number | null }, depth = 0): void {
  if (!node || depth > 8) return;
  if (Array.isArray(node)) { for (const item of node) collectRating(item, out, depth + 1); return; }
  if (typeof node !== 'object') return;
  const obj = node as Record<string, unknown>;
  if (obj.aggregateRating && typeof obj.aggregateRating === 'object') {
    const agg = obj.aggregateRating as Record<string, unknown>;
    const r = Number(agg.ratingValue);
    const c = Number(agg.reviewCount ?? agg.ratingCount);
    if (Number.isFinite(r)) out.rating = r;
    if (Number.isFinite(c)) out.count = c;
  }
  for (const value of Object.values(obj)) {
    if (value && typeof value === 'object') collectRating(value, out, depth + 1);
  }
}

function extractFromHtml(html: string): { reviews: StoreReview[]; rating: number | null; count: number | null } {
  const reviews: StoreReview[] = [];
  const meta = { rating: null as number | null, count: null as number | null };
  const jsonLdRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = jsonLdRegex.exec(html)) && reviews.length < 40) {
    try {
      const parsed: unknown = JSON.parse(match[1].trim());
      collectRating(parsed, meta);
      collectReviewsFromJson(parsed, reviews);
    } catch { /* malformed JSON-LD */ }
  }
  // Next.js / SPA embedded JSON: look for review-like keys inside JSON blobs.
  if (reviews.length < 10) {
    const bodyRegex = /"(?:reviewBody|reviewText|commentText|comment|body)"\s*:\s*"((?:[^"\\]|\\.){12,1200})"/g;
    let m: RegExpExecArray | null;
    while ((m = bodyRegex.exec(html)) && reviews.length < 30) {
      try {
        const text = JSON.parse(`"${m[1]}"`) as string;
        const clean = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
        if (clean.length < 12 || reviews.some(r => r.text === clean)) continue;
        // Prefer Persian or substantive English feedback; skip URLs/tokens.
        if (/^https?:\/\//.test(clean) || /(token|password|secret)/i.test(clean)) continue;
        reviews.push({ author: 'کاربر', rating: null, text: clean.slice(0, 1200), date: '' });
      } catch { /* ignore */ }
    }
  }
  return { reviews, rating: meta.rating, count: meta.count };
}

export async function fetchStoreReviews(network: NetworkManager, urls: string[]): Promise<StoreReviewSource[]> {
  const unique = Array.from(new Set(urls.map(url => url.trim()).filter(url => /^https?:\/\//i.test(url))));
  const results: StoreReviewSource[] = [];
  for (const url of unique.slice(0, 4)) {
    const store = storeName(url);
    try {
      const res = await network.fetchText(url, { timeoutMs: 25_000, maxBytes: 2_200_000, retries: 1, headers: { 'user-agent': 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/126 Mobile Safari/537.36', 'accept-language': 'fa-IR,fa;q=0.9,en;q=0.7' } });
      if (!res.ok) {
        results.push({ url, store, rating: null, ratingCount: null, reviews: [], warning: `دریافت صفحهٔ ${store} با خطای HTTP ${res.status} انجام نشد` });
        continue;
      }
      const extracted = extractFromHtml(res.text);
      results.push({
        url, store, rating: extracted.rating, ratingCount: extracted.count, reviews: extracted.reviews.slice(0, 30),
        warning: extracted.reviews.length ? null : 'در صفحهٔ عمومی نظرات قابل‌استخراجی پیدا نشد؛ می‌توانی متن نظرات را دستی هم وارد کنی.',
      });
    } catch (err) {
      logger.warn('store review fetch failed', { url, error: (err as Error).message });
      results.push({ url, store, rating: null, ratingCount: null, reviews: [], warning: `دریافت ${store} ممکن نشد: ${(err as Error).message.slice(0, 160)}` });
    }
  }
  return results;
}

export function reviewsToText(sources: StoreReviewSource[]): string {
  const lines: string[] = [];
  for (const source of sources) {
    lines.push(`### ${source.store} — ${source.url}`);
    if (source.rating != null || source.ratingCount != null) lines.push(`امتیاز: ${source.rating ?? 'نامشخص'} · تعداد نظرات: ${source.ratingCount ?? 'نامشخص'}`);
    if (source.warning) lines.push(`یادداشت: ${source.warning}`);
    for (const review of source.reviews.slice(0, 25)) {
      lines.push(`- [${review.rating ?? '?'}★] ${review.text}`);
    }
    lines.push('');
  }
  return lines.join('\n').trim();
}

export async function analyzeAppUpdate(opencode: OpencodeClient, app: ExportedApp, input: { instruction?: string; reviewsText?: string; storeSources?: StoreReviewSource[] }): Promise<string> {
  const session = await opencode.createSession({ title: `AppFactory Update Analysis · ${app.appName.slice(0, 42)}`, role: 'app_update_analyst' });
  const plan = app.plan as Record<string, unknown>;
  const reviewsText = [input.reviewsText || '', input.storeSources?.length ? reviewsToText(input.storeSources) : ''].filter(Boolean).join('\n\n').slice(0, 16_000);
  const prompt = `You are AppFactory's product improvement analyst. Produce a practical Persian update brief for an existing Android app.

APP: ${app.appName}
PACKAGE: ${app.packageName}
CURRENT VERSION: ${app.version}
TAGLINE: ${app.tagline || String(plan.tagline || '')}
FEATURES: ${JSON.stringify(plan.mvpFeatures || plan.coreFeatures || [])}
SCREENS: ${JSON.stringify(plan.screens || [])}
STORE LINKS: ${JSON.stringify(app.store || {})}

OWNER INSTRUCTION (may be empty):
${(input.instruction || '').slice(0, 4000) || '—'}

STORE REVIEWS / FEEDBACK (may be empty):
${reviewsText || '—'}

Rules:
- Write fluent Persian (Farsi). Do not invent reviews, ratings or store facts. If reviews are missing, build the plan from the owner instruction and the product's current feature set, and say what should be validated.
- Extract recurring pain points, bugs, missing basics and UX friction from the reviews; group duplicates; ignore spam/off-topic/abusive content.
- Keep the update scope achievable in one coding pass on the existing Kotlin/Compose app (3–5 high-impact improvements), while preserving ARION login/branding/intro, Lucky Glass theme, offline privacy and existing user data.
- No backend, no login system of our own, no new paid services. Keep data migration safe.
- Output Markdown with these exact sections:
## خلاصهٔ بازخورد کاربران
## مشکلات اصلی (اولویت‌بندی‌شده)
## تغییرات پیشنهادی برای نسخهٔ بعد (۳ تا ۵ مورد مشخص و قابل تست)
## مواردی که نباید تغییر کند
## معیارهای پذیرش نسخهٔ بعد
## پیام کوتاه به مالک
Keep it under 1100 words.`;
  const result = await opencode.prompt(session, prompt, { timeoutMs: 240_000 });
  return result.text.trim();
}
