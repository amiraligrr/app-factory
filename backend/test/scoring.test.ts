import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreOpportunity, assessConfidence } from '../src/research/scoring.js';

test('opportunity score sums validated component scores', () => {
  const result = scoreOpportunity({
    demand: { score: 20, reason: 'Multiple recurring complaints across independent sources.' },
    competitorWeakness: { score: 15, reason: 'Listings show stale updates.' },
    audience: { score: 10, reason: 'Large target audience.' },
    monetization: { score: 8, reason: 'Ads fit the workflow.' },
    feasibility: { score: 7, reason: 'Simple Android app.' },
    retention: { score: 6, reason: 'Daily workflow.' },
    marketing: { score: 4, reason: 'Search-friendly niche.' },
  });
  assert.equal(result.total, 70);
  assert.equal(result.components.demand.score, 20);
  assert.equal(result.total, Object.values(result.components).reduce((sum, c) => sum + c.score, 0));
});

test('scores are clamped and missing explanations are explicit', () => {
  const result = scoreOpportunity({ demand: { score: 900, reason: 'too high' }, feasibility: { score: -10, reason: '' } });
  assert.equal(result.components.demand.score, 25);
  assert.equal(result.components.feasibility.score, 0);
  assert.match(result.components.feasibility.reason, /دلیل مکتوبی/);
  assert.equal(result.total, 25);
});

test('confidence requires independent evidence and competitor verification', () => {
  const scored = scoreOpportunity({ demand: { score: 18, reason: 'demand' } });
  const high = assessConfidence(scored, {
    distinctSources: 7, independentDomains: 4, competitorCount: 4, competitorStores: ['myket', 'cafebazaar'],
    verifiedCompetitorFields: 5, hasPersianMarketEvidence: true, demandValidated: true,
  });
  assert.equal(high.confidence, 'high');
  const low = assessConfidence(scored, {
    distinctSources: 1, independentDomains: 1, competitorCount: 0, competitorStores: [],
    verifiedCompetitorFields: 0, hasPersianMarketEvidence: false, demandValidated: false,
  });
  assert.equal(low.confidence, 'low');
});
