import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'appfactory-report-'));
process.env.APPFACTORY_DATA_DIR = tmp;
process.env.APPFACTORY_CONFIG_DIR = path.join(tmp, 'config');

const dbModule = await import('../src/db/index.js');
const research = await import('../src/db/research.js');
const { scoreOpportunity, assessConfidence } = await import('../src/research/scoring.js');
const { writeReports } = await import('../src/research/report.js');

test('report writes Markdown + JSON with all required evidence sections', () => {
  const session = research.createSession({ title: 'report test', query: 'voice recorder' });
  research.updateSession(session.id, { status: 'completed', startedAt: Date.now(), finishedAt: Date.now() });
  const source = research.addSource({
    sessionId: session.id, url: 'https://cafebazaar.ir/app/com.example', title: 'Cafe Bazaar listing',
    sourceType: 'cafebazaar_app', excerpt: 'installs: ۱۱۰ میلیون', httpStatus: 200,
  });
  const scored = assessConfidence(scoreOpportunity({
    demand: { score: 18, reason: 'Recurring independent complaints.' },
    competitorWeakness: { score: 12, reason: 'Stale listing.' },
    audience: { score: 10, reason: 'Large audience.' },
    monetization: { score: 8, reason: 'Ad supported.' },
    feasibility: { score: 7, reason: 'Small MVVM app.' },
    retention: { score: 6, reason: 'Frequent use.' },
    marketing: { score: 3, reason: 'Search demand.' },
  }), {
    distinctSources: 3, independentDomains: 2, competitorCount: 1, competitorStores: ['cafebazaar'],
    verifiedCompetitorFields: 3, hasPersianMarketEvidence: true, demandValidated: true,
  });
  const candidate = research.insertCandidate({
    sessionId: session.id, title: 'Call recorder backup', normalized: 'call recorder backup',
    concept: 'Back up recordings safely.', problem: 'Recordings are lost.',
    targetUsers: 'Android users', solution: 'Automatic encrypted backup.',
    gaps: 'Existing apps lose files.', differentiators: 'Off-device backup.', complexity: 'MEDIUM',
    monetization: { strategy: 'Ads' }, score: scored as unknown as Record<string, unknown>, totalScore: scored.total,
    confidence: scored.confidence, evidence: [{ sourceId: source.id }],
  });
  research.linkCandidateSources(candidate.id, [source.id]);
  research.addCompetitor({
    candidateId: candidate.id, store: 'cafebazaar', appId: 'com.example', name: 'Example Recorder',
    developer: 'Example', url: 'https://cafebazaar.ir/app/com.example', installsText: '۱۱۰ میلیون',
    rating: 4.2, reviewsText: '2301380', updatedText: '۱۴۰۵/۰۸/۰۱', description: 'A recorder',
    screenshots: ['https://example.com/a.png'], meta: {}, fetchedAt: Date.now(),
  });
  const final = {
    demandAssessment: 'Demand appears in multiple store listings.',
    internationalValidation: 'Play Store has competitors, but Iranian listing is weak.',
    competitorWeaknesses: [{ store: 'cafebazaar', appId: 'com.example', name: 'Example Recorder', weaknesses: ['stale update'] }],
    differentiators: ['off-device backup'], mvpFeatures: ['record', 'upload'],
    monetization: { strategy: 'Banner ads', adPlacements: 'Settings only', premium: 'Cloud backup', notes: 'No revenue forecasts' },
    developmentEstimate: { complexity: 'MEDIUM', weeks: '4–6 weeks', backend: 'Optional', maintenance: 'Low', costs: 'Hosting only' },
    risks: ['platform restrictions'], score: scored as never,
    recommendation: 'validate_more' as const, recommendationReason: 'More user interviews needed.',
    estimates: ['4–6 week estimate'], hypotheses: ['Users will pay for storage'],
  };
  const detail = research.getCandidate(candidate.id)!;
  const bundle = writeReports({
    candidate: detail, session: research.getSession(session.id)!, competitors: detail.competitors || [],
    sources: detail.sources || [], analysis: final,
    confidence: { level: scored.confidence, reason: scored.confidenceReason, facts: { distinctSources: 3 } },
  });
  assert.ok(fs.existsSync(bundle.mdPath));
  assert.ok(fs.existsSync(bundle.jsonPath));
  const md = fs.readFileSync(bundle.mdPath, 'utf8');
  for (const section of ['نام اپلیکیشن','مفهوم','مشکل','رقبای مایکت','رقبای کافه‌بازار','بازه‌های نصب','امتیازها و نظرات','امتیاز فرصت','سطح اطمینان','توصیه']) {
    assert.match(md, new RegExp(section, 'i'), `missing section ${section}`);
  }
  assert.match(md, /۱۱۰ میلیون/);
  assert.doesNotMatch(md, /درآمد تضمین‌شده/);
  const json = JSON.parse(fs.readFileSync(bundle.jsonPath, 'utf8'));
  assert.equal(json.competitors.cafebazaar.listings[0].installsText, '۱۱۰ میلیون');
  assert.ok(json.demandEvidence.sources[0].url.startsWith('https://cafebazaar.ir/'));
});

test.after(() => {
  dbModule.getDb().close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
