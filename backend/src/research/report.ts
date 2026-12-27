import fs from 'node:fs';
import path from 'node:path';
import type { ScoreInput } from './scoring.js';
import { SCORE_WEIGHTS } from './scoring.js';
import type { CandidateRecord, CompetitorRecord, ResearchSession, SourceRecord } from '../db/research.js';
import { paths } from '../config/index.js';
import { addReport, updateCandidateReport } from '../db/research.js';
import { logger } from '../lib/logger.js';

export interface FinalAnalysis {
  demandAssessment: string;
  internationalValidation: string;
  competitorWeaknesses: Array<{ store: string; appId?: string; name?: string; weaknesses: string[] }>;
  differentiators: string[];
  mvpFeatures: string[];
  monetization: {
    strategy: string;
    adPlacements: string;
    premium: string;
    notes?: string;
  };
  developmentEstimate: {
    complexity: 'EASY' | 'MEDIUM' | 'HARD' | string;
    weeks: string;
    backend: string;
    maintenance: string;
    costs: string;
  };
  risks: string[];
  score: Partial<ScoreInput>;
  recommendation: 'build' | 'validate_more' | 'avoid' | string;
  recommendationReason: string;
  estimates?: string[];
  hypotheses?: string[];
}

export interface ReportBundle {
  markdown: string;
  json: Record<string, unknown>;
  mdPath: string;
  jsonPath: string;
}

const SCORE_LABELS_FA: Record<string, string> = {
  demand: 'شواهد تقاضا',
  competitorWeakness: 'ضعف رقبا',
  audience: 'مخاطب و پذیرش',
  monetization: 'پتانسیل درآمد',
  feasibility: 'امکان‌سنجی توسعه',
  retention: 'ماندگاری کاربر',
  marketing: 'بازاریابی ارگانیک',
};

const CONFIDENCE_FA: Record<string, string> = { high: 'بالا', medium: 'متوسط', low: 'پایین' };
const RECOMMENDATION_FA: Record<string, string> = { build: 'بساز', validate_more: 'اعتبارسنجی بیشتر', avoid: 'اجتناب' };
const STORE_FA: Record<string, string> = { myket: 'مایکت', cafebazaar: 'کافه‌بازار', google_play: 'گوگل‌پلی' };

function safeUrl(url: string): string {
  return /^https?:\/\//i.test(url) ? url : '';
}

function formatCompetitorTable(rows: CompetitorRecord[]): string {
  if (!rows.length) return '_هیچ لیستینگ تأییدشده‌ای در این فروشگاه ثبت نشد._\n';
  const lines = [
    '| اپلیکیشن | نصب (طبق نمایش فروشگاه) | امتیاز | نظرات (طبق نمایش) | آخرین به‌روزرسانی | لینک |',
    '|---|---|---|---|---|---|',
    ...rows.map(c => `| ${escapeCell(c.name)} | ${escapeCell(c.installsText)} | ${c.rating ?? 'نامشخص'} | ${escapeCell(c.reviewsText)} | ${escapeCell(c.updatedText)} | ${safeUrl(c.url) ? `<${safeUrl(c.url)}>` : 'نامشخص'} |`),
  ];
  return lines.join('\n') + '\n';
}

function escapeCell(input: string): string {
  return (input || 'نامشخص').replace(/\|/g, '\\|').replace(/\n/g, ' ').slice(0, 200);
}

function scoreTable(score: CandidateRecord['score']): string {
  const components = (score as { components?: Record<string, { score?: number; max?: number; reason?: string }> }).components || {};
  const rows = Object.entries(SCORE_WEIGHTS).map(([key, max]) => {
    const c = components[key] || { score: 0, max, reason: 'امتیازی ثبت نشده است.' };
    return `| ${SCORE_LABELS_FA[key] || key} | ${c.score ?? 0} از ${max} | ${escapeCell(c.reason || 'دلیلی ثبت نشده است.')} |`;
  });
  return ['| معیار | امتیاز | توضیح |', '|---|---|---|', ...rows].join('\n');
}

function storeLabel(store: string): string {
  return STORE_FA[store] || store;
}

export function writeReports(input: {
  candidate: CandidateRecord;
  session: ResearchSession;
  competitors: CompetitorRecord[];
  sources: SourceRecord[];
  analysis: FinalAnalysis;
  confidence: { level: string; reason: string; facts: Record<string, unknown> };
}): ReportBundle {
  const { candidate, session, competitors, sources, analysis, confidence } = input;
  const generatedAt = new Date().toISOString();
  const generatedAtFa = new Date(generatedAt).toLocaleString('fa-IR', { dateStyle: 'medium', timeStyle: 'short' });
  const myket = competitors.filter(c => c.store === 'myket');
  const bazaar = competitors.filter(c => c.store === 'cafebazaar');
  const play = competitors.filter(c => c.store === 'google_play');
  const weaknessesByStore = analysis.competitorWeaknesses || [];
  const confidenceLabel = CONFIDENCE_FA[confidence.level] || confidence.level;
  const recommendationLabel = RECOMMENDATION_FA[analysis.recommendation] || analysis.recommendation;

  const evidence = sources.map(s => ({
    url: safeUrl(s.url),
    title: s.title,
    sourceType: s.sourceType,
    publishedAt: s.publishedAt,
    fetchedAt: new Date(s.fetchedAt).toISOString(),
    status: s.status,
    excerpt: s.excerpt.slice(0, 900),
    verification: 'متن مشاهده‌شده از منبع',
  }));
  const evidenceLines = evidence.length
    ? evidence.map(e => `- [${(e.title || e.url || 'منبع').replace(/[\[\]]/g, '')}](${e.url || '#'}) — ${e.sourceType}${e.publishedAt ? `، ${e.publishedAt}` : ''}\n  > «${e.excerpt.replace(/\n/g, ' ').slice(0, 400)}»`)
    : ['_هیچ منبع قابل استفاده‌ای جمع‌آوری نشد._'];

  const json: Record<string, unknown> = {
    schemaVersion: 1,
    language: 'fa',
    generatedAt,
    product: { name: 'AppFactory', subtitle: 'هوش خودمختار اپلیکیشن' },
    verificationLegend: {
      verified: 'مستقیماً در منبع یا لیستینگ فروشگاه در زمان ثبت مشاهده شده است.',
      estimate: 'برآورد مبتنی بر استدلال؛ تأیید نشده است.',
      hypothesis: 'فرض تأییدنشده که نیاز به اعتبارسنجی دارد.',
    },
    session: {
      id: session.id,
      title: session.title,
      query: session.query,
      startedAt: session.startedAt ? new Date(session.startedAt).toISOString() : null,
      finishedAt: session.finishedAt ? new Date(session.finishedAt).toISOString() : null,
    },
    opportunity: {
      applicationName: candidate.title,
      concept: candidate.concept,
      problem: candidate.problem,
      targetAudience: candidate.targetUsers,
      proposedSolution: candidate.solution,
      developmentDifficulty: candidate.complexity,
      confidenceLevel: confidence.level,
      confidenceLabel,
      confidenceReason: confidence.reason,
      confidenceFacts: confidence.facts,
      opportunityScore: candidate.totalScore,
      scoreBreakdown: candidate.score,
      recommendation: analysis.recommendation,
      recommendationLabel,
      recommendationReason: analysis.recommendationReason,
    },
    demandEvidence: {
      assessment: analysis.demandAssessment,
      verification: 'ترکیبی: نقل‌قول‌های زیر مشاهده شده‌اند؛ جمع‌بندی تحلیلی است.',
      sources: evidence,
      sourceCount: sources.length,
      independentDomains: new Set(sources.map(s => { try { return new URL(s.url).hostname; } catch { return ''; } }).filter(Boolean)).size,
      note: 'متن نقل‌شده عیناً از منبع اصلی آمده و ممکن است به زبان اصلی خود (انگلیسی یا فارسی) باشد.',
    },
    competitors: {
      observedAt: generatedAt,
      countingRule: 'تعدادها فقط اپلیکیشن‌های مرتبطی هستند که در منابع بررسی‌شده پیدا شده‌اند؛ تعداد کل اپلیکیشن‌های فروشگاه نیستند.',
      myket: {
        listings: myket,
        count: myket.length,
        searchNote: 'جستجوی مایکت مستقیماً تلاش شد. اگر سایت نتیجه‌ای برنگرداند، شناسه‌های بستهٔ کشف‌شده در کافه‌بازار برای بررسی صفحهٔ جزئیات مایکت استفاده می‌شوند. مقادیر موجود نبودند با «نامشخص» علامت خورده‌اند.',
      },
      cafebazaar: { listings: bazaar, count: bazaar.length },
      googlePlay: { listings: play, count: play.length, note: 'نمونهٔ اعتبارسنجی بین‌المللی است، نه شمارش کامل بازار.' },
      weaknesses: weaknessesByStore,
    },
    differentiators: analysis.differentiators,
    mvpFeatures: analysis.mvpFeatures,
    monetization: analysis.monetization,
    developmentEstimate: analysis.developmentEstimate,
    risks: analysis.risks,
    estimates: analysis.estimates || [],
    hypotheses: analysis.hypotheses || [],
    limitations: [
      'تعداد نصب همان بازه یا برچسبی است که فروشگاه در زمان دریافت نشان داده؛ مستقلاً حسابرسی نشده است.',
      'امتیاز و تعداد نظرات مقادیر نمایشی فروشگاه هستند و ممکن است تغییر کنند.',
      'تحلیل نظرات منفی و اسکرین‌شات‌ها محدود به دادهٔ عمومی صفحه است؛ URL اسکرین‌شات‌ها ثبت شده اما به‌عنوان شاهد کمّی استفاده نشده‌اند.',
      'موتورهای جستجو، Reddit، Product Hunt یا Quora ممکن است دسترسی خودکار از IP پروکسی را مسدود کنند؛ تلاش‌های مسدودشده از شواهد حذف شده‌اند.',
      'هیچ پیش‌بینی درآمد یا تعداد دانلود ارائه نمی‌شود و هیچ تضمینی وجود ندارد.',
    ],
  };

  const mdLines: string[] = [
    `# ${candidate.title}`,
    '',
    `**امتیاز فرصت:** ${candidate.totalScore} از ۱۰۰ · **اطمینان:** ${confidenceLabel} · **توصیه:** ${recommendationLabel}`,
    `**تاریخ تولید:** ${generatedAtFa}`,
    '',
    '> گزارش مبتنی بر شواهد. واقعیت‌ها، برآوردها و فرضیه‌ها جدا شده‌اند. هیچ تضمین درآمد یا دانلودی داده نمی‌شود. متن منابع ممکن است به زبان اصلی خود باقی مانده باشد.',
    '',
    '## ۱. نام اپلیکیشن',
    `**${candidate.title}**`,
    '',
    '## ۲. مفهوم',
    candidate.concept || 'مستند نشده.',
    '',
    '## ۳. مشکل',
    candidate.problem || 'مستند نشده.',
    '',
    '## ۴. مخاطب هدف',
    candidate.targetUsers || 'نامشخص',
    '',
    '## ۵. شواهد تقاضا',
    analysis.demandAssessment || 'تحلیل تقاضا ثبت نشده است.',
    '',
    ...evidenceLines,
    '',
    `**دامنه‌های مستقل مشاهده‌شده:** ${(json.demandEvidence as { independentDomains: number }).independentDomains}`,
    '',
    '## ۶. لینک منابع اصلی',
    ...(evidence.length ? evidence.map(e => `- ${e.title || 'منبع'} — ${e.url || 'URL نامعتبر'} (دریافت: ${e.fetchedAt})`) : ['- هیچ منبعی ثبت نشد.']),
    '',
    '## ۷. رقبای مایکت',
    `تعداد لیستینگ مرتبط: **${myket.length}** (نه تعداد کل فروشگاه).`,
    '',
    formatCompetitorTable(myket),
    '## ۸. رقبای کافه‌بازار',
    `تعداد لیستینگ مرتبط: **${bazaar.length}** (نه تعداد کل فروشگاه).`,
    '',
    formatCompetitorTable(bazaar),
    '## ۹. اعتبارسنجی بین‌المللی',
    analysis.internationalValidation || 'اعتبارسنجی بین‌المللی ثبت نشده است.',
    '',
    formatCompetitorTable(play),
    '## ۱۰. بازه‌های نصب نمایش‌داده‌شده',
    ...(competitors.length ? competitors.map(c => `- ${storeLabel(c.store)} · ${c.name}: **${c.installsText}** (طبق نمایش فروشگاه${c.installsText === 'نامشخص' ? '؛ نامشخص' : ''})`) : ['_هیچ برچسب نصبی در دسترس نبود._']),
    '',
    '## ۱۱. امتیازها و نظرات',
    ...(competitors.length ? competitors.map(c => `- ${storeLabel(c.store)} · ${c.name}: امتیاز **${c.rating ?? 'نامشخص'}**، نظرات **${c.reviewsText}**`) : ['_هیچ امتیازی در دسترس نبود._']),
    '',
    '## ۱۲. ضعف رقبا',
    ...(weaknessesByStore.length ? weaknessesByStore.map(w => `- **${storeLabel(w.store)}${w.name ? ' · ' + w.name : ''}:** ${(w.weaknesses || []).join('؛ ') || 'تأییدنشده'}`) : ['_هیچ ضعفی از داده‌های جمع‌آوری‌شده قابل تأیید نبود._']),
    '',
    '## ۱۳. ویژگی‌های متمایز',
    ...(analysis.differentiators || []).map(d => `- ${d}`),
    '',
    '## ۱۴. قابلیت‌های MVP',
    ...(analysis.mvpFeatures || []).map(d => `- ${d}`),
    '',
    '## ۱۵. درآمدزایی',
    `- **استراتژی:** ${analysis.monetization.strategy || 'نامشخص'}`,
    `- **جای تبلیغ:** ${analysis.monetization.adPlacements || 'نامشخص'}`,
    `- **نسخهٔ ویژه:** ${analysis.monetization.premium || 'نامشخص'}`,
    `- **یادداشت:** ${analysis.monetization.notes || '—'}`,
    '',
    '## ۱۶. پیچیدگی فنی',
    `${candidate.complexity}`,
    '',
    '## ۱۷. برآورد توسعه (برآورد، نه تضمین)',
    `- **زمان:** ${analysis.developmentEstimate.weeks}`,
    `- **بک‌اند:** ${analysis.developmentEstimate.backend}`,
    `- **نگهداری:** ${analysis.developmentEstimate.maintenance}`,
    `- **هزینه‌ها:** ${analysis.developmentEstimate.costs}`,
    '',
    '## ۱۸. ریسک‌ها',
    ...(analysis.risks || []).map(d => `- ${d}`),
    '',
    '## ۱۹. امتیاز فرصت',
    scoreTable(candidate.score),
    '',
    `**مجموع: ${candidate.totalScore} از ۱۰۰**`,
    '',
    '## ۲۰. سطح اطمینان',
    `**${confidenceLabel}** — ${confidence.reason}`,
    '',
    '## ۲۱. توصیه',
    `**${recommendationLabel}** — ${analysis.recommendationReason}`,
    '',
    '## جزئیات اعتبارسنجی',
    ...(analysis.estimates || []).map(x => `- **برآورد:** ${x}`),
    ...(analysis.hypotheses || []).map(x => `- **فرضیه:** ${x}`),
    '',
    ...((json.limitations as string[]).map(x => `- ${x}`)),
    '',
    '### راهنمای برچسب‌ها',
    '- **واقعیت تأییدشده:** مستقیماً در منبع یا فروشگاه مشاهده شده است.',
    '- **برآورد:** استدلال است و تأیید نشده است.',
    '- **فرضیه:** نیاز به اعتبارسنجی دارد.',
    '',
  ];

  const markdown = mdLines.join('\n');
  fs.mkdirSync(paths.reportsDir, { recursive: true, mode: 0o700 });
  const base = path.join(paths.reportsDir, `${candidate.id}-${Date.now().toString(36)}`);
  const mdPath = `${base}.md`;
  const jsonPath = `${base}.json`;
  const tmpMd = `${mdPath}.tmp`;
  const tmpJson = `${jsonPath}.tmp`;
  fs.writeFileSync(tmpMd, markdown, { mode: 0o600 });
  fs.writeFileSync(tmpJson, JSON.stringify(json, null, 2), { mode: 0o600 });
  fs.renameSync(tmpMd, mdPath);
  fs.renameSync(tmpJson, jsonPath);
  updateCandidateReport(candidate.id, mdPath, jsonPath);
  addReport(candidate.id, 'markdown', mdPath);
  addReport(candidate.id, 'json', jsonPath);
  logger.info('report generated', { candidateId: candidate.id, mdPath });
  return { markdown, json, mdPath, jsonPath };
}
