export const SCORE_WEIGHTS = {
  demand: 25,
  competitorWeakness: 20,
  audience: 15,
  monetization: 15,
  feasibility: 10,
  retention: 10,
  marketing: 5,
} as const;

export type ScoreKey = keyof typeof SCORE_WEIGHTS;

export interface ScoreComponentInput {
  score: number;
  reason: string;
}

export type ScoreInput = Record<ScoreKey, ScoreComponentInput>;

export interface ScoredOpportunity {
  components: Record<ScoreKey, { score: number; max: number; reason: string }>;
  total: number;
  confidence: 'high' | 'medium' | 'low';
  confidenceReason: string;
}

export interface EvidenceFacts {
  distinctSources: number;
  independentDomains: number;
  competitorCount: number;
  competitorStores: string[];
  verifiedCompetitorFields: number;
  hasPersianMarketEvidence: boolean;
  demandValidated: boolean;
}

const clamp = (n: unknown, max: number): number => {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : 0;
  return Math.max(0, Math.min(max, Math.round(v)));
};

/** Computes a deterministic total from agent-scored components. Never accepts a total from the model. */
export function scoreOpportunity(input: Partial<ScoreInput>): ScoredOpportunity {
  const components = {} as ScoredOpportunity['components'];
  let total = 0;
  for (const [key, max] of Object.entries(SCORE_WEIGHTS) as Array<[ScoreKey, number]>) {
    const raw = input[key];
    const score = clamp(raw?.score, max);
    const reason = (raw?.reason || 'دلیل مکتوبی ارائه نشده است.').trim().slice(0, 1600);
    components[key] = { score, max, reason };
    total += score;
  }
  return { components, total, confidence: 'low', confidenceReason: '' };
}

export function assessConfidence(scored: ScoredOpportunity, facts: EvidenceFacts): ScoredOpportunity {
  let points = 0;
  const reasons: string[] = [];
  if (facts.distinctSources >= 5 && facts.independentDomains >= 3) { points += 2; reasons.push(`${facts.distinctSources} منبع از ${facts.independentDomains} دامنه`); }
  else if (facts.distinctSources >= 2) { points += 1; reasons.push(`${facts.distinctSources} منبع`); }
  else reasons.push('شواهد تقاضا محدود است');

  if (facts.competitorCount >= 3 && facts.competitorStores.length >= 2) { points += 2; reasons.push(`${facts.competitorCount} رقیب از ${facts.competitorStores.length} فروشگاه`); }
  else if (facts.competitorCount >= 1) { points += 1; reasons.push(`${facts.competitorCount} رقیب`); }
  else reasons.push('هیچ لیستینگ رقیبی تأیید نشد');

  if (facts.verifiedCompetitorFields >= 3) { points += 1; reasons.push('متریک‌های فروشگاه تأیید شد'); }
  if (facts.hasPersianMarketEvidence) { points += 1; reasons.push('شواهد بازار ایران وجود دارد'); }
  if (facts.demandValidated) { points += 1; reasons.push('تقاضای تکرارشونده مشاهده شد'); }

  const confidence = points >= 5 ? 'high' : points >= 3 ? 'medium' : 'low';
  return { ...scored, confidence, confidenceReason: reasons.join('; ') };
}
