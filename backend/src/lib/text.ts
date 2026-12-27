const FA_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const AR_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function normalizePersian(input: string): string {
  let out = input
    .replace(/[\u200c\u200d\u200e\u200f\u202a-\u202e]/g, ' ')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/ۀ/g, 'ه')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ی');
  for (let i = 0; i < 10; i++) {
    out = out.replaceAll(FA_DIGITS[i], String(i)).replaceAll(AR_DIGITS[i], String(i));
  }
  return out;
}

const STOPWORDS = new Set([
  'the', 'and', 'for', 'with', 'that', 'this', 'from', 'have', 'has', 'are', 'was', 'were', 'will', 'would',
  'there', 'their', 'about', 'into', 'your', 'you', 'our', 'but', 'not', 'can', 'could', 'should', 'any',
  'app', 'apps', 'application', 'applications', 'mobile', 'android', 'ios', 'best', 'good', 'new', 'use',
  'using', 'need', 'needs', 'want', 'wants', 'looking', 'find', 'someone', 'something', 'anyone', 'know',
  'please', 'help', 'like', 'just', 'get', 'got', 'make', 'made', 'one', 'all', 'how', 'what', 'why', 'when',
  'where', 'who', 'which', 'is', 'it', 'to', 'of', 'in', 'on', 'at', 'by', 'or', 'as', 'be', 'do', 'does',
  'و', 'در', 'به', 'از', 'که', 'این', 'آن', 'را', 'با', 'برای', 'یک', 'می', 'شود', 'شده', 'کرد', 'کند',
  'است', 'هست', 'بود', 'هم', 'یا', 'تا', 'بر', 'اما', 'اگر', 'چون', 'چه', 'کسی', 'چیزی', 'برنامه', 'اپلیکیشن',
  'اپلیکیشن', 'اپ', 'اندروید', 'گوشی', 'موبایل', 'بهترین', 'جدید', 'میخوام', 'می‌خوام', 'میخواهم', 'لطفا',
]);

export function tokenize(input: string): string[] {
  return normalizePersian(input)
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .map(t => t.trim())
    .filter(t => t.length > 2 && !STOPWORDS.has(t) && !/^\d+$/.test(t));
}

export function normalizeText(input: string): string {
  return tokenize(input).join(' ');
}

export function jaccard(a: string, b: string): number {
  const sa = new Set(tokenize(a));
  const sb = new Set(tokenize(b));
  if (!sa.size || !sb.size) return 0;
  let intersection = 0;
  for (const token of sa) if (sb.has(token)) intersection++;
  const union = sa.size + sb.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function cleanText(input: string): string {
  return normalizePersian(input).replace(/\s+/g, ' ').trim();
}

export function truncate(input: string, max: number): string {
  if (input.length <= max) return input;
  return input.slice(0, Math.max(0, max - 1)).trimEnd() + '…';
}

export function stripHtml(html: string): string {
  return cleanText(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#x27;|&#39;/gi, "'")
      .replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
      .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
      .replace(/&[a-z]+;/gi, ' '),
  );
}

export function escapeHtml(input: string): string {
  return input.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export interface InstallEstimate {
  display: string;
  value: number | null;
  kind: 'exact' | 'range' | 'at_least' | 'at_most' | 'unknown';
}

/** Parses store install displays while preserving the exact original text. */
export function parseInstallCount(raw: string): InstallEstimate {
  const display = cleanText(raw);
  const t = normalizePersian(display).toLowerCase();
  if (!t) return { display, value: null, kind: 'unknown' };
  const mult = t.includes('میلیون') || /\bm\b/.test(t) ? 1_000_000 : t.includes('هزار') || /\bk\b/.test(t) ? 1_000 : 1;
  const cleaned = t.replace(/,/g, '').replace(/\+/g, '');
  const range = cleaned.match(/(\d+(?:\.\d+)?)\s*(?:تا|-|–)\s*(\d+(?:\.\d+)?)/);
  if (range) {
    const a = Number(range[1]) * mult;
    const b = Number(range[2]) * mult;
    return { display, value: Number.isFinite(a) && Number.isFinite(b) ? Math.round((a + b) / 2) : null, kind: 'range' };
  }
  const num = cleaned.match(/(\d+(?:\.\d+)?)/);
  if (!num) return { display, value: null, kind: 'unknown' };
  const value = Math.round(Number(num[1]) * mult);
  if (t.includes('<') || t.includes('کمتر')) return { display, value, kind: 'at_most' };
  if (t.includes('+') || t.includes('بیشتر')) return { display, value, kind: 'at_least' };
  return { display, value, kind: 'exact' };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes)) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = Math.max(0, bytes);
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}
