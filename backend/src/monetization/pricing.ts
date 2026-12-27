export const PRICE_TIERS_TOMAN = [49000, 69000, 79000, 99000, 119000, 149000, 179000, 199000] as const;

export interface PricingPlan {
  strategy: 'freemium' | 'paid_plus_iap' | 'free_ads';
  priceToman: number;
  currency: 'IRT';
  tier: number;
  reason: string;
  freeFeatures: string[];
  premiumFeatures: string[];
  products: Array<{ skuId: string; title: string; titleEn: string; price: number; type: 'inapp' }>;
  adSupported: boolean;
  computedAt: string;
}

interface PricingInput {
  appName?: string;
  category?: string;
  score?: number;
  features?: string[];
  premiumFeatures?: string[];
  complexity?: string;
  hasIap?: boolean;
  monetization?: unknown;
  targetAudience?: string;
}

const CATEGORY_BOOST: Record<string, number> = {
  finance: 10, health: 9, productivity: 8, education: 7, travel: 7,
  lifestyle: 6, utility: 6, food: 5, social: 4, entertainment: 3, game: 3,
};

function featureCount(input: PricingInput): number {
  return Math.max(0, Array.isArray(input.features) ? input.features.length : 0);
}

function premiumFeatureList(input: PricingInput): string[] {
  const provided = Array.isArray(input.premiumFeatures) ? input.premiumFeatures.filter(Boolean).map(String) : [];
  const base = provided.length ? provided : [
    'دسترسی کامل به همهٔ قابلیت‌ها',
    'حذف تبلیغات',
    'خروجی و گزارش‌های پیشرفته',
    'دادهٔ نامحدود و همگام‌سازی اختیاری',
  ];
  return base.slice(0, 6);
}

/**
 * Transparent Myket pricing engine: keeps prices inside the documented reference
 * tiers (49k..199k) and may step above the reference ceiling for unusually rich
 * products, recording a human-readable justification for every decision.
 */
export function decidePricing(input: PricingInput): PricingPlan {
  const features = Array.isArray(input.features) ? input.features.filter(Boolean).map(String) : [];
  const score = Math.max(0, Math.min(100, Number(input.score) || 60));
  const category = String(input.category || 'utility').toLowerCase();
  const value = Math.round(
    score * 0.35
    + Math.min(10, featureCount(input)) * 3.5
    + (CATEGORY_BOOST[category] ?? 5)
    + (input.hasIap ? 6 : 0)
  );
  let tierIndex = 0;
  let reason = '';
  if (value >= 78) { tierIndex = 7; reason = `ارزش محصول بالا (امتیاز ${score}، ${features.length || featureCount(input)} قابلیت اصلی، دستهٔ ${category}) — بالاترین پلهٔ مرجع.`; }
  else if (value >= 68) { tierIndex = 6; reason = `ویژگی‌های قوی و مخاطب هدف مشخص — پلهٔ ${PRICE_TIERS_TOMAN[6].toLocaleString('fa-IR')} تومان متناسب با ارزش محصول.`; }
  else if (value >= 58) { tierIndex = 5; reason = `کیفیت و دامنهٔ قابلیت‌ها در سطح متوسط-بالا — پلهٔ ${PRICE_TIERS_TOMAN[5].toLocaleString('fa-IR')} تومان.`; }
  else if (value >= 48) { tierIndex = 4; reason = `محصول کامل با قابلیت‌های مفید — پلهٔ ${PRICE_TIERS_TOMAN[4].toLocaleString('fa-IR')} تومان.`; }
  else if (value >= 38) { tierIndex = 3; reason = `ارزش متعادل برای مخاطب عمومی — پلهٔ ${PRICE_TIERS_TOMAN[3].toLocaleString('fa-IR')} تومان.`; }
  else if (value >= 28) { tierIndex = 2; reason = `قابلیت‌های پایه و مصرف روزمره — پلهٔ ${PRICE_TIERS_TOMAN[2].toLocaleString('fa-IR')} تومان.`; }
  else if (value >= 18) { tierIndex = 1; reason = `محصول سبک با قابلیت‌های محدود — پلهٔ ${PRICE_TIERS_TOMAN[1].toLocaleString('fa-IR')} تومان.`; }
  else { tierIndex = 0; reason = `محصول ساده با هدف جذب اولیه — کمترین پلهٔ مرجع ${PRICE_TIERS_TOMAN[0].toLocaleString('fa-IR')} تومان.`; }

  // Exceptional depth may justify one step above the reference range.
  if (value >= 92 || (features.length >= 8 && category === 'finance')) {
    tierIndex = 7;
    const base = PRICE_TIERS_TOMAN[7];
    const price = 229000;
    return buildPlan(price, tierIndex, `${reason} با توجه به عمق استثنایی محصول، قیمت ۲۲۹٬۰۰۰ تومان (بالاتر از سقف مرجع) پیشنهاد می‌شود.`, input, features);
  }
  const price = PRICE_TIERS_TOMAN[tierIndex];
  return buildPlan(price, tierIndex, reason, input, features);
}

function buildPlan(price: number, tierIndex: number, reason: string, input: PricingInput, features: string[]): PricingPlan {
  const premium = premiumFeatureList(input);
  return {
    strategy: 'freemium',
    priceToman: price,
    currency: 'IRT',
    tier: tierIndex,
    reason,
    freeFeatures: features.slice(0, 5).length ? features.slice(0, 5) : ['استفادهٔ پایه از قابلیت‌های اصلی'],
    premiumFeatures: premium,
    products: [{
      skuId: 'premium_unlock',
      title: 'نسخهٔ کامل',
      titleEn: 'Premium Unlock',
      price,
      type: 'inapp',
    }],
    adSupported: true,
    computedAt: new Date().toISOString(),
  };
}

export function pricingFromPlan(plan: Record<string, unknown> | null | undefined, score?: number, fallback?: { appName?: string }): PricingPlan {
  const p = plan || {};
  const features = Array.isArray(p.mvpFeatures) ? (p.mvpFeatures as unknown[]).map(String)
    : Array.isArray(p.coreFeatures) ? (p.coreFeatures as unknown[]).map(String) : [];
  const monetization = p.monetization;
  const hasIap = typeof monetization === 'string'
    ? /خرید|اشتراک|premium|iap|billing|پرداخت/i.test(monetization)
    : Boolean(monetization);
  const existingPremium = Array.isArray((p as { premiumFeatures?: unknown }).premiumFeatures)
    ? ((p as { premiumFeatures?: unknown[] }).premiumFeatures || []).map(String) : [];
  return decidePricing({
    appName: String(p.appName || fallback?.appName || ''),
    category: String(p.category || 'utility'),
    score: Number(score ?? p.score ?? 55),
    features,
    premiumFeatures: existingPremium,
    complexity: String(p.complexity || ''),
    hasIap,
    monetization,
    targetAudience: String(p.targetAudience || ''),
  });
}
