import type { NetworkManager } from '../network/manager.js';
import type { BrowserManager } from './browser.js';
import { cleanText, normalizePersian, stripHtml, truncate } from '../lib/text.js';
import { logger } from '../lib/logger.js';

export interface EvidenceSourceDraft {
  url: string;
  title: string;
  sourceType: string;
  publishedAt: string;
  excerpt: string;
  status: 'ok' | 'blocked' | 'empty' | 'error';
  httpStatus: number | null;
  meta: Record<string, unknown>;
}

export interface SearchOutcome {
  keyword: string;
  searchUrl: string;
  sources: EvidenceSourceDraft[];
  warnings: string[];
  observedCount: number;
}

export interface StoreSearchOutcome extends SearchOutcome {
  packages: string[];
}

export interface CompetitorDraft {
  store: 'myket' | 'cafebazaar' | 'google_play';
  appId: string;
  name: string;
  developer: string;
  url: string;
  installsText: string;
  rating: number | null;
  reviewsText: string;
  updatedText: string;
  description: string;
  screenshots: string[];
  meta: Record<string, unknown>;
  source: EvidenceSourceDraft;
}

export interface StoreAppOutcome {
  competitor: CompetitorDraft | null;
  warning: string | null;
}


const APP_TERMS = /\b(apps?|applications?|software|tools?|platform|extension|website|android|ios|apk|mobile)\b|اپلیکیشن|برنامه|نرم[‌ ]?افزار|ابزار|اندروید|گوشی|سایت/iu;
const COMPLAINT_TERMS = /wish|is there|looking for|need an?|alternative|missing|doesn'?t exist|does not exist|recommend|anyone know|hate|frustrat|annoy|why (is|does)|no app|apk|اپلیکیشن|برنامه|ابزار|دنبال|نیاز|پیدا|جایگزین|نداریم|کاش/iu;

function relevant(text: string, requireComplaint = false): boolean {
  if (!text || text.length < 20) return false;
  if (!APP_TERMS.test(text)) return false;
  if (requireComplaint && !COMPLAINT_TERMS.test(text)) return false;
  return true;
}

function unquote(query: string): string {
  return query.replace(/["“”]/g, '').replace(/\s+/g, ' ').trim();
}

function decodeEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&nbsp;/g, ' ');
}

function metaContent(html: string, name: string): string {
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'][^>]+content=["']([^"']*)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+(?:property|name)=["']${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`, 'i'),
  ];
  for (const pattern of patterns) {
    const m = html.match(pattern);
    if (m) return decodeEntities(m[1]);
  }
  return '';
}

function jsonLdObjects(html: string): unknown[] {
  const out: unknown[] = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = re.exec(html))) {
    try {
      const parsed = JSON.parse(decodeEntities(match[1]));
      if (Array.isArray(parsed)) out.push(...parsed);
      else out.push(parsed);
    } catch { /* ignore malformed ld+json */ }
  }
  return out;
}

function softwareApplicationJsonLd(html: string): Record<string, unknown> | null {
  const objects = jsonLdObjects(html);
  for (const obj of objects) {
    if (obj && typeof obj === 'object' && (obj as Record<string, unknown>)['@type'] === 'SoftwareApplication') {
      return obj as Record<string, unknown>;
    }
  }
  return null;
}

function toNumber(raw: string | number | null | undefined): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : null;
  const normalized = normalizePersian(String(raw)).replace(/,/g, '');
  const m = normalized.match(/(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
}

function decodeBingUrl(href: string): string {
  try {
    const url = new URL(decodeEntities(href), 'https://www.bing.com');
    if (url.hostname.endsWith('bing.com') && url.pathname.startsWith('/ck/a')) {
      const u = url.searchParams.get('u');
      if (u && u.startsWith('a1')) {
        const b64 = u.slice(2).replace(/-/g, '+').replace(/_/g, '/');
        const padded = b64 + '='.repeat((4 - b64.length % 4) % 4);
        const decoded = Buffer.from(padded, 'base64').toString('utf8');
        if (/^https?:\/\//.test(decoded)) return decoded;
      }
    }
    return url.toString();
  } catch { return href; }
}

function looksBlocked(html: string, title = ''): boolean {
  const sample = `${title}\n${html.slice(0, 6000)}`.toLowerCase();
  return /unusual traffic|are you a robot|captcha|verify you are human|access denied|cloudflare|just a moment|bots use duckduckgo|anubis/.test(sample);
}

function statusFromHttp(status: number): EvidenceSourceDraft['status'] {
  return status >= 200 && status < 300 ? 'ok' : status === 403 || status === 429 ? 'blocked' : 'error';
}

export class ResearchSources {
  constructor(private network: NetworkManager, private browser: BrowserManager | null = null) {}

  private async http(url: string, opts: { timeoutMs?: number; maxBytes?: number; headers?: Record<string, string> } = {}) {
    return this.network.fetchText(url, { timeoutMs: opts.timeoutMs ?? 25_000, maxBytes: opts.maxBytes ?? 1_500_000, retries: 1, headers: opts.headers });
  }

  async hackerNews(keyword: string, perPage = 8): Promise<SearchOutcome> {
    const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(keyword)}&tags=comment&hitsPerPage=${perPage}`;
    const warnings: string[] = [];
    try {
      const { data } = await this.network.fetchJson<{ hits?: Array<Record<string, unknown>> }>(url, { timeoutMs: 20_000, retries: 1, maxBytes: 1_000_000 });
      const hits = data.hits || [];
      const sources: EvidenceSourceDraft[] = [];
      for (const hit of hits) {
        const comment = stripHtml(String(hit.comment_text || ''));
        if (comment.length < 40 || !relevant(`${hit.story_title || ''} ${comment}`, true)) continue;
        const objectId = String(hit.objectID || '');
        const itemUrl = `https://news.ycombinator.com/item?id=${objectId}`;
        sources.push({
          url: itemUrl,
          title: truncate(cleanText(String(hit.story_title || hit.title || 'Hacker News discussion')), 180),
          sourceType: 'hacker_news',
          publishedAt: String(hit.created_at || ''),
          excerpt: truncate(comment, 1600),
          status: 'ok',
          httpStatus: 200,
          meta: { query: keyword, author: hit.author, storyUrl: hit.story_url || '' },
        });
      }
      if (!sources.length) warnings.push(`Hacker News returned no usable comments for "${keyword}"`);
      return { keyword, searchUrl: url, sources, warnings, observedCount: hits.length };
    } catch (err) {
      if ((err as Error).message.includes('Proxy request failed')) throw err;
      warnings.push(`Hacker News failed: ${(err as Error).message}`);
      return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
    }
  }

  async stackExchange(keyword: string, perPage = 8): Promise<SearchOutcome> {
    const url = `https://api.stackexchange.com/2.3/search/advanced?order=desc&sort=relevance&q=${encodeURIComponent(unquote(keyword))}&site=softwarerecs&filter=withbody&pagesize=${perPage}`;
    const warnings: string[] = [];
    try {
      const { data } = await this.network.fetchJson<{ items?: Array<Record<string, unknown>> }>(url, { timeoutMs: 20_000, retries: 1, maxBytes: 2_000_000 });
      const sources: EvidenceSourceDraft[] = [];
      for (const item of data.items || []) {
        const body = stripHtml(String(item.body || ''));
        const itemUrl = String(item.link || item.share_link || '');
        if (!itemUrl || !relevant(`${item.title || ''} ${body}`, true)) continue;
        sources.push({
          url: itemUrl,
          title: truncate(cleanText(String(item.title || 'Software Recommendations question')), 200),
          sourceType: 'stack_exchange',
          publishedAt: item.creation_date ? new Date(Number(item.creation_date) * 1000).toISOString() : '',
          excerpt: truncate(body, 1600),
          status: 'ok',
          httpStatus: 200,
          meta: { query: keyword, tags: item.tags, score: item.score, answers: item.answer_count },
        });
      }
      if (!sources.length) warnings.push(`Stack Exchange (softwarerecs) returned no questions for "${keyword}"`);
      return { keyword, searchUrl: url, sources, warnings, observedCount: sources.length };
    } catch (err) {
      if ((err as Error).message.includes('Proxy request failed')) throw err;
      warnings.push(`Stack Exchange failed: ${(err as Error).message}`);
      return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
    }
  }

  async githubIssues(keyword: string, perPage = 5): Promise<SearchOutcome> {
    const url = `https://api.github.com/search/issues?q=${encodeURIComponent(`${unquote(keyword)} in:body`)}&per_page=${perPage}&sort=created&order=desc`;
    const warnings: string[] = [];
    try {
      const res = await this.http(url, { headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' }, timeoutMs: 25_000, maxBytes: 2_000_000 });
      const data = JSON.parse(res.text) as { items?: Array<Record<string, unknown>>; message?: string };
      if (data.message) warnings.push(`GitHub API: ${data.message}`);
      const sources: EvidenceSourceDraft[] = [];
      for (const item of data.items || []) {
        const body = stripHtml(String(item.body || ''));
        if (body.length < 40 || /seed audit|auto-generated|monthly seed/i.test(String(item.title || '')) || !relevant(`${item.title || ''} ${body}`, true)) continue;
        sources.push({
          url: String(item.html_url || ''),
          title: truncate(cleanText(String(item.title || 'GitHub issue')), 200),
          sourceType: 'github_issue',
          publishedAt: String(item.created_at || ''),
          excerpt: truncate(body, 1600),
          status: 'ok',
          httpStatus: 200,
          meta: { query: keyword, state: item.state, repo: (item.repository_url as string) || '' },
        });
      }
      if (!sources.length && !data.message) warnings.push(`GitHub returned no issues for "${keyword}"`);
      return { keyword, searchUrl: url, sources, warnings, observedCount: sources.length };
    } catch (err) {
      if ((err as Error).message.includes('Proxy request failed')) throw err;
      warnings.push(`GitHub search failed: ${(err as Error).message}`);
      return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
    }
  }

  async bing(keyword: string, lang: 'en' | 'fa' = 'en'): Promise<SearchOutcome> {
    const url = `https://www.bing.com/search?q=${encodeURIComponent(unquote(keyword))}&setlang=${lang}&cc=${lang === 'fa' ? 'ir' : 'us'}`;
    const warnings: string[] = [];
    try {
      const res = await this.http(url, { timeoutMs: 25_000, maxBytes: 2_500_000 });
      if (!res.ok) {
        warnings.push(`Bing returned HTTP ${res.status}`);
        return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
      }
      if (looksBlocked(res.text)) {
        warnings.push('Bing served a bot challenge or access-denied page');
        return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
      }
      const blocks = res.text.split(/<li class="b_algo"/i).slice(1, 9);
      const sources: EvidenceSourceDraft[] = [];
      for (const block of blocks) {
        const linkMatch = block.match(/<h2[^>]*>[\s\S]*?<a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
        if (!linkMatch) continue;
        const href = decodeBingUrl(linkMatch[1]);
        if (!/^https?:\/\//.test(href)) continue;
        if (/bing\.com|microsoft\.com\/en-us\/edge|go\.microsoft\.com/.test(href)) continue;
        const title = cleanText(stripHtml(linkMatch[2]));
        const snippetMatch = block.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
        const snippet = snippetMatch ? cleanText(stripHtml(snippetMatch[1])) : '';
        if (!title || !relevant(`${title} ${snippet}`, false)) continue;
        sources.push({
          url: href,
          title: truncate(title, 200),
          sourceType: 'bing_search',
          publishedAt: '',
          excerpt: truncate(snippet || `Search result for “${keyword}”`, 1200),
          status: 'ok',
          httpStatus: 200,
          meta: { query: keyword, searchEngine: 'bing', language: lang },
        });
      }
      if (!sources.length) warnings.push(`Bing returned no parseable results for "${keyword}"`);
      return { keyword, searchUrl: url, sources, warnings, observedCount: sources.length };
    } catch (err) {
      const message = (err as Error).message;
      if (message.includes('Proxy request failed')) throw err;
      warnings.push(`Bing failed: ${message}`);
      return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
    }
  }

  /** Google web search over the configured proxy (HTML result links, best effort). */
  async googleHttp(keyword: string, lang: 'en' | 'fa' = 'en'): Promise<SearchOutcome> {
    const url = `https://www.google.com/search?q=${encodeURIComponent(unquote(keyword))}&hl=${lang}&num=10&pws=0`;
    const warnings: string[] = [];
    try {
      const res = await this.http(url, {
        timeoutMs: 22_000,
        maxBytes: 2_500_000,
        headers: { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36', 'accept-language': lang === 'fa' ? 'fa-IR,fa;q=0.9,en;q=0.6' : 'en-US,en;q=0.9' },
      });
      if (!res.ok) {
        warnings.push(`Google returned HTTP ${res.status}`);
        return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
      }
      if (looksBlocked(res.text, 'google') || /\/sorry\/|unusual traffic/i.test(res.text.slice(0, 6000))) {
        warnings.push('Google served a bot challenge over HTTP (no results collected)');
        return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
      }
      const seen = new Set<string>();
      const sources: EvidenceSourceDraft[] = [];
      const patterns = [
        /<a[^>]+href="\/url\?q=(https?:\/\/[^&"]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi,
        /<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi,
      ];
      for (const re of patterns) {
        let match: RegExpExecArray | null;
        while ((match = re.exec(res.text)) && sources.length < 8) {
          const href = decodeEntities(match[1]);
          let host = '';
          try { host = new URL(href).hostname; } catch { continue; }
          if (!host || /(^|\.)google\.|gstatic\.|googleusercontent\.|youtube\.com\/redirect/.test(host) || seen.has(href)) continue;
          if (/google\.com\/(search|preferences|setprefs|url|intl)|accounts\.google\./.test(href)) continue;
          const title = cleanText(stripHtml(match[2]));
          if (title.length < 6 || !relevant(`${title} ${keyword}`)) continue;
          seen.add(href);
          sources.push({
            url: href.split('#')[0],
            title: truncate(title, 200),
            sourceType: 'google_search',
            publishedAt: '',
            excerpt: truncate(`Google search result for “${keyword}”`, 400),
            status: 'ok',
            httpStatus: 200,
            meta: { query: keyword, searchEngine: 'google', via: 'http', language: lang },
          });
        }
        if (sources.length) break;
      }
      if (!sources.length) warnings.push(`Google returned no parseable results for "${keyword}"`);
      return { keyword, searchUrl: url, sources, warnings, observedCount: sources.length };
    } catch (err) {
      const message = (err as Error).message;
      if (message.includes('Proxy request failed')) throw err;
      warnings.push(`Google HTTP search failed: ${message}`);
      return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
    }
  }

  /** Reddit search via the public JSON endpoint (no browser required). */
  async redditJson(keyword: string): Promise<SearchOutcome> {
    const url = `https://www.reddit.com/search.json?q=${encodeURIComponent(unquote(keyword))}&sort=relevance&t=year&limit=10&raw_json=1`;
    const warnings: string[] = [];
    try {
      const res = await this.http(url, { timeoutMs: 22_000, maxBytes: 1_800_000, headers: { 'user-agent': 'AppFactoryResearch/1.0 (mobile app research)' } });
      if (!res.ok) {
        warnings.push(`Reddit JSON returned HTTP ${res.status}`);
        return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
      }
      let data: { data?: { children?: Array<{ data?: Record<string, unknown> }> } } = {};
      try { data = JSON.parse(res.text) as typeof data; } catch {
        warnings.push('Reddit JSON returned a blocked or non-JSON page');
        return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
      }
      const sources: EvidenceSourceDraft[] = [];
      const seen = new Set<string>();
      for (const child of data.data?.children || []) {
        const post = child.data || {};
        const title = cleanText(String(post.title || ''));
        const body = cleanText(String(post.selftext || ''));
        const permalink = String(post.permalink || '');
        if (!title || !permalink || seen.has(permalink)) continue;
        if (!relevant(`${title} ${body} ${keyword}`, false)) continue;
        if (!APP_TERMS.test(`${title} ${body}`) && !COMPLAINT_TERMS.test(`${title} ${body}`)) continue;
        const href = `https://www.reddit.com${permalink}`;
        seen.add(permalink);
        sources.push({
          url: href,
          title: truncate(title, 200),
          sourceType: 'reddit',
          publishedAt: post.created_utc ? new Date(Number(post.created_utc) * 1000).toISOString() : '',
          excerpt: truncate(body || `Reddit discussion: ${title}`, 1200),
          status: 'ok',
          httpStatus: 200,
          meta: { query: keyword, subreddit: post.subreddit || '', score: post.score ?? null, via: 'json' },
        });
        if (sources.length >= 7) break;
      }
      if (!sources.length) warnings.push(`Reddit returned no relevant discussions for "${keyword}"`);
      return { keyword, searchUrl: url, sources, warnings, observedCount: sources.length };
    } catch (err) {
      const message = (err as Error).message;
      if (message.includes('Proxy request failed')) throw err;
      warnings.push(`Reddit JSON search failed: ${message}`);
      return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
    }
  }

  async duckDuckGo(keyword: string): Promise<SearchOutcome> {
    const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(keyword)}`;
    const warnings: string[] = [];
    try {
      const res = await this.http(url, { timeoutMs: 20_000 });
      if (looksBlocked(res.text, 'DuckDuckGo')) {
        warnings.push('DuckDuckGo served a bot challenge (no results collected)');
        return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
      }
      const sources: EvidenceSourceDraft[] = [];
      const re = /<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = re.exec(res.text)) && sources.length < 8) {
        const href = decodeEntities(match[1]);
        const ddgTitle = cleanText(stripHtml(match[2]));
        if (!/^https?:\/\//.test(href) || !relevant(`${ddgTitle} ${keyword}`)) continue;
        sources.push({
          url: href,
          title: truncate(cleanText(stripHtml(match[2])), 200),
          sourceType: 'duckduckgo_search',
          publishedAt: '',
          excerpt: `DuckDuckGo result for “${keyword}”`,
          status: 'ok',
          httpStatus: 200,
          meta: { query: keyword, searchEngine: 'duckduckgo' },
        });
      }
      if (!sources.length) warnings.push(`DuckDuckGo returned no parseable results for "${keyword}"`);
      return { keyword, searchUrl: url, sources, warnings, observedCount: sources.length };
    } catch (err) {
      warnings.push(`DuckDuckGo failed: ${(err as Error).message}`);
      return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
    }
  }

  async googleViaBrowser(keyword: string): Promise<SearchOutcome> {
    const url = `https://www.google.com/search?q=${encodeURIComponent(keyword)}&hl=en&num=10`;
    const warnings: string[] = [];
    if (!this.browser?.isAvailable()) {
      warnings.push('Google browser search unavailable: Chromium not found');
      return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
    }
    try {
      const page = await this.browser.fetchPage(url, { timeoutMs: 22_000, waitMs: 2500 });
      if (/\/sorry\/|unusual traffic/i.test(page.finalUrl + page.text)) {
        warnings.push(`Google blocked automated search (exit IP ${this.network.getHealth()?.exitIp || 'unknown'}). No results collected.`);
        return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
      }
      const seen = new Set<string>();
      const sources: EvidenceSourceDraft[] = [];
      for (const link of page.links) {
        let href = link.href;
        try {
          const u = new URL(href);
          if (u.hostname === 'www.google.com' && u.pathname === '/url') href = u.searchParams.get('q') || u.searchParams.get('url') || href;
        } catch { /* ignore */ }
        let host = '';
        try { host = new URL(href).hostname; } catch { continue; }
        if (!host || /(^|\.)google\.|gstatic\.|googleusercontent\./.test(host) || seen.has(href)) continue;
        if (!relevant(`${link.text} ${keyword}`)) continue;
        seen.add(href);
        sources.push({
          url: href,
          title: truncate(cleanText(link.text) || host, 180),
          sourceType: 'google_search',
          publishedAt: '',
          excerpt: `Google search result for “${keyword}” (snippet not extracted)`,
          status: 'ok',
          httpStatus: 200,
          meta: { query: keyword, searchEngine: 'google', via: 'browser' },
        });
        if (sources.length >= 8) break;
      }
      if (!sources.length) warnings.push(`Google returned no parseable organic results for "${keyword}"`);
      return { keyword, searchUrl: url, sources, warnings, observedCount: sources.length };
    } catch (err) {
      warnings.push(`Google browser search failed: ${(err as Error).message}`);
      return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
    }
  }

  async redditViaBrowser(keyword: string): Promise<SearchOutcome> {
    const url = `https://old.reddit.com/search?q=${encodeURIComponent(keyword)}&sort=relevance&t=year`;
    const warnings: string[] = [];
    if (!this.browser?.isAvailable()) {
      warnings.push('Reddit browser search unavailable: Chromium not found');
      return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
    }
    try {
      const page = await this.browser.fetchPage(url, { timeoutMs: 22_000, waitMs: 2500 });
      if (page.text.trim().length < 80) {
        warnings.push('Reddit returned an empty page (likely blocked from the current proxy exit)');
        return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
      }
      if (looksBlocked(page.html, page.title)) {
        warnings.push(`Reddit blocked automated access: ${truncate(page.title, 120)}`);
        return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
      }
      const seen = new Set<string>();
      const sources: EvidenceSourceDraft[] = [];
      for (const link of page.links) {
        if (!/reddit\.com\/r\/.+\/comments\//.test(link.href) || seen.has(link.href) || !relevant(`${link.text} ${keyword}`)) continue;
        seen.add(link.href);
        sources.push({
          url: link.href.split('?')[0],
          title: truncate(cleanText(link.text) || 'Reddit discussion', 200),
          sourceType: 'reddit',
          publishedAt: '',
          excerpt: `Reddit search result for “${keyword}”`,
          status: 'ok',
          httpStatus: 200,
          meta: { query: keyword, via: 'browser' },
        });
        if (sources.length >= 6) break;
      }
      if (!sources.length) warnings.push('Reddit page loaded but no discussion links were extracted');
      return { keyword, searchUrl: url, sources, warnings, observedCount: sources.length };
    } catch (err) {
      warnings.push(`Reddit browser search failed: ${(err as Error).message}`);
      return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
    }
  }


  async marginalia(keyword: string, limit = 6): Promise<SearchOutcome> {
    const url = `https://search.marginalia.nu/search?query=${encodeURIComponent(unquote(keyword))}`;
    const warnings: string[] = [];
    try {
      const res = await this.http(url, { timeoutMs: 28_000, maxBytes: 2_500_000 });
      if (!res.ok) {
        warnings.push(`Marginalia returned HTTP ${res.status}`);
        return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
      }
      const blocked = /captcha|access denied|making sure you.?re not a bot/i.test(res.text.slice(0, 4000));
      if (blocked) {
        warnings.push('Marginalia served a bot challenge');
        return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
      }
      const seen = new Set<string>();
      const sources: EvidenceSourceDraft[] = [];
      const re = /<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = re.exec(res.text)) && sources.length < limit) {
        const href = decodeEntities(match[1]).replace(/&amp;/g, '&');
        let host = '';
        try { host = new URL(href).hostname; } catch { continue; }
        if (!host || /marginalia|creativecommons|ip2location|github\.com\/MarginaliaSearch|qwant/.test(host + href)) continue;
        const title = cleanText(stripHtml(match[2]));
        if (title.length < 8 || /https?:\s*\/\s*\//.test(title)) continue;
        if (seen.has(href)) continue;
        if (!relevant(`${title} ${keyword}`)) continue;
        seen.add(href);
        const context = cleanText(stripHtml(res.text.slice(match.index, match.index + 1600))).slice(0, 900);
        sources.push({
          url: href,
          title: truncate(title, 220),
          sourceType: 'marginalia_search',
          publishedAt: '',
          excerpt: truncate(context || `نتیجهٔ جستجوی Marginalia برای «${keyword}»`, 1200),
          status: 'ok',
          httpStatus: 200,
          meta: { query: keyword, searchEngine: 'marginalia' },
        });
      }
      if (!sources.length) warnings.push(`Marginalia returned no parseable relevant results for "${keyword}"`);
      return { keyword, searchUrl: url, sources, warnings, observedCount: sources.length };
    } catch (err) {
      warnings.push(`Marginalia failed: ${(err as Error).message}`);
      return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0 };
    }
  }

  async bazaarSearch(keyword: string): Promise<StoreSearchOutcome> {
    const url = `https://cafebazaar.ir/s?q=${encodeURIComponent(keyword)}`;
    const warnings: string[] = [];
    try {
      const res = await this.http(url, { timeoutMs: 25_000, maxBytes: 2_000_000 });
      if (!res.ok) {
        warnings.push(`Cafe Bazaar search returned HTTP ${res.status}`);
        return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0, packages: [] };
      }
      const packages: string[] = [];
      const re = /href="\/app\/([A-Za-z0-9._-]+)"/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(res.text))) {
        if (!packages.includes(match[1])) packages.push(match[1]);
      }
      const top = packages.slice(0, 8);
      const source: EvidenceSourceDraft = {
        url,
        title: `Cafe Bazaar search: ${keyword}`,
        sourceType: 'cafebazaar_search',
        publishedAt: '',
        excerpt: `Unique app links found on the first search results page: ${top.length}. ${top.slice(0, 8).join(', ')}`,
        status: top.length ? 'ok' : 'empty',
        httpStatus: res.status,
        meta: { keyword, observedLinks: top.length, packageIds: top },
      };
      if (!top.length) warnings.push(`Cafe Bazaar returned no app links for "${keyword}"`);
      return { keyword, searchUrl: url, sources: [source], warnings, observedCount: top.length, packages: top };
    } catch (err) {
      if ((err as Error).message.includes('Proxy request failed')) throw err;
      warnings.push(`Cafe Bazaar search failed: ${(err as Error).message}`);
      return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0, packages: [] };
    }
  }

  async bazaarApp(packageId: string): Promise<StoreAppOutcome> {
    const url = `https://cafebazaar.ir/app/${encodeURIComponent(packageId)}`;
    try {
      const res = await this.http(url, { timeoutMs: 25_000, maxBytes: 2_500_000 });
      if (!res.ok) return { competitor: null, warning: `Cafe Bazaar ${packageId}: HTTP ${res.status}` };
      const ld = softwareApplicationJsonLd(res.text);
      if (!ld) return { competitor: null, warning: `Cafe Bazaar ${packageId}: no SoftwareApplication data found` };
      const text = stripHtml(res.text);
      const installsMatch = text.match(/نصب\s*([<>]?[0-9][0-9.,]*\s*(?:هزار|میلیون|میلیارد)?)/);
      const updateMatch = text.match(/آخرین\s+به[‌]?روزرسانی\s+([^\s]+)/);
      const ratingObj = (ld.aggregateRating || {}) as Record<string, unknown>;
      const screenshotsRaw = ld.screenshot;
      const screenshots = (Array.isArray(screenshotsRaw) ? screenshotsRaw : screenshotsRaw ? [screenshotsRaw] : []).map(String);
      const category = String(ld.applicationCategory || '');
      const name = cleanText(String(ld.name || packageId));
      const description = cleanText(String(ld.description || metaContent(res.text, 'description') || ''));
      const competitor: CompetitorDraft = {
        store: 'cafebazaar',
        appId: packageId,
        name,
        developer: '',
        url,
        installsText: installsMatch ? cleanText(installsMatch[1]) : 'unavailable',
        rating: toNumber(ratingObj.ratingValue as string | number | undefined),
        reviewsText: ratingObj.ratingCount === undefined ? 'unavailable' : String(ratingObj.ratingCount),
        updatedText: updateMatch ? cleanText(updateMatch[1]) : String(ld.dateModified || 'unavailable'),
        description: truncate(description, 2500),
        screenshots,
        meta: { version: ld.softwareVersion, category, dateModified: ld.dateModified, ratingBest: ratingObj.bestRating, source: 'json-ld+html' },
        source: {
          url,
          title: `Cafe Bazaar: ${name}`,
          sourceType: 'cafebazaar_app',
          publishedAt: String(ld.dateModified || ''),
          excerpt: truncate(`${description} | installs: ${installsMatch ? installsMatch[1] : 'unavailable'} | rating: ${ratingObj.ratingValue ?? 'unavailable'} | reviews: ${ratingObj.ratingCount ?? 'unavailable'}`, 1600),
          status: 'ok',
          httpStatus: res.status,
          meta: { store: 'cafebazaar', appId: packageId },
        },
      };
      return { competitor, warning: null };
    } catch (err) {
      if ((err as Error).message.includes('Proxy request failed')) throw err;
      return { competitor: null, warning: `Cafe Bazaar ${packageId} failed: ${(err as Error).message}` };
    }
  }

  async myketSearch(keyword: string): Promise<StoreSearchOutcome> {
    const url = `https://myket.ir/search?q=${encodeURIComponent(keyword)}`;
    const warnings: string[] = [];
    try {
      const res = await this.http(url, { timeoutMs: 25_000, maxBytes: 1_500_000, headers: { 'accept-language': 'fa-IR,fa;q=0.9' } });
      const packages: string[] = [];
      const re = /\/app\/([A-Za-z0-9._-]+)/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(res.text))) if (!packages.includes(match[1])) packages.push(match[1]);
      const top = packages.slice(0, 8);
      const noResults = /موردی وجود ندارد|نتیجه[‌]?ای یافت نشد/.test(stripHtml(res.text));
      const source: EvidenceSourceDraft = {
        url,
        title: `Myket search: ${keyword}`,
        sourceType: 'myket_search',
        publishedAt: '',
        excerpt: noResults ? `Myket rendered “no results” for this query at ${new Date().toISOString()}.` : `Unique app links found: ${top.length}. ${top.slice(0, 8).join(', ')}`,
        status: top.length ? 'ok' : 'empty',
        httpStatus: res.status,
        meta: { keyword, observedLinks: top.length, packageIds: top, siteReportedNoResults: noResults },
      };
      if (!top.length) warnings.push(`Myket search returned no app links for "${keyword}"${noResults ? ' (the site itself showed “no results”)' : ''}`);
      return { keyword, searchUrl: url, sources: [source], warnings, observedCount: top.length, packages: top };
    } catch (err) {
      if ((err as Error).message.includes('Proxy request failed')) throw err;
      warnings.push(`Myket search failed: ${(err as Error).message}`);
      return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0, packages: [] };
    }
  }

  async myketApp(packageId: string): Promise<StoreAppOutcome> {
    const url = `https://myket.ir/app/${encodeURIComponent(packageId)}`;
    try {
      const res = await this.http(url, { timeoutMs: 25_000, maxBytes: 2_000_000 });
      if (!res.ok) return { competitor: null, warning: `Myket ${packageId}: HTTP ${res.status}` };
      const html = res.text;
      const text = stripHtml(html);
      if (/برنامه مورد نظر پیدا نشد/.test(text)) return { competitor: null, warning: `Myket ${packageId}: app not found` };
      const ld = softwareApplicationJsonLd(html);
      const ratingObj = (ld?.aggregateRating || {}) as Record<string, unknown>;
      const title = metaContent(html, 'og:title') || (html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || packageId);
      const name = ld?.name ? cleanText(String(ld.name)) : cleanText(decodeEntities(title)).replace(/^دانلود برنامه\s*/, '').split('|')[0].trim();
      const pick = (label: string, valuePattern = '[^\\s]+') => {
        const re = new RegExp(label.replace(/ /g, '\\s+') + `\\s+(${valuePattern})`);
        const m = text.match(re);
        return m ? cleanText(m[1]) : 'unavailable';
      };
      const installs = pick('تعداد دانلود', '[<>]?[0-9][0-9.,]*\\s*(?:هزار|میلیون|میلیارد)?');
      const ratingText = ratingObj.ratingValue === undefined ? pick('امتیاز', '[0-9.]+') : String(ratingObj.ratingValue);
      const reviews = ratingObj.ratingCount === undefined ? pick('تعداد نظرات', '[0-9,]+') : String(ratingObj.ratingCount);
      const updated = pick('آخرین بروزرسانی', '[0-9/]+');
      const version = pick('نسخه', '[^\\s]+');
      const category = pick('دسته[‌]?بندی', '[^\\s]+');
      const developerMatch = text.match(/سازنده\s+([^\s]+(?:\s+[^\s]+){0,3})/);
      const description = cleanText(String(ld?.description || metaContent(html, 'description') || metaContent(html, 'og:description') || ''));
      const reviewList = Array.isArray(ld?.review) ? (ld?.review as Array<Record<string, unknown>>) : [];
      const parsedReviews = reviewList.slice(0, 12).map(r => {
        const rating = (r.reviewRating as Record<string, unknown> | undefined)?.ratingValue;
        const author = (r.author as Record<string, unknown> | undefined)?.name;
        return { author: author ? String(author) : 'unknown', rating: toNumber(rating as string | number | undefined), body: cleanText(String(r.reviewBody || '')) };
      }).filter(r => r.body);
      const negativeReviews = parsedReviews.filter(r => (r.rating ?? 5) <= 3).slice(0, 6);
      const screenshots: string[] = [];
      const ldShots = ld?.screenshot;
      if (Array.isArray(ldShots)) screenshots.push(...ldShots.map(String));
      else if (typeof ldShots === 'string') screenshots.push(ldShots);
      const imgRe = /(?:src|data-src)="(https:\/\/[^"]*(?:screenshot|gallery|screen)[^"]*)"/gi;
      let m: RegExpExecArray | null;
      while ((m = imgRe.exec(html)) && screenshots.length < 12) screenshots.push(decodeEntities(m[1]));
      const competitor: CompetitorDraft = {
        store: 'myket',
        appId: packageId,
        name: name || packageId,
        developer: developerMatch ? cleanText(developerMatch[1]) : '',
        url,
        installsText: installs,
        rating: toNumber(ratingText),
        reviewsText: reviews,
        updatedText: updated,
        description: truncate(description, 2500),
        screenshots,
        meta: { version, category, source: 'json-ld+html', reviews: parsedReviews, negativeReviews },
        source: {
          url,
          title: `Myket: ${name || packageId}`,
          sourceType: 'myket_app',
          publishedAt: ld?.dateModified ? String(ld.dateModified) : '',
          excerpt: truncate(`${description} | installs: ${installs} | rating: ${ratingText} | reviews: ${reviews} | updated: ${updated}${negativeReviews.length ? ` | negative review: ${negativeReviews[0].body}` : ''}`, 1600),
          status: 'ok',
          httpStatus: res.status,
          meta: { store: 'myket', appId: packageId },
        },
      };
      return { competitor, warning: null };
    } catch (err) {
      if ((err as Error).message.includes('Proxy request failed')) throw err;
      return { competitor: null, warning: `Myket ${packageId} failed: ${(err as Error).message}` };
    }
  }

  async playSearch(keyword: string): Promise<StoreSearchOutcome> {
    const url = `https://play.google.com/store/search?q=${encodeURIComponent(keyword)}&c=apps&hl=en&gl=US`;
    const warnings: string[] = [];
    try {
      const res = await this.http(url, { timeoutMs: 30_000, maxBytes: 3_000_000 });
      if (!res.ok) {
        warnings.push(`Google Play search returned HTTP ${res.status}`);
        return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0, packages: [] };
      }
      const packages: string[] = [];
      const re = /\/store\/apps\/details\?id=([A-Za-z0-9._]+)/g;
      let match: RegExpExecArray | null;
      while ((match = re.exec(res.text))) if (!packages.includes(match[1])) packages.push(match[1]);
      const top = packages.slice(0, 8);
      const source: EvidenceSourceDraft = {
        url,
        title: `Google Play search: ${keyword}`,
        sourceType: 'google_play_search',
        publishedAt: '',
        excerpt: `Unique app links on first results page: ${top.length}. ${top.slice(0, 8).join(', ')}`,
        status: top.length ? 'ok' : 'empty',
        httpStatus: res.status,
        meta: { keyword, observedLinks: top.length, packageIds: top },
      };
      if (!top.length) warnings.push(`Google Play returned no app links for "${keyword}"`);
      return { keyword, searchUrl: url, sources: [source], warnings, observedCount: top.length, packages: top };
    } catch (err) {
      if ((err as Error).message.includes('Proxy request failed')) throw err;
      warnings.push(`Google Play search failed: ${(err as Error).message}`);
      return { keyword, searchUrl: url, sources: [], warnings, observedCount: 0, packages: [] };
    }
  }

  async playApp(packageId: string): Promise<StoreAppOutcome> {
    const url = `https://play.google.com/store/apps/details?id=${encodeURIComponent(packageId)}&hl=en&gl=US`;
    try {
      const res = await this.http(url, { timeoutMs: 30_000, maxBytes: 3_000_000 });
      if (!res.ok) return { competitor: null, warning: `Google Play ${packageId}: HTTP ${res.status}` };
      const html = res.text;
      const title = cleanText(decodeEntities(html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1] || packageId)).replace(/\s*-\s*Apps on Google Play$/i, '').trim();
      const text = stripHtml(html);
      const installsMatch = text.match(/([0-9.,]+[KMB]?\+?)\s*Downloads/i);
      const ratingMatch = text.match(/([0-9.]+)\s*star/i) || html.match(/aria-label="Rated ([0-9.]+) stars/i);
      const reviewsMatch = text.match(/([0-9.,]+[KMB]?)\s*reviews/i);
      const updatedMatch = text.match(/Updated on\s+([A-Za-z]{3,9} \d{1,2}, \d{4})/i);
      const developerMatch = text.match(/^([^\s]+(?:\s+[^\s]+){0,4})\s+Contains ads/im);
      const description = cleanText(metaContent(html, 'description') || '');
      const screenshots: string[] = [];
      const shotRe = /(https:\/\/play-lh\.googleusercontent\.com\/[A-Za-z0-9_-]+)/g;
      let m: RegExpExecArray | null;
      while ((m = shotRe.exec(html)) && screenshots.length < 10) if (!screenshots.includes(m[1])) screenshots.push(m[1]);
      const competitor: CompetitorDraft = {
        store: 'google_play',
        appId: packageId,
        name: title || packageId,
        developer: developerMatch ? cleanText(developerMatch[1]) : '',
        url,
        installsText: installsMatch ? cleanText(installsMatch[1]) : 'unavailable',
        rating: ratingMatch ? toNumber(ratingMatch[1]) : null,
        reviewsText: reviewsMatch ? cleanText(reviewsMatch[1]) : 'unavailable',
        updatedText: updatedMatch ? cleanText(updatedMatch[1]) : 'unavailable',
        description: truncate(description, 2500),
        screenshots,
        meta: { source: 'html' },
        source: {
          url,
          title: `Google Play: ${title || packageId}`,
          sourceType: 'google_play_app',
          publishedAt: '',
          excerpt: truncate(`${description} | installs: ${installsMatch?.[1] || 'unavailable'} | rating: ${ratingMatch?.[1] || 'unavailable'} | reviews: ${reviewsMatch?.[1] || 'unavailable'}`, 1600),
          status: 'ok',
          httpStatus: res.status,
          meta: { store: 'google_play', appId: packageId },
        },
      };
      return { competitor, warning: null };
    } catch (err) {
      if ((err as Error).message.includes('Proxy request failed')) throw err;
      return { competitor: null, warning: `Google Play ${packageId} failed: ${(err as Error).message}` };
    }
  }
}
