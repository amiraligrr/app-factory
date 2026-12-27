import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { jsonrepair } from 'jsonrepair';
import type { ConfigStore } from '../config/index.js';
import { paths } from '../config/index.js';
import type { OpencodeClient } from '../opencode/client.js';
import type { TaskQueue } from '../queue/queue.js';
import {
  activeBuildForCandidate, addBuildEvent, appendBuildLog, createBuild, getBuild, listBuilds, updateBuild,
  type BuildRecord,
} from '../db/builds.js';
import { getCandidate } from '../db/research.js';
import { getDb, newId, now } from '../db/index.js';
import type { ArionClient, ArionRegistration } from '../arion/client.js';
import { genomeBuildBlock } from '../evolution/service.js';
import { resolveTheme, themeCatalogPrompt, themeBlueprintText, type AppTheme } from './themes.js';
import type { SecretRequestsService } from '../requests/service.js';
import { bus } from '../lib/bus.js';
import { logger } from '../lib/logger.js';

const designDnaSchema = z.object({
  mood: z.string().default('آرام، شیشه‌ای و پریمیوم'),
  motif: z.string().default('aurora'),
  cardStyle: z.string().default('glass'),
  layout: z.string().default('editorial'),
  cornerRadius: z.number().int().min(16).max(32).default(24),
}).prefault({});

const planSchema = z.object({
  appName: z.string().min(2).max(80),
  packageName: z.string().default(''),
  tagline: z.string().default(''),
  targetAudience: z.string().default(''),
  problem: z.string().default(''),
  solution: z.string().default(''),
  coreFeatures: z.array(z.string()).min(1).max(12).default([]),
  screens: z.array(z.object({ name: z.string(), purpose: z.string().default('') })).min(1).max(10).default([]),
  dataStorage: z.string().default('SharedPreferences'),
  monetization: z.string().default(''),
  permissions: z.array(z.string()).default([]),
  mvpFeatures: z.array(z.string()).min(1).max(15).default([]),
  acceptanceCriteria: z.array(z.string()).min(1).max(15).default([]),
  designDirection: z.string().default(''),
  palette: z.array(z.string()).max(4).default([]),
  themeId: z.string().default(''),
  designDNA: designDnaSchema,
  category: z.string().default('utility'),
  version: z.string().default('1.0'),
  updateBrief: z.string().default(''),
  storeDescription: z.string().default(''),
  buildPrompt: z.string().min(40),
});

type BuildPlan = z.infer<typeof planSchema>;

// ---------- per-app Brand DNA (distinct look inside shared Lucky Glass) ----------

type Rgb = { r: number; g: number; b: number };
function hexToRgb(hex: string): Rgb | null {
  const m = String(hex || '').trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) return null;
  return { r: parseInt(m[1].slice(0, 2), 16), g: parseInt(m[1].slice(2, 4), 16), b: parseInt(m[1].slice(4, 6), 16) };
}
function rgbToHex({ r, g, b }: Rgb): string {
  const to = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`.toUpperCase();
}
function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return { r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t };
}
function luminance(rgb: Rgb): number {
  const lin = [rgb.r, rgb.g, rgb.b].map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
const BRAND_PALETTES: Record<string, [string, string]> = {
  travel: ['#0EA5A4', '#F59E0B'],
  finance: ['#10B981', '#84CC16'],
  health: ['#14B8A6', '#38BDF8'],
  education: ['#6366F1', '#F59E0B'],
  productivity: ['#3B82F6', '#06B6D4'],
  lifestyle: ['#F97316', '#F43F5E'],
  food: ['#F97316', '#FBBF24'],
  entertainment: ['#EC4899', '#8B5CF6'],
  social: ['#8B5CF6', '#F472B6'],
  game: ['#EC4899', '#8B5CF6'],
  utility: ['#0EA5E9', '#8B5CF6'],
  other: ['#8B5CF6', '#00D9FF'],
};
const MOTIFS = ['aurora', 'waves', 'mesh', 'orbs', 'beams', 'topo', 'grid', 'horizon'] as const;
const CARD_STYLES = ['glass', 'tinted', 'outlined', 'elevated'] as const;
const LAYOUTS = ['editorial', 'compact', 'bento', 'spotlight'] as const;

function paletteForPlan(plan: { palette?: string[]; category?: string; appName?: string }): [string, string] {
  const valid = (plan.palette || []).map(hexToRgb).filter(Boolean) as Rgb[];
  if (valid.length >= 2) {
    const [a, b] = valid;
    return [rgbToHex(a), rgbToHex(b)];
  }
  const cat = String(plan.category || 'utility').toLowerCase();
  const mapped = BRAND_PALETTES[cat];
  if (mapped) return mapped;
  // Deterministic variety for unknown categories so apps do not all look alike.
  const options = Object.values(BRAND_PALETTES);
  const seed = Array.from(String(plan.appName || 'app')).reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return options[seed % options.length];
}

function tunedBrandColors(plan: { palette?: string[]; category?: string; appName?: string }) {
  const [primaryHex, secondaryHex] = paletteForPlan(plan);
  let p = hexToRgb(primaryHex)!;
  let s = hexToRgb(secondaryHex)!;
  // Ensure readable accents on the dark base (#090B14) and light surfaces.
  if (luminance(p) < 0.16) p = mixRgb(p, { r: 255, g: 255, b: 255 }, 0.32);
  if (luminance(s) < 0.16) s = mixRgb(s, { r: 255, g: 255, b: 255 }, 0.32);
  if (luminance(p) > 0.62) p = mixRgb(p, { r: 9, g: 11, b: 20 }, 0.22);
  if (luminance(s) > 0.62) s = mixRgb(s, { r: 9, g: 11, b: 20 }, 0.22);
  const deep = mixRgb(mixRgb(p, { r: 9, g: 11, b: 20 }, 0.42), s, 0.12);
  const accent = mixRgb(p, { r: 255, g: 255, b: 255 }, 0.22);
  const lightPrimaryRaw = mixRgb(p, { r: 9, g: 11, b: 20 }, 0.08);
  const lightSecondaryRaw = mixRgb(s, { r: 9, g: 11, b: 20 }, 0.08);
  const lightPrimary = luminance(lightPrimaryRaw) > 0.5 ? mixRgb(lightPrimaryRaw, { r: 9, g: 11, b: 20 }, 0.28) : lightPrimaryRaw;
  const lightSecondary = luminance(lightSecondaryRaw) > 0.5 ? mixRgb(lightSecondaryRaw, { r: 9, g: 11, b: 20 }, 0.28) : lightSecondaryRaw;
  return {
    primary: rgbToHex(p), deep: rgbToHex(deep), accent: rgbToHex(accent), secondary: rgbToHex(s),
    primaryLight: rgbToHex(lightPrimary), secondaryLight: rgbToHex(lightSecondary),
  };
}

function argb(hex: string): string {
  return `0xFF${hex.replace('#', '').toUpperCase()}`;
}

function normalizeDesignDNA(raw: unknown, plan: { category?: string; appName?: string; palette?: string[] }): NonNullable<BuildPlan['designDNA']> {
  const src = (raw && typeof raw === 'object') ? raw as Record<string, unknown> : {};
  const allowed = <T extends readonly string[]>(value: unknown, list: T, fallback: T[number]): T[number] => {
    const text = String(value || '').trim().toLowerCase();
    const match = list.find(item => item.toLowerCase() === text);
    if (match) return match as T[number];
    // stable pseudo-variation from app name when model omitted the field
    const seed = Array.from(String(plan.appName || 'app')).reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) >>> 0, 7);
    return list[seed % list.length] || fallback;
  };
  const corner = Number(src.cornerRadius);
  const mood = String(src.mood || '').trim().slice(0, 80) || 'آرام، شیشه‌ای و پریمیوم';
  return {
    mood,
    motif: allowed(src.motif, MOTIFS, 'aurora'),
    cardStyle: allowed(src.cardStyle, CARD_STYLES, 'glass'),
    layout: allowed(src.layout, LAYOUTS, 'editorial'),
    cornerRadius: Number.isFinite(corner) ? Math.max(16, Math.min(32, Math.round(corner))) : 24,
  };
}

function applyThemeToPlan(plan: BuildPlan, theme: AppTheme): void {
  plan.themeId = theme.id;
  plan.palette = [theme.palette.primary, theme.palette.secondary];
  plan.designDNA = {
    mood: theme.mood,
    motif: theme.motif,
    cardStyle: theme.cardStyle,
    layout: theme.layout.id,
    cornerRadius: theme.cornerRadius,
  };
}

function themeOfPlan(plan: BuildPlan): AppTheme {
  return resolveTheme(plan.themeId, `${plan.appName || ''}-${plan.category || ''}`);
}

function brandKotlin(plan: BuildPlan, pkg: string): string {
  const colors = tunedBrandColors(plan);
  const dna = normalizeDesignDNA(plan.designDNA, plan);
  return `package ${pkg}.ui.theme

import androidx.compose.ui.unit.dp

/** Generated per-app Brand DNA (Lucky Glass family). Do not hardcode another palette. */
object AppBrand {
    const val DESIGN_NAME = "Lucky Glass"
    const val MOOD = "${kotlinString(dna.mood)}"
    const val PRIMARY = ${argb(colors.primary)}
    const val PRIMARY_DEEP = ${argb(colors.deep)}
    const val ACCENT = ${argb(colors.accent)}
    const val SECONDARY = ${argb(colors.secondary)}
    const val PRIMARY_LIGHT = ${argb(colors.primaryLight)}
    const val SECONDARY_LIGHT = ${argb(colors.secondaryLight)}
    const val THEME_ID = "${kotlinString(plan.themeId || 'dark-glass')}"
    const val DEFAULT_DARK = ${themeOfPlan(plan).defaultDark ? 'true' : 'false'}
    const val MOTIF = "${dna.motif}"
    const val CARD_STYLE = "${dna.cardStyle}"
    const val LAYOUT = "${dna.layout}"
    const val NAV_STYLE = "${kotlinString(themeOfPlan(plan).layout.navStyle)}"
    const val ACTION_PLACEMENT = "${kotlinString(themeOfPlan(plan).layout.actionPlacement)}"
    const val HEADER_STYLE = "${kotlinString(themeOfPlan(plan).layout.headerStyle)}"
    const val DENSITY = "${kotlinString(themeOfPlan(plan).layout.density)}"
    val Corner = ${dna.cornerRadius}.dp
    val CardRadius = ${dna.cornerRadius}.dp
}
`;
}

/** Short, memorable product title (2–4 words / max 28 chars) used in launcher + ARION. */
function conciseAppName(raw: string): string {
  let value = String(raw || '').replace(/["'“”]/g, '').replace(/\s+/g, ' ').trim();
  const head = value.split(/[:؛;–—|\-]/)[0].trim();
  if (head.length >= 2) value = head;
  const words = value.split(' ').filter(Boolean);
  if (words.length > 3) value = words.slice(0, 3).join(' ');
  if (value.length > 24) value = value.slice(0, 24).trim();
  return value || 'اپ تازه';
}

function normalizeAppPackage(raw: string, buildId: string): string {
  const pkg = validPackage(raw);
  if (pkg && /^amiraligrr\.appfactory\.[a-z0-9_]+$/i.test(pkg)) return pkg.toLowerCase();
  return `amiraligrr.appfactory.app${buildId.replace(/[^a-z0-9]/gi, '').slice(-8).toLowerCase()}`;
}

function validPackage(value: string): string | null {
  const pkg = value.trim().toLowerCase();
  return /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(pkg) ? pkg : null;
}

function extractBalancedJson(text: string): string | null {
  for (let start = text.indexOf('{'); start !== -1; start = text.indexOf('{', start + 1)) {
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) return text.slice(start, i + 1);
      }
    }
  }
  return null;
}

function asString(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>;
    return asString(item.description ?? item.name ?? item.title ?? item.summary ?? item.strategy ?? JSON.stringify(value));
  }
  return '';
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.map(asString).filter(Boolean);
  if (typeof value === 'string') return value.split(/[\n;]+/).map(item => item.trim()).filter(Boolean);
  return [];
}

function normalizePlanRaw(raw: unknown): unknown {
  const container = raw as Record<string, unknown> | null;
  if (!container || typeof container !== 'object') return raw;
  const source = (container.plan ?? container.spec ?? container.data ?? container) as Record<string, unknown>;
  const screensRaw = source.screens ?? source.screenFlow ?? source.screensList;
  const screens = Array.isArray(screensRaw)
    ? screensRaw.map(item => typeof item === 'string' ? { name: item, purpose: '' } : {
      name: asString((item as Record<string, unknown>)?.name ?? (item as Record<string, unknown>)?.title),
      purpose: asString((item as Record<string, unknown>)?.purpose ?? (item as Record<string, unknown>)?.description),
    }).filter(item => item.name)
    : [];
  return {
    ...source,
    appName: asString(source.appName ?? source.applicationName ?? source.name ?? source.title),
    packageName: asString(source.packageName ?? source.package ?? source.applicationId),
    tagline: asString(source.tagline ?? source.subtitle ?? source.shortDescription),
    targetAudience: asString(source.targetAudience ?? source.audience ?? source.targetUsers),
    problem: asString(source.problem ?? source.pain ?? source.userProblem),
    solution: asString(source.solution ?? source.proposal ?? source.approach),
    coreFeatures: asStringArray(source.coreFeatures ?? source.features ?? source.mainFeatures),
    screens,
    dataStorage: asString(source.dataStorage ?? source.storage ?? 'SharedPreferences / JSON محلی'),
    monetization: asString(source.monetization ?? source.businessModel ?? ''),
    permissions: asStringArray(source.permissions),
    mvpFeatures: asStringArray(source.mvpFeatures ?? source.features ?? source.coreFeatures),
    acceptanceCriteria: asStringArray(source.acceptanceCriteria ?? source.criteria),
    designDirection: asString(source.designDirection ?? source.design ?? source.visualDirection),
    palette: asStringArray(source.palette ?? source.colors).filter(value => /^#[0-9a-f]{6}$/i.test(value)),
    themeId: asString(source.themeId ?? source.theme ?? source.designTheme ?? source.theme_id),
    designDNA: (source.designDNA ?? source.designDna ?? source.brandDNA ?? source.dna) && typeof (source.designDNA ?? source.designDna ?? source.brandDNA ?? source.dna) === 'object'
      ? (source.designDNA ?? source.designDna ?? source.brandDNA ?? source.dna)
      : {},
    storeDescription: asString(source.storeDescription ?? source.storeListing ?? ''),
    buildPrompt: asString(source.buildPrompt ?? source.buildBrief ?? ''),
  };
}

function parsePlanText(text: string): BuildPlan {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```$/i, '').trim();
  const balanced = extractBalancedJson(cleaned);
  const candidate = balanced || cleaned.slice(cleaned.indexOf('{'), cleaned.lastIndexOf('}') + 1);
  if (!candidate || !candidate.trim()) throw new Error('پاسخ برنامه‌ساز شامل JSON نبود');
  let parsed: unknown;
  try { parsed = JSON.parse(candidate); }
  catch { parsed = JSON.parse(jsonrepair(candidate)); }
  return planSchema.parse(normalizePlanRaw(parsed));
}

function fallbackPlan(candidate: { title: string; concept: string; problem: string; targetUsers: string; solution: string; differentiators: string; monetization: Record<string, unknown> }, buildId: string, report: unknown): BuildPlan {
  const reportData = (report || {}) as { mvpFeatures?: string[]; differentiators?: string[] };
  const name = candidate.title.split(/[—–-]/)[0].trim().slice(0, 60) || 'اپ تازه';
  const features = (reportData.mvpFeatures || []).filter(Boolean).slice(0, 6);
  const differentiators = reportData.differentiators || candidate.differentiators.split(/;\s*/).filter(Boolean);
  const appName = name;
  const mvpFeatures = features.length ? features : [
    'ثبت و ویرایش اطلاعات اصلی با ذخیره‌سازی خودکار',
    'نمای امروز با اقدام‌های سریع و وضعیت روشن',
    'جستجو، فیلتر و تاریخچهٔ قابل مرور',
    'تنظیمات ظاهر، تم روشن/تاریک و پشتیبان‌گیری محلی',
  ];
  const screens = [
    { name: 'خانه', purpose: 'نمای امروز، اقدام اصلی و خلاصهٔ وضعیت' },
    { name: 'ثبت / ویرایش', purpose: 'فرم کوتاه با اعتبارسنجی و ذخیرهٔ خودکار' },
    { name: 'تاریخچه و جزئیات', purpose: 'جستجو، فیلتر، مشاهده و حذف امن' },
    { name: 'تنظیمات', purpose: 'تم، پشتیبان‌گیری محلی و دربارهٔ برنامه' },
  ];
  const buildPrompt = `# بریف ساخت ${appName} (قالب پشتیبان AppFactory)

این بریف پس از دو تلاش ناموفق مدل در تولید JSON معتبر، از روی شواهد تأییدشدهٔ فرصت ساخته شده است. هدف، ساخت یک اپ واقعاً کاربردی و نه یک دموی تزئینی است.

## محصول
- نام: ${appName}
- مخاطب: ${candidate.targetUsers}
- مشکل: ${candidate.problem}
- راه‌حل: ${candidate.solution}

## جریان کاربر
1. کاربر در صفحهٔ خانه وضعیت امروز و یک اقدام اصلی واضح می‌بیند.
2. با دکمهٔ اصلی، فرم کوتاه ثبت/ویرایش باز می‌شود؛ داده به‌صورت محلی ذخیره می‌شود.
3. کاربر می‌تواند موارد را جستجو/فیلتر کند، جزئیات را ببیند و با تأیید حذف کند.
4. تنظیمات شامل تم روشن/تاریک، پشتیبان‌گیری محلی و دربارهٔ برنامه است.

## قابلیت‌های MVP
${mvpFeatures.map(feature => `- ${feature}`).join('\n')}

## تمایز
${differentiators.length ? differentiators.map(item => `- ${item}`).join('\n') : '- تجربهٔ فارسی، آفلاین و بدون حساب کاربری'}

## الزامات تجربه
- فارسی و RTL، فونت Vazirmatn، کارت‌های شیشه‌ای، فاصله‌گذاری ۸dp و دکمهٔ اصلی واضح.
- دو تم کامل روشن و تاریک با ذخیرهٔ انتخاب کاربر.
- حالت خالی، حالت پرشده، اعتبارسنجی inline و undo/confirm برای حذف.
- بدون شبکه، بدون لاگین و بدون داده‌ی جعلی.

## معیار پذیرش
- همهٔ دکمه‌ها کار می‌کنند و داده پس از بستن و بازکردن اپ باقی می‌ماند.
- هیچ صفحه‌ای در عرض ۳۶۰dp سرریز نمی‌شود.
- APK ریلیز بدون خطا ساخته می‌شود.

## غیرهدف‌ها
- بک‌اند، حساب کاربری، فروشگاه درون‌برنامه‌ای و تبلیغات واقعی در این نسخه.
`;
  return {
    appName,
    packageName: `amiraligrr.appfactory.app${buildId.replace(/[^a-z0-9]/gi, '').slice(-8).toLowerCase()}`,
    tagline: candidate.solution.slice(0, 100) || 'ساده، فارسی و آفلاین',
    targetAudience: candidate.targetUsers,
    problem: candidate.problem,
    solution: candidate.solution,
    coreFeatures: mvpFeatures,
    screens,
    dataStorage: 'SharedPreferences / JSON محلی',
    monetization: String(candidate.monetization?.strategy || ''),
    permissions: [],
    mvpFeatures,
    acceptanceCriteria: ['همهٔ تعامل‌ها بدون خطا کار می‌کنند', 'داده پس از بازکردن مجدد حفظ می‌شود', 'رابط فارسی و RTL در عرض ۳۶۰dp درست نمایش داده می‌شود'],
    designDirection: 'Lucky Glass با هویت اختصاصی اپ — شیشه‌ای، آرام و پریمیوم',
    palette: ['#8B5CF6', '#00D9FF'],
    themeId: '',
    designDNA: normalizeDesignDNA({
      mood: 'آرام، شیشه‌ای و پریمیوم',
      motif: /سفر|نقشه|شهر|مسیر/.test(candidate.title + ' ' + candidate.concept) ? 'horizon' : /دارو|سلامت|پزشک/.test(candidate.title) ? 'waves' : /سند|نویس|مدرسه|دانش/.test(candidate.title) ? 'grid' : 'aurora',
      cardStyle: /سفر|نقشه/.test(candidate.title) ? 'tinted' : 'glass',
      layout: /سفر|نقشه/.test(candidate.title) ? 'spotlight' : 'editorial',
      cornerRadius: 24,
    }, { category: 'utility', appName }),
    category: 'utility',
    version: '1.0',
    updateBrief: '',
    storeDescription: '',
    buildPrompt,
  };
}

function safeXml(input: string): string {
  return input.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function readReportForCandidate(candidateId: string): unknown {
  const candidate = getCandidate(candidateId);
  if (!candidate?.reportJsonPath) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(candidate.reportJsonPath, 'utf8')) as Record<string, unknown>;
    return {
      opportunity: raw.opportunity,
      demandEvidence: (raw.demandEvidence as Record<string, unknown> | undefined)?.assessment,
      competitors: raw.competitors,
      mvpFeatures: raw.mvpFeatures,
      monetization: raw.monetization,
      developmentEstimate: raw.developmentEstimate,
      risks: raw.risks,
      limitations: raw.limitations,
    };
  } catch { return null; }
}

function walkFiles(root: string, extensionSet: Set<string>): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'build' || entry.name === '.gradle' || entry.name === '.idea') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (extensionSet.has(path.extname(entry.name))) out.push(full);
    }
  };
  walk(root);
  return out;
}

function scaffold(build: BuildRecord, plan: BuildPlan, candidateId: string): { workspace: string; buildPrompt: string } {
  const template = paths.templateDir;
  if (!fs.existsSync(template)) throw new Error(`قالب اندروید پیدا نشد: ${template}`);
  const workspace = path.join(paths.buildsDir, build.id);
  fs.rmSync(workspace, { recursive: true, force: true });
  fs.mkdirSync(workspace, { recursive: true, mode: 0o700 });
  fs.cpSync(template, workspace, {
    recursive: true,
    filter: source => !/(^|[\\/])(build|\.gradle|\.idea|local\.properties)$/.test(source),
  });

  const fallbackPkg = `amiraligrr.appfactory.app${build.id.replace(/[^a-z0-9]/gi, '').slice(-8).toLowerCase()}`;
  const pkg = normalizeAppPackage(plan.packageName, build.id) || fallbackPkg;
  const appName = plan.appName.replace(/[\r\n"]/g, ' ').trim();
  const replacements: Array<[RegExp, string]> = [
    [/com\.example\.myapplication/g, pkg],
    [/My Application/g, appName],
    [/rootProject\.name = ".*"/g, `rootProject.name = "${appName.replace(/"/g, '')}"`],
  ];
  for (const file of walkFiles(workspace, new Set(['.kt', '.kts', '.xml', '.toml', '.properties', '.md', '.json']))) {
    let content = fs.readFileSync(file, 'utf8');
    for (const [pattern, replacement] of replacements) content = content.replace(pattern, replacement);
    content = content.replace(/minSdk\s*=\s*\d+/g, `minSdk = ${26}`);
    content = content.replace(/targetSdk\s*=\s*\d+/g, `targetSdk = 35`);
    content = content.replace(/release\(37\)/g, 'release(36)');
    if (file.endsWith('strings.xml')) {
      content = content.replace(/<string name="app_name">.*?<\/string>/, `<string name="app_name">${safeXml(appName)}</string>`);
      const tagline = String(plan.tagline || 'یک اپ فارسی، سریع و آفلاین').slice(0, 160);
      content = content.replace(/<string name="app_tagline">.*?<\/string>/, `<string name="app_tagline">${safeXml(tagline)}</string>`);
    }
    fs.writeFileSync(file, content);
  }
  // Per-app Theme + Brand DNA (144 themes: 12 structural layouts × 12 palettes).
  const theme = resolveTheme(plan.themeId, `${appName}-${plan.category || ''}`);
  applyThemeToPlan(plan, theme);
  const brandColors = tunedBrandColors(plan);
  plan.palette = [brandColors.primary, brandColors.secondary];
  const brandPath = path.join(workspace, 'app', 'src', 'main', 'java', ...pkg.split('.'), 'ui', 'theme', 'Brand.kt');
  fs.mkdirSync(path.dirname(brandPath), { recursive: true });
  fs.writeFileSync(brandPath, brandKotlin(plan, pkg), { mode: 0o600 });
  fs.writeFileSync(path.join(workspace, 'DESIGN_DNA.md'), themeBlueprintText(theme) + `\n- Generated palette: ${plan.palette.join(', ')}\n`, { mode: 0o600 });
  fs.writeFileSync(path.join(workspace, 'local.properties'), `sdk.dir=${paths_android_sdk()}\n`, { mode: 0o600 });
  try { fs.chmodSync(path.join(workspace, 'gradlew'), 0o755); } catch { /* ignore */ }

  const builderConfig = {
    $schema: 'https://opencode.ai/config.json',
    agent: {
      'appfactory-builder': {
        description: 'AppFactory owner-approved Android implementation agent',
        mode: 'primary',
        model: 'opencode-go/deepseek-v4.1-flash',
        variant: 'low',
        steps: 42,
        prompt: 'You are the AppFactory Android build agent. You implement small, complete, compilable Kotlin/Compose apps in the supplied workspace. You never leave the workspace, never use sudo, and never fetch arbitrary web content. Never launch Android emulators or AVDs (no emulator -avd, no qemu/AVD processes), never start background daemons or device tests, and do not run Gradle yourself — the host runner compiles and tests on Genymotion only. When asked to fix build errors, edit code and reply with what changed. Do not ask questions.',
        permission: {
          read: 'allow', edit: 'allow', glob: 'allow', grep: 'allow', list: 'allow', bash: 'allow',
          webfetch: 'deny', websearch: 'deny', task: 'deny', external_directory: 'deny', skill: 'deny', question: 'deny',
        },
      },
    },
  };
  fs.writeFileSync(path.join(workspace, 'opencode.json'), JSON.stringify(builderConfig, null, 2), { mode: 0o600 });
  const spec = { generatedAt: new Date().toISOString(), plan, candidateId };
  fs.writeFileSync(path.join(workspace, 'BUILD_SPEC.md'), `# ${appName}\n\n\`\`\`json\n${JSON.stringify(spec, null, 2)}\n\`\`\`\n`, { mode: 0o600 });
  fs.writeFileSync(path.join(workspace, 'BUILD_PROMPT.md'), build.buildPrompt || plan.buildPrompt, { mode: 0o600 });
  return { workspace, buildPrompt: plan.buildPrompt };
}

function paths_android_sdk(): string {
  return process.env.APPFACTORY_ANDROID_SDK || path.join(process.env.HOME || '', 'Android', 'Sdk');
}

function agentPrompt(plan: BuildPlan, workspace: string, config: ReturnType<ConfigStore['get']>['build']): string {
  const palette = (plan.palette || []).filter(value => /^#[0-9a-f]{6}$/i.test(value));
  return `You are implementing an approved Android product for AppFactory. Work ONLY inside ${workspace}.

APP (short launcher/ARION title): ${plan.appName}
TAGLINE: ${plan.tagline}
TARGET USERS: ${plan.targetAudience}
PROBLEM: ${plan.problem}
SOLUTION: ${plan.solution}
${plan.updateBrief ? `\nUPDATE REQUEST — highest priority (new version of an existing app in this workspace):\n${plan.updateBrief}\nKeep ARION initialization/login/branding, AppIntro, Lucky Glass theme, OAuth redirect and package name intact. Preserve existing user data and features; improve/fix based on this request and the reviews. Modify existing screens instead of rebuilding from scratch.\n` : ''}
DESIGN DIRECTION: ${plan.designDirection || 'Lucky Glass with bespoke app identity'}
BRAND PALETTE: ${palette.join(', ') || '#8B5CF6, #00D9FF'}
THEME + DESIGN DNA (already generated in ui/theme/Brand.kt — follow it strictly): themeId="${plan.themeId || plan.designDNA.layout}", mood="${plan.designDNA.mood}", layoutBlueprint="${plan.designDNA.layout}", navigationStyle="${(() => { try { return themeOfPlan(plan).layout.navStyle; } catch { return 'bottom_dock'; } })()}", primaryActionPlacement="${(() => { try { return themeOfPlan(plan).layout.actionPlacement; } catch { return 'hero'; } })()}", headerStyle="${(() => { try { return themeOfPlan(plan).layout.headerStyle; } catch { return 'editorial'; } })()}", density="${(() => { try { return themeOfPlan(plan).layout.density; } catch { return 'comfortable'; } })()}", motif="${plan.designDNA.motif}", cardStyle="${plan.designDNA.cardStyle}", corner=${plan.designDNA.cornerRadius}dp. Read DESIGN_DNA.md, Brand.kt and ThemeShells.kt first.
${genomeBuildBlock() ? `
${genomeBuildBlock()}
` : ''}
SCREENS:
${plan.screens.map((s, i) => `${i + 1}. ${s.name} — ${s.purpose}`).join('\n')}

MVP FEATURES (implement exactly these, no scope creep):
${plan.mvpFeatures.map(f => `- ${f}`).join('\n')}

CORE FEATURES:
${plan.coreFeatures.map(f => `- ${f}`).join('\n')}

DATA: ${plan.dataStorage}
PERMISSIONS: ${plan.permissions.join(', ') || 'none beyond defaults'}
MONETIZATION: ${plan.monetization || 'none'}
ACCEPTANCE CRITERIA:
${plan.acceptanceCriteria.map(c => `- ${c}`).join('\n')}

THE WORKSPACE ALREADY CONTAINS A PREMIUM, ARION-READY TEMPLATE. Read BUILD_SPEC.md, AppContent.kt, MainActivity.kt, AppFactoryApp.kt, ui/theme/*, ui/components/* and app/build.gradle.kts first.

REQUIRED SHARED DESIGN SYSTEM — Lucky Glass with THIS app's Brand DNA:
- Keep ui/theme/Brand.kt, Color.kt (brand accents now read AppBrand), Theme.kt and Type.kt untouched (dark default #090B14, surfaces #171A2B/#202438, app-specific accent palette, light #F7F8FC/#FFFFFF/#EEF0F8, Vazirmatn). ScreenBackground already renders the app's motif (AppBrand.MOTIF) and GlassCard already applies AppBrand.CARD_STYLE/CardRadius.
- Reuse ScreenBackground, GlassCard, GradientButton, SoftChip, StatTile, EmptyState, SectionHeading, ScreenHeader and ArionAccountCard from ui/components. Do not create a second color system or switch to generic Material purple/white. Prefer Material icons from androidx.compose.material:material-icons-extended over emoji for navigation/actions; emojis are fine inside onboarding/empty illustrations.
- SIMPLE, CLEAN, CENTERED UI — ONLY TWO THEMES: dark glass (default) or light (toggle persisted). Delete the starter "STARTER_PREVIEW" screen completely and build the real product in this simple shell:
  * Use ThemeHeader, ThemeNavBar, ThemeActionHost and AppInfoHeader from ui/components/ThemeShells.kt. ThemeHeader is a clean compact header with app name and theme toggle. ThemeNavBar is a clean Lucky Glass frosted-glass bottom dock with evenly centered items and an animated active pill; ALWAYS use ThemeNavBar (never build a custom flat/opaque nav bar, never align/stretch items to one side). ThemeActionHost is an inline full-width primary button. NEVER place a floating/FAB/sticky button over content or bottom navigation and never add two bottom layers; content needs at least 104dp bottom padding above the bottom nav dock.
  * Keep everything centered and balanced (RTL): headings/buttons/empty states centered or naturally aligned, consistent 16–20dp horizontal padding, no text stretched to the right edge, no clutter, no busy patterns. Use soft glass cards with generous spacing.
  * Settings screen: start with ONLY the app icon + app name (AppInfoHeader) at the top; put ARION account/branding and ad/other options in a separate clean section/card (or modal), not crowded into the main screen. Never show theme/motif/layout names or 'Lucky Glass' anywhere in UI.
  * Include BOTH ad slots on the home screen without exception: ArionAdSlot(placement = "home_native") AND TapsellAdSlot(placement = "home_native") (non-blocking; they render only when configured).
- Every screen uses the dark/light palette via MaterialTheme; the theme toggle must call onToggleTheme (persisted by ThemePreference in MainActivity). Include the toggle in the app header or settings. Never remove AppIntro or the ARION wiring from MainActivity / AppFactoryApp.
- Only one primary GradientButton per screen; cards use GlassCard; inputs use rounded 14dp surfaces; shapes follow the Brand corner radius (18–26dp cards, 14–18dp buttons/inputs, pill chips). Respect RTL, 360dp width, 48dp touch targets, status/navigation bar insets (use statusBarsPadding / navigationBarsPadding / imePadding so nothing hides behind system bars or the keyboard).

REQUIRED ARION ECOSYSTEM INTEGRATION (already initialized in AppFactoryApp via BuildConfig):
- DO NOT remove or weaken: AppFactoryApp.kt (ARION.initialize once with BuildConfig.ARION_API_KEY/ARION_APP_ID/ARION_BASE_URL; autoTrackSessions=true; autoTrackAppOpen=true), MainActivity.kt (AppIntro + theme persistence + ARIONIdentity.handleRedirect in onCreate/onNewIntent), the OAuth redirect intent-filter in AndroidManifest, ArionAccountCard/ArionBrand/ArionSupportCard/ArionMaintenanceNotice/ArionAdSlot/ArionCloudSync helpers under ui/components, Lucky Glass theme files, arion-sdk.aar dependency, and package/applicationId.
- Keep AppIntro (loading intro with app icon/name, tagline, ARION logo/name, "Powered by ARION" and the exact expansion "ARION (Amiraligrr Resource & Intelligence Operations Network)") visible for ~2s on launch; MainActivity already owns it.
- In Settings/About include a subtle, well-integrated Persian attribution line: «ساخته‌شده توسط خط تولید خودکار اپلیکیشن Amiraligrr». Do not force an identical intrusive footer on every screen.
- GIVE THIS APP ITS OWN CATEGORY-APPROPRIATE VISUAL IDENTITY: category, audience and purpose must drive color palette, content density, typography hierarchy and interaction patterns. Liquid Glass is a quality reference, NOT a theme to copy into every app. A finance app must feel trustworthy/financial, travel apps travel-oriented, productivity fast/clear, games playful, editors professional. Avoid one universal template look.
- In Settings/About (or a clearly reachable profile section) render ArionAccountCard(dark = dark), ArionOurAppsCard(dark = dark) ("Our other apps" catalog from ARION) and ArionSupportCard(dark = dark). ArionAccountCard provides "ورود با ARION", signed-in profile/avatar/logout, portal & admin links and the official ARIONBrandingView with exact "Powered by ARION" and the exact expansion "ARION (Amiraligrr Resource & Intelligence Operations Network)". Do not build your own ARION phone/password form. The app must work offline and without signing in.
- Call ARION.screen("...") on screen changes and ARION.track("...", mapOf(...)) for meaningful user actions (e.g. item_created, item_completed, theme_changed). The SDK automatically records daily app_open, app_close, session_start and session_end — never disable them and never duplicate app_open manually.
- After key actions call ARION.record("app_action", mapOf("action" to "...", "target" to "...", "metadata" to mapOf(...))) inside runCatching; never let ARION failures crash or block UI. Record at least the main create/save/delete/complete actions with stable action names. Never put owner/admin credentials in the app.
- Include ArionMaintenanceNotice() on the main surface and ALWAYS reserve clean non-blocking ad areas on the home screen using BOTH ArionAdSlot(placement = "home_native") and TapsellAdSlot(placement = "home_native") (every app, no exception). They only render when configured; never remove or hide them. Respect ARION remote config with safe defaults (maintenance_mode/maintenance_message, feature_flags, branding). If ads are unavailable continue normally. Do not call non-/sdk endpoints.
- When the app stores user data locally and ARIONIdentity.isSignedIn() is true, use ArionCloudSync (backed by ARIONIdentity.syncCloud) for optional best-effort app-scoped cloud sync; failures must be silent and never block local storage. If the app has its own login/user id, call ARION.identify(localUserId) after login.
- For apps with their own server/admin: keep own logs and also post daily app_open via /sdk/app-open (or SDK) and support Login with ARION per the AppFactory ARION rulebook.

STORE COMPLIANCE (Myket + Cafe Bazaar rules — mandatory):
- Do NOT add Bazaar/Play/other-market intent filters, downloads or package checks; Myket rejects apps with other-market install intents. Only ARION OAuth redirect scheme is allowed.
- No misleading claims, fake install/rating counts, fake reviews or "best/#1" claims in UI/copy. No hidden tracking/analytics wording; no background location/SMS/call-log/contacts permissions unless strictly required by the core feature and explained.
- In-app purchases must follow the official store billing SDK/rules; never add external payment links, crypto payments or card-number forms. No bonuses/rewards that require payment outside the store.
- No adult, gambling, crypto-mining, piracy, malware, deceptive ads or fake system alerts. Ads must be clearly labeled and non-blocking (use ARION ad slot / configured network with test-safe defaults).
- App must launch without login, handle offline gracefully, respect RTL/Persian, target modern Android, use adaptive icon assets and provide accurate store description. Never copy another app's brand/logo or impersonate a company.

PRODUCT QUALITY BAR (this is what separates a real product from a demo):
1. COMPLETE, REAL FUNCTIONALITY — Persian, RTL, genuinely useful. Every button, chip, dialog and navigation target must work and change real persisted state. No dead UI, no "coming soon"/"به زودی", no lorem ipsum, no fake numbers or starter preview text. All lists, filters, totals and stats must be computed from real user data and show honest empty states when there is none.
2. REAL FEATURE FIDELITY — If the product mentions map / نقشه / شهر / مسیر / موقعیت / مکان / route / location, you MUST render a real interactive OpenStreetMap map using OsmMapView from ui/components/MapKit.kt (markers, zoom/pan, real tiles + tile cache, OpenStreetMap attribution). NEVER draw a fake map, roads, river or pins with Canvas. If you need charts, draw real charts from real user data; if you need dates/numbers, parse and format Persian digits properly. Never fake a core feature with decoration.
3. First-session win in under 60 seconds with sensible defaults, inline validation, keyboard/IME-safe forms, and safe delete confirmation/undo.
4. Persist real user data locally (SharedPreferences/JSON via org.json or filesDir) and restore on relaunch. Support create, edit, delete, search/filter/sort where meaningful, and handle empty / validation-error / confirmation states.
5. 4–5 purposeful screens: bespoke home/overview, core create/edit flow, detail/history or map/visual screen, settings/about (with ArionAccountCard/ArionOurAppsCard/ArionSupportCard). Include a compact "دربارهٔ برنامه" with app icon+name (AppInfoHeader), version, offline/privacy statement and simple ARION attribution; keep ARION/ad details in a separate clean section/card, not crowded; do not display internal theme names. If the app has only 3 screens, each must be rich and deep.
6. Keep the UI simple, calm and premium: subtle motif background from ScreenBackground, clear hierarchy, short helper text, generous spacing, cohesive iconography, tasteful motion (no jank), no overflow on 360dp, no overlapping text anywhere. Bottom area must be clean: solid ThemeNavBar with navigationBarsPadding, no translucent content bleeding behind it, no button/FAB overlapping nav or content, content scrolls with enough bottom padding. When in doubt choose the simpler layout.

AVAILABLE LIBRARIES (already in app/build.gradle.kts): Jetpack Compose Material3, material-icons-extended, osmdroid (com.openstreetmap map), org.json (Android built-in). Do not add or remove Gradle dependencies.
IMPLEMENTATION RULES:
- START FROM AppContent.kt and replace the entire STARTER_PREVIEW screen with the real product; split screens/data into up to 6 new Kotlin files under the app package (total ≤ 8 files you touch, roughly ≤ 1,600 lines). Do not add tests, README, CI, libraries or modules. Do not rename the package or remove arion-sdk from Gradle.
- Modify existing files rather than rebuilding the scaffold. Do NOT run Gradle builds yourself and NEVER launch Android emulators/AVDs (no 'emulator -avd', no 'qemu-system', no 'adb emu', no device-test scripts) — the host runner compiles and tests on Genymotion only. Do not use sudo, leave the workspace, or ask questions.
- Read the existing AppContent.kt, BUILD_SPEC.md, DESIGN_DNA.md, Brand.kt, Common.kt, MapKit.kt and ArionAccountCard.kt before editing.
- Finish in one pass with complete, compiling code and reply with: files changed, exact user flow, ARION events/records added, and any limitation.`;
}

async function askPlan(opencode: OpencodeClient, config: ReturnType<ConfigStore['get']>, build: BuildRecord, report: unknown): Promise<BuildPlan> {
  const candidate = getCandidate(build.candidateId);
  if (!candidate) throw new Error('کاندید پیدا نشد');
  const existingNames = Array.from(new Set(listBuilds(120).map(item => String((item.plan as Record<string, unknown> | null)?.appName || '')).filter(Boolean))).slice(-40);
  const prompt = `You are AppFactory's Product Planner. Turn this APPROVED opportunity into a precise Android MVP specification, a distinctive design direction, and an owner-visible build prompt.

<candidate>
${JSON.stringify({ title: candidate.title, concept: candidate.concept, problem: candidate.problem, targetUsers: candidate.targetUsers, solution: candidate.solution, gaps: candidate.gaps, differentiators: candidate.differentiators, complexity: candidate.complexity, monetization: candidate.monetization }, null, 2)}
</candidate>

<research_report>
${report ? JSON.stringify(report, null, 2).slice(0, 18_000) : 'No stored report; rely on candidate fields.'}
</research_report>

<existing_app_names>
${JSON.stringify(existingNames)}
</existing_app_names>

Rules:
- All human-readable values and the buildPrompt MUST be in fluent Persian (Farsi). JSON keys stay English.
- Build a genuinely useful v1: a recurring real job, a clear first-session win, and data the user will want to keep. Reject decorative or one-off toy ideas. The app must still be useful offline, with no account.
- Design 4–5 purposeful screens: a bespoke home/overview, one core create/edit flow, one detail/history/visual screen (e.g. real map or chart where relevant), and a compact settings/about screen that includes Login with ARION and "Powered by ARION". Keep scope realistic but complete; the coding agent can write ~1,600 lines across 8 files.
- THEME SELECTION: only two clean themes are allowed — themeId "dark-glass" (dark glassy, default) or "light" (clean light). Every app supports both palettes with a persisted toggle; themeId selects the default. No weird/colorful/fancy themes, no busy patterns and never display theme/motif names in UI. designDirection must be a short Persian description of a simple, clean, centered design.
${themeCatalogPrompt()}
- category must be one of: game, utility, productivity, lifestyle, education, finance, health, social, entertainment, other.
- The first screen must have a real primary action and real product sections, not only a welcome message. Include ARION monitoring: the coding agent tracks screen views/actions and records key actions as app_action records.
- REAL FEATURES ONLY: never plan fake or decorative implementations. If the app concept involves a map, routes, places or location, explicitly require OsmMapView (osmdroid + OpenStreetMap tiles, markers, zoom, tile cache) in the buildPrompt and forbid a drawn canvas map. Same for charts/data: real calculations over real stored data. Define exact fields, validation, edit/delete/undo, search/filter, empty states and persistence in buildPrompt.
- Avoid duplicates of existing ideas, names and generic clones. Existing app names (do not reuse): ${JSON.stringify(existingNames)}. Every screen must earn its place; keep scope tight enough to compile cleanly, but rich enough to feel finished.
- CATEGORY-SPECIFIC PRODUCT IDENTITY: the design direction, palette, typography hierarchy and content must fit this product's category, audience and purpose. Do not reuse one universal template look across apps; Liquid Glass is only a quality reference. A finance app should feel financial, a travel app travel-oriented, a productivity app fast/clear, a game playful, a media editor professional.
- The buildPrompt must require subtle attribution in Settings/About: «ساخته‌شده توسط خط تولید خودکار اپلیکیشن Amiraligrr» and must not remove ARION/Tapsell wiring or ad slots.
- storeDescription must be a concise, clean Persian store listing (120–180 words, max ~1400 characters) suitable for Myket/Cafe Bazaar: a short hook, who it is for, key benefits, privacy/offline promise, and a clear call to action. Avoid excessive emojis (at most 0–3 subtle ones; preferably none). Do NOT write long walls of text (Myket rejects/flags overly long copy). No false claims, no fake install counts, no medical/legal guarantees. Use \n for line breaks inside JSON strings; never put a literal newline inside a string.
- The buildPrompt must be a complete Persian brief for the coding agent: product goal, users, exact screen-by-screen flows, data model, empty/error states, persistence, theme requirements, RTL/font rules, acceptance criteria, and explicit non-goals. It must not contain secrets.
- appName must be a SHORT, memorable product name: 2–3 words and at most 24 Persian characters, no colon, dash, subtitle or tagline (e.g. «خرج سفر», «همراه دارو»). Put the descriptive subtitle only in tagline and storeDescription. This same short name is shown in the launcher and registered in ARION.
- packageName MUST start with amiraligrr.appfactory. (valid lowercase package), e.g. amiraligrr.appfactory.travelexpense.
${genomeBuildBlock() ? `\n${genomeBuildBlock()}\n` : ''}
- Return ONLY one valid JSON object, with no markdown fence and no text before/after it. Escape double quotes and newlines inside strings correctly:
{"appName":"...","packageName":"...","tagline":"...","targetAudience":"...","problem":"...","solution":"...","coreFeatures":["..."],"screens":[{"name":"...","purpose":"..."}],"dataStorage":"...","monetization":"...","permissions":["..."],"mvpFeatures":["..."],"acceptanceCriteria":["..."],"themeId":"dark-glass","designDirection":"دارک شیشه‌ای ساده، تمیز و وسط‌چین — ...","palette":["#8B5CF6","#00D9FF"],"designDNA":{"mood":"آرام، تیره و شیشه‌ای","motif":"aurora","cardStyle":"glass","layout":"simple","cornerRadius":24},"category":"travel","storeDescription":"توضیحات کوتاه و جذاب فروشگاه با ایموجی، حدود ۱۲۰ تا ۱۸۰ کلمه (حداکثر ۱۴۰۰ کاراکتر)","buildPrompt":"..."}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const session = await opencode.createSession({ title: `AppFactory Planner · ${candidate.title.slice(0, 50)}${attempt ? ' · retry' : ''}`, role: 'product_planner', agent: 'appfactory-planner' });
      const chat = await opencode.prompt(session, attempt === 0
        ? prompt
        : `${prompt.slice(0, 9_000)}\n\nپاسخ قبلی کامل یا JSON معتبر نبود. این بار فقط یک شیء JSON کامل و بسته با همهٔ کلیدهای خواسته‌شده برگردان. storeDescription را کوتاه (حداکثر ۱۸۰ کلمه / ۱۴۰۰ کاراکتر) و buildPrompt را حداکثر ۱۲۰۰ کلمه بنویس. هیچ متن اضافه‌ای بیرون JSON ننویس.`, { timeoutMs: config.opencode.analysisTimeoutMs });
      try {
        return parsePlanText(chat.text);
      } catch (err) {
        logger.warn('planner response was not valid JSON', { attempt, error: (err as Error).message, preview: chat.text.slice(0, 400) });
        if (attempt === 1) return fallbackPlan(candidate, build.id, report);
      }
    } catch (err) {
      logger.warn('planner attempt failed', { attempt, error: (err as Error).message });
      if (attempt === 1) return fallbackPlan(candidate, build.id, report);
    }
  }
  return fallbackPlan(candidate, build.id, report);
}

function safeFolderName(input: string): string {
  const clean = input.replace(/[\/:*?"<>|\r\n]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
  return clean || 'AppFactoryApp';
}

function appEmoji(plan: BuildPlan): string {
  const text = `${plan.appName} ${plan.tagline} ${plan.problem}`;
  if (/دارو|سلامت|پزشک|درمان|بیمار/.test(text)) return '💊';
  if (/قرعه|هدیه|جشن|دورهمی/.test(text)) return '🎁';
  if (/مالی|هزینه|بودجه|پول|خرید/.test(text)) return '💸';
  if (/یادگیر|درس|دانش|آموزش/.test(text)) return '📚';
  if (/سفر|مسیر|گردش/.test(text)) return '🧭';
  if (/کار|بهره|زمان|برنامه/.test(text)) return '⚡';
  return '✨';
}

function composeStoreDescription(plan: BuildPlan): string {
  const emoji = appEmoji(plan);
  const features = (plan.mvpFeatures || plan.coreFeatures || []).map(feature => `✨ ${feature}`).join('\n');
  const screens = (plan.screens || []).map((screen, index) => `📱 **${screen.name}** — ${screen.purpose}`).join('\n');
  const base = plan.storeDescription?.trim() || `${plan.solution}\n\n${plan.problem}`;
  return `${emoji} **${plan.appName}** — ${plan.tagline}

${base}

## چرا ${plan.appName}؟ ${emoji}
${features}

## یک تجربهٔ ساده و دلنشین ${emoji}
${screens}

## حریم خصوصی و آفلاین 🔒
همهٔ اطلاعات تو روی گوشی خودت می‌ماند. برای استفاده از قابلیت‌های اصلی به حساب کاربری، ثبت‌نام یا اینترنت نیازی نیست. هیچ داده‌ای فروخته یا ردیابی نمی‌شود.

## برای چه کسانی؟ 🎯
${plan.targetAudience || 'هر کسی که دنبال یک ابزار ساده، سریع و قابل‌اعتماد است.'}

📲 همین حالا نصب کن و اولین قدم را در کمتر از یک دقیقه بردار.`;
}

function buildArionExportDoc(plan: BuildPlan, packageName: string, meta: Record<string, unknown>): string {
  const appId = String(meta.appId || '');
  const baseUrl = String(meta.baseUrl || 'https://arion.amiraligrr.ir/api/v1');
  const redirectUri = String(meta.redirectUri || `arion-${packageName.toLowerCase()}://oauth/callback`);
  const schemaName = String(meta.schemaName || 'app_action');
  const modules = Array.isArray(meta.enabledModules) ? meta.enabledModules.map(String).join(', ') : 'analytics, records, remote_config, branding, error_reports, cloud_sync';
  return `# ARION Integration — ${plan.appName}

> این فایل برای اپ تولیدشده در AppFactory ساخته شده است. اتصال ARION به‌صورت خودکار در APK قرار گرفته است؛ این سند قواعد و چک‌لیست نگهداری آن است.

## هویت اپ در ARION
| فیلد | مقدار |
| --- | --- |
| App Name | ${plan.appName} |
| Package | \`${packageName}\` |
| App ID | \`${appId}\` |
| Base URL | \`${baseUrl}\` |
| OAuth Redirect URI | \`${redirectUri}\` |
| OAuth Client ID | \`${String(meta.oauthClientId || `arion_app_${appId}`)}\` |
| Record Schema | \`${schemaName}\` |
| Modules | ${modules} |

کلید عمومی (\`X-ARION-Key\`) داخل APK با BuildConfig تزریق شده است و **کلید خصوصی یا اطلاعات مالک هرگز در اپ نیست**.

## قواعد الزامی ARION
1. **راه‌اندازی یک‌باره:** \`ARION.initialize(...)\` فقط در \`Application.onCreate()\` با \`BuildConfig.ARION_API_KEY\`، \`BuildConfig.ARION_APP_ID\` و \`BuildConfig.ARION_BASE_URL\` صدا زده می‌شود.
2. **App opens و Sessions:** SDK با \`autoTrackAppOpen = true\` و \`autoTrackSessions = true\`، رویدادهای روزانهٔ \`app_open\`، \`app_close\`، \`session_start\` و \`session_end\` را خودکار ثبت می‌کند؛ آن‌ها را غیرفعال یا دستی تکرار نکنید. اپ‌های دارای سرور/پنل اختصاصی باید علاوه بر لاگ‌های خودشان، \`app_open\` روزانه را با \`POST /sdk/app-open\` یا SDK به ARION هم بفرستند.
3. **رویدادها:** \`ARION.screen("...")\` برای صفحه‌ها و \`ARION.track("...", mapOf(...))\` برای اقدام‌های مهم.
4. **رکوردها:** برای اقدام‌های کلیدی \`ARION.record("${schemaName}", mapOf("action" to "...", "target" to "...", "metadata" to mapOf(...)))\` داخل \`runCatching\`؛ هرگز UI را قفل نکنید.
5. **ورود با ARION:** فقط OAuth 2.0 Authorization Code + PKCE S256 از طریق \`ARIONIdentity.login\`؛ فرم رمز/شمارهٔ ARION نسازید و client secret را در اپ قرار ندهید. \`ARIONIdentity.handleRedirect(intent)\` در \`onCreate\` و \`onNewIntent\` و intent-filter با scheme \`${redirectUri.split('://')[0]}\` الزامی است. پس از ورود، اتصال نصب با \`/sdk/identity/link\` خودکار انجام می‌شود.
6. **برندینگ:** متن دقیق \`Powered by ARION\` با \`ARIONBrandingView\` در صفحهٔ درباره/تنظیمات همیشه در دسترس باشد؛ ترجمه/کوتاه‌نویسی مجاز نیست.
7. **Remote Config و پشتیبانی:** مقادیر \`maintenance_mode\`/\`maintenance_message\` را با پیش‌فرض امن بخوانید؛ \`ArionSupportCard\` برای تیکت پشتیبانی و لینک‌های پرونده/پنل مالک (فقط برای نقش admin) فعال باشد.
8. **امنیت:** هیچ endpoint غیر از \`/sdk/*\` از اپ صدا زده نمی‌شود؛ هیچ توکن مالک، رمز، API key خصوصی یا مشاهدات حساس در APK/لاگ/تلگرام نباشد.
9. **کاربر مسدود:** حساب‌های مسدودشده توسط ARION در همهٔ اپ‌های متصل مسدود می‌مانند؛ در اپ‌های دارای ورود ARION، خطای \`account_banned\` را نمایش دهید و دسترسی را متوقف کنید.

## چک‌لیست تأیید
- [ ] اپ با اینترنت قطع (airplane mode) بدون کرش اجرا می‌شود.
- [ ] در داشبورد ARION وضعیت اتصال Connected و ماژول‌ها تأیید می‌شوند.
- [ ] \`app_open\`، \`session_start\` و \`screen_view\` در Analytics ثبت می‌شوند.
- [ ] حداقل یک \`${schemaName}\` در Record Explorer ثبت می‌شود.
- [ ] ورود با ARION، بازگشت به اپ با \`${redirectUri}\` و اتصال حساب کار می‌کند.
- [ ] برندینگ \`Powered by ARION\` در About/Settings دیده می‌شود.
- [ ] هیچ secret مالک/سرور در APK یا سورس وجود ندارد.

راهنمای کامل و قانون‌نامه: \`docs/ARION_INTEGRATION.md\` در مخزن AppFactory و راهنمای تولیدشده در ARION (\`/apps/{id}/ai-instructions\`).
`;
}

async function applyLauncherIcon(workspace: string, plan: BuildPlan, token: string, runnerUrl: string): Promise<string | null> {
  try {
    const response = await globalThis.fetch(`${runnerUrl.replace(/\/$/, '')}/icon`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-appfactory-token': token },
      body: JSON.stringify({ workspace, appName: plan.appName, colors: (plan.palette || []).join(','), category: plan.category || '' }),
      signal: AbortSignal.timeout(150_000),
    });
    const data = await response.json() as { ok?: boolean; iconPath?: string; error?: string };
    if (!response.ok || !data.ok || !data.iconPath) throw new Error(data.error || 'icon generation failed');
    return data.iconPath;
  } catch (err) {
    logger.warn('launcher icon generation failed', { error: (err as Error).message });
    return null;
  }
}

function kotlinString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$');
}

function setBuildConfigField(content: string, name: string, value: string): string {
  // Gradle buildConfigField expects a Java source expression, so the Kotlin
  // DSL string must contain an escaped quoted Java string literal.
  const field = `buildConfigField("String", "${name}", "\\"${kotlinString(value)}\\"")`;
  const pattern = new RegExp(`buildConfigField\\("String", "${name}", "(?:[^"\\\\]|\\\\.)*"\\)`);
  if (pattern.test(content)) return content.replace(pattern, field);
  if (/defaultConfig\s*\{/.test(content)) {
    return content.replace(/defaultConfig\s*\{/, match => `${match}\n        ${field}`);
  }
  return content;
}

export function patchArionBuildConfig(workspace: string, reg: ArionRegistration): void {
  const file = path.join(workspace, 'app', 'build.gradle.kts');
  if (!fs.existsSync(file)) throw new Error('app/build.gradle.kts برای تزریق تنظیمات ARION پیدا نشد');
  let content = fs.readFileSync(file, 'utf8');
  content = setBuildConfigField(content, 'ARION_API_KEY', reg.clientApiKey);
  content = setBuildConfigField(content, 'ARION_APP_ID', reg.appId);
  content = setBuildConfigField(content, 'ARION_BASE_URL', reg.baseUrl);
  content = setBuildConfigField(content, 'ARION_REDIRECT_URI', reg.redirectUri);
  content = setBuildConfigField(content, 'ARION_OAUTH_CLIENT_ID', reg.oauthClientId || `arion_app_${reg.appId}`);
  if (!content.includes('"ARION_API_KEY"') || !content.includes(reg.appId)) {
    throw new Error('تزریق BuildConfig ARION در app/build.gradle.kts ناموفق بود');
  }
  fs.writeFileSync(file, content);
}

function injectTapsellBuildConfig(workspace: string, pkg: string, configStore: ConfigStore): void {
  try {
    const secrets = configStore.getSecrets();
    const map = JSON.parse(secrets.providerSecrets || '{}') as Record<string, Record<string, string>>;
    const keys = map[`${pkg.toLowerCase()}:tapsell`] || {};
    const file = path.join(workspace, 'app', 'build.gradle.kts');
    if (!fs.existsSync(file) || !keys.appKey) return;
    let content = fs.readFileSync(file, 'utf8');
    const mapping: Array<[string, string]> = [
      ['TAPSELL_APP_KEY', keys.appKey || ''],
      ['TAPSELL_BANNER_ZONE_ID', keys.bannerZoneId || ''],
      ['TAPSELL_NATIVE_ZONE_ID', keys.nativeZoneId || ''],
      ['TAPSELL_REWARDED_ZONE_ID', keys.rewardedZoneId || ''],
    ];
    for (const [name, value] of mapping) content = setBuildConfigField(content, name, value);
    fs.writeFileSync(file, content);
  } catch (err) { logger.warn('could not inject Tapsell keys', { error: (err as Error).message }); }
}

function parseRedirectUri(uri: string): { scheme: string; host: string; path: string } | null {
  const match = uri.trim().match(/^([a-z][a-z0-9+.-]*):\/\/([^/?#]+)(\/[^?#]*)?$/i);
  if (!match) return null;
  return { scheme: match[1], host: match[2], path: match[3] || '/callback' };
}

/**
 * Deterministically keep the OAuth redirect intent-filter aligned with the
 * registered ARION redirect URI, even if the coding agent edited the manifest.
 */
export function patchArionManifest(workspace: string, redirectUri: string): void {
  const file = path.join(workspace, 'app', 'src', 'main', 'AndroidManifest.xml');
  if (!fs.existsSync(file)) throw new Error('AndroidManifest.xml پیدا نشد');
  const parsed = parseRedirectUri(redirectUri);
  if (!parsed) throw new Error(`ARION redirect URI نامعتبر است: ${redirectUri}`);
  let content = fs.readFileSync(file, 'utf8');
  const dataTag = `<data android:scheme="${parsed.scheme}" android:host="${parsed.host}" android:path="${parsed.path}" />`;
  const dataPattern = /<data\b[^>]*android:scheme="[^"]*"[^>]*\/>/;
  if (dataPattern.test(content)) {
    content = content.replace(dataPattern, dataTag);
  } else if (!content.includes(`android:scheme="${parsed.scheme}"`)) {
    const filter = `\n            <intent-filter>\n                <action android:name="android.intent.action.VIEW" />\n\n                <category android:name="android.intent.category.DEFAULT" />\n                <category android:name="android.intent.category.BROWSABLE" />\n\n                ${dataTag}\n            </intent-filter>`;
    const activityClose = /(<activity[^>]*android:name="\.MainActivity"[\s\S]*?)(<\/activity>)/;
    if (activityClose.test(content)) content = content.replace(activityClose, `$1${filter}\n        $2`);
    else throw new Error('MainActivity در AndroidManifest.xml برای intent-filter بازگشت OAuth پیدا نشد');
  }
  if (!content.includes('android:launchMode="singleTask"')) {
    content = content.replace(/(<activity[^>]*android:name="\.MainActivity")/, '$1 android:launchMode="singleTask"');
  }
  if (!content.includes(`android:scheme="${parsed.scheme}"`)) {
    throw new Error('ثبت scheme بازگشت OAuth در AndroidManifest.xml ناموفق بود');
  }
  fs.writeFileSync(file, content);
}

function readWorkspaceArion(workspace: string): ArionRegistration | null {
  try {
    const file = path.join(workspace, 'arion.json');
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as ArionRegistration;
    if (parsed?.appId && parsed?.clientApiKey && parsed?.baseUrl) return parsed;
  } catch { /* ignore */ }
  return null;
}

function readKotlinSources(workspace: string): string {
  const root = path.join(workspace, 'app', 'src', 'main', 'java');
  try {
    return walkFiles(root, new Set(['.kt', '.java'])).map(file => fs.readFileSync(file, 'utf8')).join('\n');
  } catch { return ''; }
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Hard requirements that must remain in every generated app. */
export function integrationGaps(workspace: string, packageName: string): string[] {
  const gaps: string[] = [];
  const pkg = packageName.trim().toLowerCase();
  const all = readKotlinSources(workspace);
  const productSources = (() => {
    const root = path.join(workspace, 'app', 'src', 'main', 'java');
    try {
      return walkFiles(root, new Set(['.kt', '.java']))
        .filter(file => !file.includes(`${path.sep}ui${path.sep}components${path.sep}`))
        .map(file => fs.readFileSync(file, 'utf8'))
        .join('\n');
    } catch { return ''; }
  })();
  const manifest = (() => { try { return fs.readFileSync(path.join(workspace, 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8'); } catch { return ''; } })();
  const gradle = (() => { try { return fs.readFileSync(path.join(workspace, 'app', 'build.gradle.kts'), 'utf8'); } catch { return ''; } })();
  const mainActivity = (() => { try { return fs.readFileSync(path.join(workspace, 'app', 'src', 'main', 'java', 'com', 'example', 'myapplication', 'MainActivity.kt'), 'utf8'); } catch { return ''; } })() || all;
  const appClass = (() => { try { return fs.readFileSync(path.join(workspace, 'app', 'src', 'main', 'java', 'com', 'example', 'myapplication', 'AppFactoryApp.kt'), 'utf8'); } catch { return ''; } })() || all;
  const isMain = /ARIONIdentity\.handleRedirect/.test(mainActivity) && /AppIntro\s*\(/.test(mainActivity);
  if (!appClass.includes('ARION.initialize(')) gaps.push('ARION.initialize در AppFactoryApp.kt');
  if (/autoTrackAppOpen\s*=\s*false|autoTrackSessions\s*=\s*false/.test(appClass)) gaps.push('فعال‌بودن autoTrackAppOpen و autoTrackSessions برای app_open روزانه و session/play time');
  if (!isMain) gaps.push('ARIONIdentity.handleRedirect و نمایش AppIntro در MainActivity');
  if (!/AppIntro\s*\(/.test(all)) gaps.push('نمایش AppIntro در MainActivity');
  if (!/ArionAccountCard\s*\(/.test(all)) gaps.push('ArionAccountCard با ورود ARION و ARIONBrandingView');
  if (!/ArionSupportCard\s*\(/.test(all)) gaps.push('ArionSupportCard برای پشتیبانی ARION');
  if (!/ARIONBrandingView|ArionBrand\s*\(/.test(all) || !all.includes('Powered by ARION')) gaps.push('برندینگ رسمی Powered by ARION');
  if (!/ArionMaintenanceNotice\s*\(|ARION\.config\./.test(all)) gaps.push('خواندن Remote Config / نمایش ArionMaintenanceNotice با پیش‌فرض‌های امن');
  if (!all.includes('ARIONIdentity.syncCloud') && !all.includes('ArionCloudSync')) gaps.push('قابلیت اختیاری Cloud Sync با ARIONIdentity.syncCloud');
  if (!all.includes('Amiraligrr Resource & Intelligence Operations Network')) gaps.push('مخفف کامل ARION (Amiraligrr Resource & Intelligence Operations Network) کنار برند ARION');
  if (!/ArionAdSlot\s*\(/.test(productSources)) gaps.push('پشتیبانی تبلیغات ARION با ArionAdSlot("home_native") در صفحهٔ اصلی');
  if (!/TapsellAdSlot\s*\(/.test(productSources)) gaps.push('جایگاه تبلیغات تپسل با TapsellAdSlot("home_native") در صفحهٔ اصلی (برای همهٔ اپ‌ها الزامی است)');
  if (!all.includes('LuckyGlass')) gaps.push('پالت و تم Lucky Glass / Aurora Violet-Cyan');
  if (!all.includes('ThemePreference')) gaps.push('ذخیره‌سازی تم روشن/تاریک با ThemePreference');
  if (!all.includes('AppOnboarding(')) gaps.push('آنبوردینگ آموزشی و معرفی اپ (AppOnboarding)');
  const onboardingFile = (() => { try { return fs.readFileSync(path.join(workspace, 'app', 'src', 'main', 'java', 'com', 'example', 'myapplication', 'ui', 'components', 'AppOnboarding.kt'), 'utf8'); } catch { return ''; } })() || all;
  if (!/ورود با ARION/.test(onboardingFile) || !/launchArionLogin/.test(onboardingFile)) gaps.push('گزینهٔ «ورود با ARION» در صفحهٔ آنبوردینگ');
  if (!all.includes('ArionOurAppsCard(')) gaps.push('بخش «اپ‌های دیگر ما» از کاتالوگ ARION (ArionOurAppsCard)');
  if (!/loginWithLauncher/.test(all) || !all.includes('ArionOAuthActivity')) gaps.push('ورود با ARION از طریق WebView داخلی (ArionOAuthActivity + loginWithLauncher)');
  if (!manifest.includes('ArionOAuthActivity')) gaps.push('ثبت ArionOAuthActivity در AndroidManifest');
  if (!/onToggleTheme/.test(all)) gaps.push('کلید تغییر تم روشن/تاریک');
  const expectedScheme = `arion-${pkg}`;
  if (!manifest.includes(`android:scheme="${expectedScheme}"`) || !manifest.includes('android:host="oauth"') || !manifest.includes('android:path="/callback"')) {
    gaps.push(`intent-filter بازگشت OAuth با scheme دقیق ${expectedScheme}://oauth/callback`);
  }
  if (!manifest.includes('android:launchMode="singleTask"')) gaps.push('launchMode="singleTask" برای Activity دریافت‌کنندهٔ OAuth');
  if (!new RegExp(`namespace\\s*=\\s*"${escapeRegex(pkg)}"`).test(gradle) || !new RegExp(`applicationId\\s*=\\s*"${escapeRegex(pkg)}"`).test(gradle)) {
    gaps.push(`namespace و applicationId برابر ${pkg}`);
  }
  if (!productSources.includes('ARION.track(') && !productSources.includes('ARION.screen(')) gaps.push('ثبت رویداد با ARION.track/ARION.screen در کد محصول برای مانیتورینگ');
  if (!/ARION\.record\(\s*"app_action"/.test(productSources)) gaps.push('ثبت رکورد app_action با ARION.record در کد محصول برای اقدام‌های کلیدی');
  if (!manifest.includes('android.permission.INTERNET')) gaps.push('مجوز INTERNET در AndroidManifest.xml');
  if (!all.includes('ساخته‌شده توسط خط تولید خودکار اپلیکیشن Amiraligrr')) gaps.push('اعتبار خط تولید در تنظیمات/درباره: «ساخته‌شده توسط خط تولید خودکار اپلیکیشن Amiraligrr»');
  if (!/libs\.arion-sdk\.aar|arion-sdk/.test(gradle)) gaps.push('وابستگی arion-sdk.aar در app/build.gradle.kts');
  return gaps;
}

function mapMentioned(plan: BuildPlan): boolean {
  const text = [
    plan.appName, plan.tagline, plan.problem, plan.solution, plan.designDirection,
    ...(plan.mvpFeatures || []), ...(plan.coreFeatures || []), ...(plan.screens || []).map(screen => `${screen.name} ${screen.purpose}`),
    plan.buildPrompt,
  ].join(' ');
  return /نقشه|نقشه‌|مسیریاب|موقعیت مکانی|مکان‌یاب|\bmap\b|\bmaps\b|openstreetmap|osmdroid|\broute\b|مسیر یابی|مسیریابی/i.test(text);
}

/** Static proof that the generated product is complete and real — not the starter or a fake demo. */
export function contentQualityGaps(workspace: string, plan: BuildPlan): string[] {
  const gaps: string[] = [];
  if (!workspace) return ['workspace پیدا نشد'];
  const root = path.join(workspace, 'app', 'src', 'main', 'java');
  const baseFiles = new Set(['AppFactoryApp.kt', 'MainActivity.kt', 'ArionOAuthActivity.kt']);
  let files: string[] = [];
  try { files = walkFiles(root, new Set(['.kt', '.java'])); } catch { /* ignore */ }
  const productFiles = files.filter(file => {
    const normalized = file.split(path.sep).join('/');
    if (normalized.includes('/ui/components/') || normalized.includes('/ui/theme/')) return false;
    return !baseFiles.has(path.basename(file));
  });
  const productSources = productFiles.map(file => fs.readFileSync(file, 'utf8')).join('\n');
  const allSources = files.map(file => fs.readFileSync(file, 'utf8')).join('\n');
  const productLines = productSources.split('\n').length;
  const composableCount = (productSources.match(/@Composable/g) || []).length;

  if (/STARTER_PREVIEW|پیش[‌\s]?نمایش قالب|starter_action/.test(allSources)) {
    gaps.push('صفحهٔ پیش‌نمایش قالب (STARTER_PREVIEW) هنوز با محصول واقعی جایگزین نشده است');
  }
  if (/\bTODO\b|\bFIXME\b|لورم ایپسوم|Lorem ipsum|به زودی|Coming soon|coming soon|not implemented/i.test(productSources)) {
    gaps.push('متن یا بخش ناتمام/نمونه (TODO، به زودی، لورم) در کد محصول وجود دارد');
  }
  if (productLines < 320 || composableCount < 4) {
    gaps.push(`کد محصول بسیار کم‌حجم است (${productLines} خط، ${composableCount} Composable)؛ اپ باید صفحه‌ها و منطق واقعی و کامل داشته باشد`);
  }
  if (!/getSharedPreferences|openFileOutput|FileOutputStream|writeText\(|filesDir|SharedPreferences|SQLiteOpenHelper|Room\.|JSONObject\(|\.put\(/.test(productSources)) {
    gaps.push('ذخیره‌سازی واقعی و ماندگار دادهٔ کاربر در کد محصول دیده نمی‌شود (SharedPreferences/JSON/فایل)');
  }
  if (!/ScreenBackground\s*[({]/.test(productSources) || !/GlassCard\s*\(/.test(productSources)) {
    gaps.push('طراحی محصول باید از ScreenBackground و GlassCard با هویت AppBrand استفاده کند');
  }
  if (mapMentioned(plan) && !/OsmMapView\s*\(|org\.osmdroid|TileSourceFactory|openstreetmap\.org|api\.mapbox|maps\.google\.com|MapView\s*\(/.test(allSources)) {
    gaps.push('این اپ به نقشهٔ واقعی نیاز دارد: باید از OsmMapView (osmdroid + کاشی‌های OpenStreetMap) استفاده کند؛ نقشهٔ نقاشی‌شده با Canvas یا نقشهٔ قطع‌شده قابل قبول نیست');
  }
  if (!/ThemeNavBar\s*\(/.test(productSources) || !/ThemeActionHost\s*\(/.test(productSources)) {
    gaps.push('ناوبری باید دقیقاً از ThemeNavBar شیشه‌ای و وسط‌چین و دکمهٔ اصلی از ThemeActionHost استفاده کند');
  }
  if (!/ThemeHeader\s*\(/.test(productSources)) {
    gaps.push('هدر باید از ThemeHeader استفاده کند');
  }
  // Catch hand-drawn canvas "maps" even when the plan wording was indirect.
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    if (/Canvas\s*\(/.test(source) && /(نقشه|خیابان|جاده|رودخانه|پارک|drawPath|drawLine)/i.test(source)) {
      if (!/org\.osmdroid|OsmMapView\s*\(/.test(allSources) && /(نقشه|drawPath\(\s*river|رودخانه|پارک)/i.test(source)) {
        gaps.push('نقشهٔ ساختگی با Canvas شناسایی شد؛ نقشه باید واقعی (OsmMapView/OpenStreetMap) باشد');
        break;
      }
    }
  }
  return gaps;
}

function qualityFixPrompt(gaps: string[], plan: BuildPlan): string {
  const scheme = `arion-${plan.packageName.toLowerCase()}`;
  return `این اپ باید کامل، واقعی و با اکوسیستم ARION و طراحی Lucky Glass + AppBrand سازگار باشد. موارد زیر در کد فعلی ناقص، ساختگی یا حذف شده‌اند:
${gaps.map(item => `- ${item}`).join('\n')}

موارد مربوط به کیفیت محصول/نقشه/کامل‌بودن را با پیاده‌سازی واقعی رفع کن (مثلاً برای نقشه از OsmMapView در ui/components/MapKit.kt با کاشی‌های واقعی OpenStreetMap استفاده کن، نه Canvas؛ صفحهٔ STARTER_PREVIEW را کامل با محصول واقعی جایگزین کن؛ داده‌ها را واقعاً ذخیره کن). تنظیمات/ماژول‌های ARION، تم، onboarding و امضای پکیج را حفظ کن:
1. AppFactoryApp.kt باید یک بار ARION.initialize(context = this, apiKey = BuildConfig.ARION_API_KEY, config = ARIONConfig(baseUrl = BuildConfig.ARION_BASE_URL, debugLogging = BuildConfig.DEBUG, autoTrackSessions = true, autoTrackAppOpen = true)) را صدا بزند (اگر کلید placeholder بود skip کند).
2. MainActivity باید AppIntro(appName, tagline, onFinished) را روی محتوا نشان دهد، ARIONIdentity.handleRedirect(intent) را در onCreate و onNewIntent صدا بزند و AppContent(dark, onToggleTheme) را با ThemePreference اجرا کند. ساختار AppContent.kt محصول اصلی را حفظ کن و آن را از صفر بازنویسی نکن.
2.5. یک آنبوردینگ AppOnboarding سه‌مرحله‌ای (معرفی اپ، آموزش شروع، آفلاین/ورود اختیاری ARION) با OnboardingPreference اضافه کن و ArionOAuthActivity + loginWithLauncher را برای ورود با ARION نگه دار. هیچ متن قابل‌مشاهده‌ای دربارهٔ مانیتورینگ/ردیابی ننویس. متن‌های خطا را در کارت/نوار مستقل با فاصله بگذار تا روی متن دیگر نیفتد.
3. صفحهٔ تنظیمات/درباره باید ArionAccountCard(dark = dark) و ArionSupportCard(dark = dark) را داشته باشد تا ورود با ARION، پشتیبانی، حساب/آواتار/نقش مدیر، متن دقیق «Powered by ARION» و مخفف دقیق «ARION (Amiraligrr Resource & Intelligence Operations Network)» با ARIONBrandingView در دسترس باشد. ArionMaintenanceNotice() و ArionAdSlot("home_native") را در سطح اصلی نگه دار.
4. Manifest باید دقیقاً intent-filter با scheme "${scheme}"، host "oauth" و path "/callback" و launchMode="singleTask" داشته باشد؛ namespace و applicationId باید "${plan.packageName}" بمانند.
5. تم باید دقیقاً Lucky Glass / Aurora Violet-Cyan باشد و تغییر تم روشن/تاریک ذخیره شود.
6. رویدادهای مهم را با ARION.track(...) یا ARION.screen(...) ثبت کن و برای اقدام‌های کلیدی ARION.record("app_action", mapOf("action" to "...", "target" to "...")) را صدا بزن. app_open و session_start/session_end توسط SDK خودکار است؛ آن‌ها را غیرفعال یا دستی تکرار نکن. ArionCloudSync باید در دسترس بماند. هیچ‌گاه کلید خصوصی یا اطلاعات مالک را در اپ قرار نده.
پس از اصلاح، فقط خلاصهٔ کوتاه تغییرات را بگو.`;
}

async function testBuildRunner(workspace: string, apkPath: string, packageName: string, token: string, runnerUrl: string, timeoutMs: number): Promise<{ ok: boolean; device: string | null; screenshots: string[]; overlaps: Array<{ pair: string; overlapPercent: number }>; error: string | null }> {
  try {
    const response = await globalThis.fetch(`${runnerUrl.replace(/\/$/, '')}/test`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-appfactory-token': token },
      body: JSON.stringify({ workspace, apkPath, packageName }),
      signal: AbortSignal.timeout(timeoutMs + 120_000),
    });
    const data = await response.json() as { ok?: boolean; device?: string; screenshots?: string[]; overlaps?: Array<{ pair: string; overlapPercent: number }>; error?: string };
    return { ok: Boolean(data.ok), device: data.device || null, screenshots: data.screenshots || [], overlaps: data.overlaps || [], error: data.error || null };
  } catch (err) {
    return { ok: false, device: null, screenshots: [], overlaps: [], error: (err as Error).message };
  }
}

async function initWorkspaceRepo(workspace: string, token: string, runnerUrl: string): Promise<void> {
  try {
    await globalThis.fetch(`${runnerUrl.replace(/\/$/, '')}/init`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-appfactory-token': token },
      body: JSON.stringify({ workspace }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch (err) {
    logger.warn('could not initialize build git repo', { error: (err as Error).message });
  }
}

async function callBuildRunner(workspace: string, token: string, runnerUrl: string, timeoutMs: number): Promise<{ ok: boolean; output: string; apkPath: string; durationMs: number; error?: string }> {
  let response: Response;
  try {
    response = await globalThis.fetch(`${runnerUrl.replace(/\/$/, '')}/build`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-appfactory-token': token },
      body: JSON.stringify({ workspace }),
      signal: AbortSignal.timeout(timeoutMs + 120_000),
    });
  } catch (err) {
    return { ok: false, output: '', apkPath: '', durationMs: 0, error: `build runner unavailable: ${(err as Error).message}` };
  }
  const text = await response.text();
  let data: { ok?: boolean; output?: string; apkPath?: string; durationMs?: number; error?: string } = {};
  try { data = JSON.parse(text); } catch { data = { error: text.slice(0, 500) }; }
  return { ok: Boolean(data.ok), output: data.output || '', apkPath: data.apkPath || '', durationMs: data.durationMs || 0, error: data.error };
}

export class BuildService {
  private controls = new Map<string, { cancelled: boolean; ocSessionId: string }>();

  constructor(
    private configStore: ConfigStore,
    private opencode: OpencodeClient,
    private queue: TaskQueue,
    private arion: ArionClient,
    private requests?: SecretRequestsService,
  ) {
    this.queue.register('build_app', task => this.execute(String(task.payload.buildId || ''), Boolean(task.payload.resume)));
  }

  start(candidateId: string, opts: { auto?: boolean } = {}): BuildRecord {
    const candidate = getCandidate(candidateId);
    if (!candidate) throw new Error('فرصت پیدا نشد');
    if (candidate.status !== 'approved') throw new Error('برای ساخت، ابتدا فرصت را تأیید کن');
    const active = activeBuildForCandidate(candidateId);
    if (active) return active;
    const build = createBuild(candidateId);
    this.queue.enqueue('build_app', { buildId: build.id }, { priority: 20, maxAttempts: 1 });
    addBuildEvent(build.id, 'info', 'queued', 'ساخت در صف قرار گرفت. هوش مصنوعی در حال آماده‌سازی پرامپت ساخت است.');
    bus.emit('build:status', getBuild(build.id));
    return getBuild(build.id)!;
  }

  list(): BuildRecord[] { return listBuilds(50); }
  get(id: string): BuildRecord | null { return getBuild(id); }

  async cancel(id: string): Promise<BuildRecord> {
    const build = getBuild(id);
    if (!build) throw new Error('ساخت پیدا نشد');
    const control = this.controls.get(id);
    if (control) {
      control.cancelled = true;
      if (control.ocSessionId) await this.opencode.cancel(control.ocSessionId);
    }
    updateBuild(id, { status: 'cancelled', phase: 'cancelled', finishedAt: Date.now(), error: 'توسط مالک لغو شد' });
    addBuildEvent(id, 'warning', 'cancelled', 'ساخت توسط مالک لغو شد.');
    bus.emit('build:status', getBuild(id));
    return getBuild(id)!;
  }

  /** Start a new version of an existing app in an isolated copy of its workspace. */
  startUpdate(sourceBuildId: string, updateBrief: string): BuildRecord {
    const source = getBuild(sourceBuildId);
    if (!source) throw new Error('اپ مبدأ پیدا نشد');
    if (!source.workspacePath || !fs.existsSync(path.join(source.workspacePath, 'app', 'build.gradle.kts'))) throw new Error('workspace اپ مبدأ پیدا نشد');
    const brief = updateBrief.trim();
    if (brief.length < 20) throw new Error('توضیح به‌روزرسانی خیلی کوتاه است');
    const db = getDb();
    const sid = newId('rs');
    const cid = newId('cand');
    const ts = now();
    const sourcePlan = source.plan as Record<string, unknown>;
    const appName = conciseAppName(String(sourcePlan.appName || source.candidateTitle || 'AppFactory App'));
    db.prepare(`INSERT INTO research_sessions(id,title,query,status,phase,summary,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`)
      .run(sid, `App Update · ${appName}`, 'app-update', 'completed', 'completed', 'به‌روزرسانی اپ موجود', ts, ts);
    db.prepare(`INSERT INTO candidates(id,session_id,title,normalized,concept,problem,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(cid, sid, `${appName} · آپدیت`, '', 'به‌روزرسانی اپ موجود', brief.slice(0, 1500), 'built', ts, ts);
    const build = createBuild(cid);
    const dest = path.join(paths.buildsDir, build.id);
    fs.rmSync(dest, { recursive: true, force: true });
    const root = source.workspacePath;
    fs.cpSync(root, dest, {
      recursive: true,
      filter: (src: string) => {
        const rel = path.relative(root, src);
        if (!rel) return true;
        const first = rel.split(path.sep)[0];
        if (['.git', '.gradle', 'screenshots'].includes(first)) return false;
        if (rel === path.join('app', 'build') || rel.startsWith(path.join('app', 'build') + path.sep)) return false;
        if (rel === '.appfactory-coding-done') return false;
        return true;
      },
    });
    const currentVersion = String(sourcePlan.version || '1.0');
    const parts = currentVersion.split('.').map(n => Number(n));
    const nextVersion = `${Number.isFinite(parts[0]) ? parts[0] : 1}.${(Number.isFinite(parts[1]) ? parts[1] : 0) + 1}`;
    const plan = { ...sourcePlan, version: nextVersion, updateBrief: brief } as Record<string, unknown>;
    const buildPrompt = `${source.buildPrompt || String(sourcePlan.buildPrompt || '')}\n\n---\n## به‌روزرسانی نسخهٔ ${nextVersion}\n${brief}`;
    updateBuild(build.id, { plan, buildPrompt, workspacePath: dest });
    fs.writeFileSync(path.join(dest, 'UPDATE_BRIEF.md'), `# Update ${nextVersion}\n\n${brief}\n`, { mode: 0o600 });
    addBuildEvent(build.id, 'info', 'queued', `به‌روزرسانی نسخهٔ ${nextVersion} «${appName}» در صف قرار گرفت؛ کدها و ARION اپ حفظ می‌شوند و فقط تغییرات درخواستی اعمال می‌شوند.`);
    this.queue.enqueue('build_app', { buildId: build.id }, { priority: 20, maxAttempts: 1 });
    bus.emit('build:status', getBuild(build.id));
    return getBuild(build.id)!;
  }

  /** Resume a failed/interrupted build from its last saved checkpoint. */
  resume(buildId: string, opts: { fromStartup?: boolean } = {}): BuildRecord {
    const build = getBuild(buildId);
    if (!build) throw new Error('ساخت پیدا نشد');
    if (build.status === 'completed') return build;
    const activeStatuses = ['queued', 'planning', 'scaffolding', 'coding', 'building'];
    if (!opts.fromStartup && activeStatuses.includes(build.status)) throw new Error('این ساخت همین حالا در حال اجراست');
    updateBuild(buildId, { status: 'queued', phase: 'queued', error: '', finishedAt: null });
    addBuildEvent(buildId, 'info', 'queued', opts.fromStartup
      ? 'پس از راه‌اندازی مجدد هسته، ساخت از آخرین نقطهٔ ذخیره‌شده ادامه می‌یابد.'
      : 'ادامهٔ ساخت از آخرین نقطهٔ ذخیره‌شده در صف قرار گرفت.');
    this.queue.enqueue('build_app', { buildId, resume: true }, { priority: 20, maxAttempts: 1 });
    bus.emit('build:status', getBuild(buildId));
    return getBuild(buildId)!;
  }

  private async finalizeArtifacts(buildId: string, apkPath: string): Promise<void> {
    const build = getBuild(buildId);
    if (!build) return;
    const plan = build.plan as unknown as BuildPlan;
    const packageName = plan.packageName || `amiraligrr.appfactory.${build.id.slice(-8)}`;
    const config = this.configStore.get();
    const token = this.configStore.getSecrets().apiToken;
    addBuildEvent(buildId, 'info', 'testing', 'APK ریلیز آماده است؛ نصب و تست روی دستگاه در حال انجام است.');
    updateBuild(buildId, { phase: 'testing', apkPath });
    const test = await testBuildRunner(build.workspacePath, apkPath, packageName, token, config.build.runnerUrl, 360_000);
    if (!test.ok) {
      addBuildEvent(buildId, 'warning', 'testing', `تست روی دستگاه انجام نشد: ${test.error || 'دستگاه در دسترس نیست'}`);
    } else {
      addBuildEvent(buildId, 'info', 'testing', `اپ روی ${test.device} نصب و اجرا شد؛ ${test.screenshots.length} اسکرین‌شات گرفته شد.`);
    }
    // Quality gate: 100% is only reported after device test, screenshots, no overlapping text, ARION connection and OAuth readiness all pass.
    const verificationIssues: string[] = [];
    if (!test.ok) verificationIssues.push(`نصب/اجرای اپ روی دستگاه تأیید نشد${test.error ? `: ${test.error.slice(0, 160)}` : ''}`);
    if (test.screenshots.length < 5) verificationIssues.push(`فقط ${test.screenshots.length} اسکرین‌شات گرفته شد؛ حداقل ۵ اسکرین‌شات واقعی از صفحه‌های مختلف لازم است`);
    if (test.overlaps?.length) verificationIssues.push(`متن‌های روی‌هم‌افتاده شناسایی شد: ${test.overlaps.slice(0, 3).map(item => item.pair).join(' ، ')}`);
    const sourceGaps = [...integrationGaps(build.workspacePath || '', packageName), ...contentQualityGaps(build.workspacePath || '', plan)];
    if (sourceGaps.length) verificationIssues.push(`الزامات کیفیت کد ناقص است: ${sourceGaps.slice(0, 6).join('، ')}`);
    let arionInfo: Record<string, unknown> | null = null;
    try {
      const file = path.join(build.workspacePath || '', 'arion.json');
      if (fs.existsSync(file)) arionInfo = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    } catch { /* handled below */ }
    if (config.arion.enabled && config.arion.autoRegister) {
      if (!arionInfo?.appId) verificationIssues.push('اپ در ARION ثبت نشده است');
      else {
        const summary = await this.arion.fetchAppSummary(String(arionInfo.appId));
        if (!summary || summary.connectionStatus !== 'connected') verificationIssues.push(`اتصال اپ به ARION تأیید نشد (${summary?.connectionStatus || 'نامشخص'})`);
        const oauth = await this.arion.verifyLoginReady(String(arionInfo.appId), String(arionInfo.redirectUri || `arion-${packageName}://oauth/callback`));
        if (!oauth.ok) verificationIssues.push(`آمادگی ورود با ARION تأیید نشد: ${oauth.issue || 'خطای نامشخص'}`);
      }
    }
    if (verificationIssues.length) {
      const message = `بررسی نهایی رد شد و پیشرفت روی ۱۰۰٪ قرار نگرفت: ${verificationIssues.join(' | ')}`;
      updateBuild(buildId, { status: 'failed', phase: 'failed', finishedAt: Date.now(), error: message.slice(0, 2000) });
      addBuildEvent(buildId, 'error', 'failed', message.slice(0, 900), { issues: verificationIssues });
      bus.emit('build:status', getBuild(buildId));
      throw new Error(message);
    }
    addBuildEvent(buildId, 'report', 'verifying', 'بررسی نهایی موفق: اجرا روی دستگاه، اسکرین‌شات‌ها، عدم تداخل متن‌ها، اتصال ARION و آمادگی ورود با ARION تأیید شد. پیشرفت ۱۰۰٪.');

    const folderName = safeFolderName(plan.appName || build.candidateTitle || build.id);
    const appFolder = path.join(paths.exportsDir, folderName);
    const screenshotsFolder = path.join(appFolder, 'screenshots');
    fs.mkdirSync(screenshotsFolder, { recursive: true, mode: 0o700 });
    try {
      for (const entry of fs.readdirSync(screenshotsFolder)) {
        if (/^\d{2}.*\.(png|jpg|jpeg|webp)$/i.test(entry)) fs.rmSync(path.join(screenshotsFolder, entry), { force: true });
      }
    } catch { /* ignore */ }
    const exportedApk = path.join(appFolder, 'app-release.apk');
    try { fs.copyFileSync(apkPath, exportedApk); } catch (err) { logger.warn('could not copy APK to export folder', { error: (err as Error).message }); }
    const exportedScreenshots: string[] = [];
    for (const [index, shot] of test.screenshots.entries()) {
      try {
        const target = path.join(screenshotsFolder, `${String(index + 1).padStart(2, '0')}.png`);
        fs.copyFileSync(shot, target);
        exportedScreenshots.push(target);
      } catch { /* ignore */ }
    }

    let iconPath = path.join(build.workspacePath || '', 'app-icon.png');
    const exportedIcon = path.join(appFolder, 'app-icon.png');
    if (fs.existsSync(iconPath)) {
      try { fs.copyFileSync(iconPath, exportedIcon); } catch { /* ignore */ }
    } else if (!fs.existsSync(exportedIcon)) {
      iconPath = '';
    } else {
      iconPath = exportedIcon;
    }

    let arionSource: Record<string, unknown> | null = null;
    try {
      const file = path.join(build.workspacePath || '', 'arion.json');
      if (fs.existsSync(file)) arionSource = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
    } catch { /* optional */ }
    let summary: Awaited<ReturnType<ArionClient['fetchAppSummary']>> = null;
    if (arionSource && typeof arionSource.appId === 'string' && arionSource.appId) {
      try { summary = await this.arion.fetchAppSummary(arionSource.appId); } catch { /* status refresh is optional */ }
    }
    const arionExport = arionSource && typeof arionSource.appId === 'string' && arionSource.appId ? {
      appId: String(arionSource.appId),
      baseUrl: String(arionSource.baseUrl || config.arion.baseUrl),
      connectionStatus: summary?.connectionStatus || 'never',
      schemaName: String(arionSource.schemaName || ''),
      packageName,
      redirectUri: String(arionSource.redirectUri || `arion-${packageName.toLowerCase()}://oauth/callback`),
      oauthClientId: String(arionSource.oauthClientId || `arion_app_${String(arionSource.appId)}`),
      firstConnectedAt: summary?.firstConnectedAt ?? null,
      lastConnectedAt: summary?.lastConnectedAt ?? null,
      sdkVersion: summary?.sdkVersion ?? null,
      appVersion: summary?.appVersion ?? null,
      modulesVerified: summary?.modulesVerified ?? false,
      reportedModules: summary?.reportedModules ?? [],
      verifiedModules: summary?.verifiedModules ?? [],
      pendingModules: summary?.pendingModules ?? [],
    } : null;
    if (arionSource && arionExport) {
      const docPath = path.join(appFolder, 'ARION_INTEGRATION.md');
      fs.writeFileSync(docPath, buildArionExportDoc(plan, packageName, { ...arionSource, redirectUri: arionExport.redirectUri, oauthClientId: arionExport.oauthClientId }), { mode: 0o600 });
    }

    const description = composeStoreDescription(plan);
    const storeDescriptionPath = path.join(appFolder, 'STORE_DESCRIPTION.md');
    fs.writeFileSync(storeDescriptionPath, description, { mode: 0o600 });
    const descriptionPath = path.join(appFolder, 'DESCRIPTION.md');
    fs.writeFileSync(descriptionPath, `# ${plan.appName}\n\n**${plan.tagline}**\n\n${description}\n\n## مشخصات فنی\n- پکیج: \`${packageName}\`\n- نسخه: ${plan.version || '1.0'} (release)\n- مخاطب: ${plan.targetAudience}\n- ذخیره‌سازی: ${plan.dataStorage}\n- درآمدزایی: ${plan.monetization}${arionExport ? `\n- ARION App ID: \`${arionExport.appId}\`\n- ARION Redirect URI: \`${arionExport.redirectUri}\`` : ''}\n\n## صفحه‌ها\n${(plan.screens || []).map((screen, i) => `${i + 1}. **${screen.name}** — ${screen.purpose}`).join('\n')}\n\n## قابلیت‌ها\n${(plan.mvpFeatures || []).map(f => `- ${f}`).join('\n')}\n\n## معیارهای پذیرش\n${(plan.acceptanceCriteria || []).map(c => `- ${c}`).join('\n')}\n\n## فایل‌ها\n- \`app-release.apk\` — APK امضاشده برای نصب\n- \`screenshots/\` — تصاویر ۱۰۸۰×۱۹۲۰ محیط برنامه برای فروشگاه\n- \`app-icon.png\` — آیکون ۵۱۲×۵۱۲ (همان آیکون داخل APK)\n- \`STORE_DESCRIPTION.md\` — متن آمادهٔ انتشار با ایموجی\n${arionExport ? '- `ARION_INTEGRATION.md` — هویت ARION، قواعد اتصال و چک‌لیست\n' : ''}- \`metadata.json\` — اطلاعات ساخت\n`, { mode: 0o600 });

    const metadata = {
      appName: plan.appName, packageName, version: plan.version || '1.0', buildId, builtAt: new Date().toISOString(),
      arion: arionExport,
      folder: appFolder,
      apk: exportedApk, apkBytes: fs.existsSync(exportedApk) ? fs.statSync(exportedApk).size : 0,
      screenshots: exportedScreenshots, description: descriptionPath, storeDescription: storeDescriptionPath,
      icon: iconPath ? exportedIcon : '',
      device: test.device, deviceTested: test.ok,
    };
    let previousStore: Record<string, unknown> | undefined;
    try {
      const previousMeta = JSON.parse(fs.readFileSync(path.join(appFolder, 'metadata.json'), 'utf8')) as { store?: Record<string, unknown> };
      if (previousMeta.store) previousStore = previousMeta.store;
    } catch { /* first export */ }
    fs.writeFileSync(path.join(appFolder, 'metadata.json'), JSON.stringify({ ...metadata, ...(previousStore ? { store: previousStore } : {}) }, null, 2), { mode: 0o600 });
    appendBuildLog(buildId, `\n[AppFactory] خروجی نهایی: ${appFolder}\nAPK: ${exportedApk}\nاسکرین‌شات‌ها: ${exportedScreenshots.length}\nآیکون: ${metadata.icon || 'ندارد'}\n`);
    addBuildEvent(buildId, 'report', 'completed', `پوشهٔ اپ ساخته شد: ${appFolder}`, { folder: appFolder, screenshots: exportedScreenshots, apk: exportedApk, description: descriptionPath, storeDescription: storeDescriptionPath, icon: metadata.icon });
    if (arionExport) addBuildEvent(buildId, 'info', 'completed', `ARION: اپ با شناسهٔ ${arionExport.appId} ثبت است؛ وضعیت اتصال: ${arionExport.connectionStatus}؛ redirect: ${arionExport.redirectUri}`);
    bus.emit('build:artifacts', { buildId, appName: plan.appName, folder: appFolder, screenshots: exportedScreenshots, apkPath: exportedApk, descriptionPath, storeDescriptionPath, iconPath: metadata.icon, arion: metadata.arion, device: test.device, deviceTested: test.ok });
  }

  async finalize(buildId: string): Promise<void> {
    const build = getBuild(buildId);
    if (!build) throw new Error('ساخت پیدا نشد');
    const release = path.join(build.workspacePath, 'app', 'build', 'outputs', 'apk', 'release', 'app-release.apk');
    const apk = fs.existsSync(release) ? release : build.apkPath;
    if (!apk || !fs.existsSync(apk)) throw new Error('APK برای نهایی‌سازی پیدا نشد');
    await this.finalizeArtifacts(buildId, apk);
    updateBuild(buildId, { status: 'completed', phase: 'completed', finishedAt: Date.now(), apkPath: apk });
    bus.emit('build:status', getBuild(buildId));
  }

  private async ensureArionRegistration(workspace: string, plan: BuildPlan, buildId: string): Promise<{ reg: ArionRegistration; keyChanged: boolean } | null> {
    const cfg = this.configStore.get();
    if (!cfg.arion.enabled || !cfg.arion.autoRegister) return null;
    const previous = readWorkspaceArion(workspace);
    const iconFile = path.join(workspace, 'app-icon.png');
    addBuildEvent(buildId, 'info', 'coding', `ثبت/به‌روزرسانی اپ «${plan.appName}» در ARION، تضمین OAuth redirect، ماژول‌ها و schema…`);
    const reg = await this.arion.registerOrReuse({
      name: plan.appName,
      packageName: plan.packageName,
      description: plan.tagline || plan.solution,
      category: String((plan as unknown as Record<string, unknown>).category || cfg.arion.defaultCategory),
      version: '1.0.0',
      iconPath: fs.existsSync(iconFile) ? iconFile : undefined,
    });
    fs.writeFileSync(path.join(workspace, 'arion.json'), JSON.stringify(reg, null, 2), { mode: 0o600 });
    patchArionBuildConfig(workspace, reg);
    patchArionManifest(workspace, reg.redirectUri);
    const keyChanged = Boolean(previous && previous.appId === reg.appId && previous.clientApiKey !== reg.clientApiKey);
    return { reg, keyChanged };
  }

  private async execute(buildId: string, resume = false): Promise<void> {
    const build = getBuild(buildId);
    if (!build) throw new Error('ساخت پیدا نشد');
    if (build.status === 'completed' || build.status === 'cancelled') return;
    const control = { cancelled: false, ocSessionId: build.opencodeSessionId || '' };
    this.controls.set(buildId, control);
    const config = this.configStore.get();
    const token = this.configStore.getSecrets().apiToken;
    try {
      // ---------- 1) Plan (checkpointed in builds.plan_json + build_prompt) ----------
      const savedPlan = build.plan && Object.keys(build.plan).length > 0 && build.buildPrompt
        ? (build.plan as unknown as BuildPlan)
        : null;
      let plan: BuildPlan;
      if (savedPlan?.appName && savedPlan?.buildPrompt) {
        plan = savedPlan;
        if (resume) addBuildEvent(buildId, 'info', build.phase || 'queued', 'بررسی نقطهٔ ذخیره‌شده: برنامه و پرامپت ساخت موجود است و دوباره تولید نمی‌شود.');
      } else {
        updateBuild(buildId, { status: 'planning', phase: 'planning', startedAt: Date.now(), error: '' });
        addBuildEvent(buildId, 'info', 'planning', 'برنامه‌ساز هوش مصنوعی در حال ساخت مشخصات و پرامپت ساخت است.');
        const report = readReportForCandidate(build.candidateId);
        plan = await askPlan(this.opencode, config, build, report);
        plan.appName = conciseAppName(plan.appName);
        applyThemeToPlan(plan, resolveTheme(plan.themeId, `${plan.appName}-${plan.category || ''}`));
        const colors = tunedBrandColors(plan);
        plan.palette = [colors.primary, colors.secondary];
        if (plan.buildPrompt.includes('قالب پشتیبان AppFactory')) addBuildEvent(buildId, 'warning', 'planning', 'مدل پاسخ معتبر نداد؛ برنامهٔ پشتیبان با همان شواهد ساخته شد تا ساخت متوقف نشود.');
        if (control.cancelled) return;
        plan.packageName = normalizeAppPackage(plan.packageName, build.id);
        plan.storeDescription = String(plan.storeDescription || '').slice(0, 1600);
        updateBuild(buildId, { status: 'scaffolding', phase: 'scaffolding', plan: plan as unknown as Record<string, unknown>, buildPrompt: plan.buildPrompt });
      }
      if (control.cancelled) return;

      // ---------- 2) Workspace / scaffold (never wipe an existing workspace on resume) ----------
      let workspace = build.workspacePath || '';
      const workspaceReady = Boolean(workspace && fs.existsSync(path.join(workspace, 'app', 'build.gradle.kts')));
      const initiallyExistingWorkspace = workspaceReady;
      if (!workspaceReady) {
        updateBuild(buildId, { status: 'scaffolding', phase: 'scaffolding', plan: plan as unknown as Record<string, unknown>, buildPrompt: plan.buildPrompt });
        addBuildEvent(buildId, 'info', 'scaffolding', 'اسکلت اندروید در حال ساخته‌شدن است.');
        const scaffolded = scaffold(getBuild(buildId)!, plan, build.candidateId);
        workspace = scaffolded.workspace;
        await initWorkspaceRepo(workspace, token, config.build.runnerUrl);
        updateBuild(buildId, { workspacePath: workspace });
      } else if (resume) {
        addBuildEvent(buildId, 'info', 'scaffolding', 'workspace قبلی پیدا شد؛ اسکلت و کدهای موجود پاک نمی‌شوند.');
      }
      if (control.cancelled) return;

      // ---------- 2.5) Queue credential requests (ads / IAP / external API keys) ----------
      try {
        const queuedRequests = this.requests?.ensureForPlan(plan as unknown as Record<string, unknown>, plan.appName, plan.packageName, buildId) || [];
        if (queuedRequests.length) {
          addBuildEvent(buildId, 'warning', 'coding', `این اپ به کلید/اطلاعات مالک نیاز دارد و در صف درخواست‌ها ثبت شد: ${queuedRequests.map(item => item.title).join('، ')}`);
        }
      } catch (err) {
        logger.warn('could not queue credential requests for build', { buildId, error: (err as Error).message });
      }

      // ---------- 3) Coding (resumable via workspace marker + OpenCode session) ----------
      let sessionId = build.opencodeSessionId || control.ocSessionId;
      const ensureCodingSession = async (title: string): Promise<string> => {
        let valid = false;
        if (sessionId) valid = await this.opencode.sessionExists(sessionId).catch(() => false);
        if (!valid) sessionId = await this.opencode.createCodingSession(workspace, title);
        control.ocSessionId = sessionId;
        updateBuild(buildId, { opencodeSessionId: sessionId });
        return sessionId;
      };
      const codingMarker = path.join(workspace, '.appfactory-coding-done');
      const alreadyCoded = fs.existsSync(codingMarker);
      if (!alreadyCoded) {
        updateBuild(buildId, { status: 'coding', phase: 'coding' });
        const session = await ensureCodingSession(`AppFactory Build · ${plan.appName}`);
        const fullPrompt = agentPrompt(plan, workspace, config.build);
        updateBuild(buildId, { agentPrompt: fullPrompt });
        const resumePrompt = `این اپ قبلاً در همین workspace شروع شده و ساخت آن وسط کار متوقف شده است. از صفر شروع نکن و فایل‌های موجود را پاک نکن.
ابتدا فایل‌های فعلی (به‌ویژه AppContent.kt، BUILD_SPEC.md، MainActivity.kt، AppFactoryApp.kt و ui/components) را بخوان، ببین چه بخش‌هایی کامل است و فقط کارهای باقی‌مانده را تمام کن. اگر کدنویسی کامل است، فقط تأیید کن.
${fullPrompt}`;
        addBuildEvent(buildId, 'info', 'coding', resume && initiallyExistingWorkspace
          ? 'ادامهٔ کدنویسی از فایل‌های موجود (بدون پاک‌کردن کارهای انجام‌شده)…'
          : 'عامل ساخت شروع به پیاده‌سازی کدهای اپ می‌کند.');
        const first = await this.opencode.prompt(session, resume && initiallyExistingWorkspace ? resumePrompt : fullPrompt, { timeoutMs: config.build.timeoutMs });
        if (control.cancelled) return;
        appendBuildLog(buildId, first.text);
        fs.writeFileSync(codingMarker, new Date().toISOString(), { mode: 0o600 });
      } else if (resume) {
        addBuildEvent(buildId, 'info', 'coding', 'کدنویسی قبلاً کامل شده است؛ از مرحلهٔ بعد ادامه می‌دهیم.');
      }
      if (control.cancelled) return;

      // ---------- 4) Enforce ARION/theme + product quality requirements (up to 2 repair rounds) ----------
      const collectGaps = () => [...integrationGaps(workspace, plan.packageName), ...contentQualityGaps(workspace, plan)];
      let gaps = collectGaps();
      for (let qualityRound = 1; qualityRound <= 2 && gaps.length && !control.cancelled; qualityRound++) {
        addBuildEvent(buildId, 'warning', 'coding', `بازبینی کیفیت محصول/ARION ناقص بود (دور ${qualityRound})؛ اصلاح خودکار: ${gaps.slice(0, 6).join('، ')}`);
        const fixSession = await ensureCodingSession(`AppFactory Quality · ${plan.appName}`);
        const fix = await this.opencode.prompt(fixSession, qualityFixPrompt(gaps, plan), { timeoutMs: Math.min(config.build.timeoutMs, 480_000) });
        if (control.cancelled) return;
        appendBuildLog(buildId, fix.text);
        gaps = collectGaps();
      }
      if (control.cancelled) return;
      if (gaps.length) {
        addBuildEvent(buildId, 'warning', 'coding', `برخی موارد کیفیت هنوز کامل نیستند: ${gaps.join('، ')}`);
      } else {
        addBuildEvent(buildId, 'info', 'coding', 'کیفیت محصول، نقشهٔ واقعی، ذخیره‌سازی، ARION، ورود آریون، تم و برندینگ تأیید شد.');
      }

      // ---------- 5) Icon (free, local, idempotent) ----------
      const workspaceIcon = path.join(workspace, 'app-icon.png');
      let icon = fs.existsSync(workspaceIcon) ? workspaceIcon : await applyLauncherIcon(workspace, plan, token, config.build.runnerUrl);
      if (icon) addBuildEvent(buildId, 'info', 'coding', `آیکون اختصاصی بدون هزینهٔ API آماده است: ${path.basename(icon)}`);
      else addBuildEvent(buildId, 'warning', 'coding', 'آیکون اختصاصی ساخته نشد؛ قالب پیش‌فرض استفاده می‌شود.');
      if (control.cancelled) return;

      // ---------- 6) ARION registration + public key injection ----------
      let arionReg: ArionRegistration | null = null;
      let arionKeyChanged = false;
      try {
        const registration = await this.ensureArionRegistration(workspace, plan, buildId);
        arionReg = registration?.reg || null;
        arionKeyChanged = Boolean(registration?.keyChanged);
        if (arionReg) {
          addBuildEvent(buildId, 'info', 'coding', `اپ در ARION ثبت شد: ${arionReg.appId}${arionReg.reused ? ' (اپ موجود به‌روزرسانی شد)' : ' (اپ جدید)'}؛ OAuth redirect ${arionReg.redirectUri}، کلید عمومی داخل APK و schema اقدام آماده است.`);
          const fresh = getBuild(buildId);
          if (fresh) updateBuild(buildId, { plan: { ...fresh.plan, arion: { appId: arionReg.appId, baseUrl: arionReg.baseUrl, redirectUri: arionReg.redirectUri, schemaName: arionReg.schemaName, oauthClientId: arionReg.oauthClientId, enabledModules: arionReg.enabledModules } } });
        } else if (config.arion.enabled) {
          addBuildEvent(buildId, 'warning', 'coding', 'ثبت خودکار ARION خاموش است؛ اپ با کلید placeholder ساخته می‌شود و به ARION وصل نخواهد شد.');
        }
      } catch (err) {
        if (config.arion.enabled && config.arion.autoRegister) {
          addBuildEvent(buildId, 'error', 'failed', `ثبت اپ در ARION ناموفق بود؛ پس از رفع مشکل می‌توانی ساخت را ادامه بدهی: ${(err as Error).message.slice(0, 300)}`);
          throw err;
        }
        addBuildEvent(buildId, 'warning', 'coding', `اتصال ARION انجام نشد؛ ساخت ادامه می‌یابد: ${(err as Error).message.slice(0, 200)}`);
      }
      if (control.cancelled) return;

      // ---------- 6.5) Inject Tapsell ad keys (if the key agent already created the app/zones) ----------
      injectTapsellBuildConfig(workspace, plan.packageName, this.configStore);

      // ---------- 7) Compile (or reuse a previously built APK checkpoint) ----------
      let buildResult: { ok: boolean; output: string; apkPath: string; durationMs: number; error?: string };
      const existingApk = !arionKeyChanged && build.apkPath && fs.existsSync(build.apkPath) ? build.apkPath : '';
      if (existingApk) {
        buildResult = { ok: true, output: '', apkPath: existingApk, durationMs: 0 };
        addBuildEvent(buildId, 'info', 'building', 'APK قبلی موجود است؛ کامپایل تکرار نمی‌شود و تست/تحویل ادامه می‌یابد.');
      } else {
        updateBuild(buildId, { status: 'building', phase: 'building' });
        addBuildEvent(buildId, 'info', 'building', 'کدنویسی تمام شد. کامپایل واقعی اندروید شروع می‌شود.');
        buildResult = await callBuildRunner(workspace, token, config.build.runnerUrl, config.build.timeoutMs);
        appendBuildLog(buildId, `\n--- Gradle build #1 ---\n${(buildResult.output || buildResult.error || '').slice(-20_000)}`);
        let round = 1;
        while (!buildResult.ok && round <= config.build.maxFixRounds && !control.cancelled) {
          addBuildEvent(buildId, 'warning', 'coding', `کامپایل خطا داشت؛ اصلاح خودکار دور ${round} شروع شد.`);
          const errors = (buildResult.output || buildResult.error || 'unknown build error').slice(-12_000);
          const fixSession = await ensureCodingSession(`AppFactory Fix · ${plan.appName}`);
          const fix = await this.opencode.prompt(fixSession, `کامپایل Gradle با خطا متوقف شد. فقط فایل‌های پروژه را اصلاح کن؛ خودت Gradle را اجرا نکن و هرگز امولاتور/AVD یا هیچ فرآیند دستگاهی اجرا نکن (تست فقط توسط runner روی Genymotion انجام می‌شود). المان‌های ARION/AppIntro/تم Lucky Glass را حذف نکن. خطاها:\n\n${errors}\n\nپس از اصلاح، خلاصهٔ تغییرات را بگو.`, { timeoutMs: Math.min(config.build.timeoutMs, 600_000) });
          appendBuildLog(buildId, fix.text);
          round++;
          buildResult = await callBuildRunner(workspace, token, config.build.runnerUrl, config.build.timeoutMs);
          appendBuildLog(buildId, `\n--- Gradle build #${round} ---\n${(buildResult.output || buildResult.error || '').slice(-20_000)}`);
        }
      }

      if (control.cancelled) return;
      if (!buildResult.ok || !buildResult.apkPath) {
        const message = buildResult.error || 'APK ساخته نشد. خطاهای Gradle را در لاگ ببین.';
        updateBuild(buildId, { status: 'failed', phase: 'failed', finishedAt: Date.now(), error: message.slice(0, 2000), log: (getBuild(buildId)?.log || '').slice(-120_000) });
        addBuildEvent(buildId, 'error', 'failed', message.slice(0, 500));
        bus.emit('build:status', getBuild(buildId));
        bus.emit('build:outcome', { buildId, appName: plan.appName, ok: false, error: message.slice(0, 800) });
        return;
      }

      // ---------- 8) Device test + deliverables ----------
      updateBuild(buildId, {
        status: 'building', phase: 'testing', apkPath: buildResult.apkPath,
        log: (getBuild(buildId)?.log || '').slice(-120_000),
      });
      addBuildEvent(buildId, 'report', 'building', `APK ریلیز با موفقیت ساخته شد (${Math.round((buildResult.durationMs || 0) / 1000)} ثانیه)؛ تست دستگاه و خروجی فروشگاه در حال انجام است.`, { apkPath: buildResult.apkPath });
      await this.finalizeArtifacts(buildId, buildResult.apkPath);
      updateBuild(buildId, { status: 'completed', phase: 'completed', finishedAt: Date.now(), apkPath: buildResult.apkPath });
      bus.emit('build:status', getBuild(buildId));
      bus.emit('build:outcome', { buildId, appName: plan.appName, ok: true, error: '' });
      logger.info('app build completed', { buildId, apk: buildResult.apkPath, resumed: resume });
    } catch (err) {
      if (control.cancelled) return;
      const message = (err as Error).message || 'خطای ساخت';
      updateBuild(buildId, { status: 'failed', phase: 'failed', finishedAt: Date.now(), error: message.slice(0, 2000) });
      addBuildEvent(buildId, 'error', 'failed', message.slice(0, 500));
      bus.emit('build:status', getBuild(buildId));
      bus.emit('build:outcome', { buildId, appName: String(getBuild(buildId)?.plan?.appName || 'اپ'), ok: false, error: message.slice(0, 800) });
      logger.error('app build failed', { buildId, error: message });
      throw err;
    } finally {
      this.controls.delete(buildId);
    }
  }
}
