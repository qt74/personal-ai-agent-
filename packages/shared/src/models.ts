import type { ModelSpec, ModelTier, OperatingMode } from './types.js';

/**
 * Model catalogue with first-party Claude API list prices, USD per 1M tokens.
 * Cache writes bill at 1.25x the input rate; cache reads at the rates below.
 */
export const MODELS: Record<ModelTier, ModelSpec> = {
  nano: {
    id: 'claude-haiku-5-5',
    tier: 'nano',
    label: 'Claude Haiku 5.5',
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
    cacheReadPerMTok: 0.01,
    cacheWritePerMTok: 0.125,
    contextTokens: 1_000_000,
  },
  standard: {
    id: 'claude-sonnet-5-5',
    tier: 'standard',
    label: 'Claude Sonnet 5.5',
    inputPerMTok: 2.0,
    outputPerMTok: 10.0,
    cacheReadPerMTok: 0.1,
    cacheWritePerMTok: 2.5,
    contextTokens: 1_000_000,
  },
  deep: {
    id: 'claude-opus-5-5',
    tier: 'deep',
    label: 'Claude Opus 5.5',
    inputPerMTok: 4.0,
    outputPerMTok: 20.0,
    cacheReadPerMTok: 0.2,
    cacheWritePerMTok: 5.0,
    contextTokens: 1_000_000,
  },
};

export const TIER_ORDER: ModelTier[] = ['nano', 'standard', 'deep'];

export function modelForTier(tier: ModelTier): ModelSpec {
  return MODELS[tier];
}

export function specById(id: string): ModelSpec | undefined {
  return TIER_ORDER.map((t) => MODELS[t]).find((m) => m.id === id);
}

/**
 * Price a completed call from measured usage. `cachedIn` is the portion of
 * input served from the prompt cache and is billed at the cheaper read rate.
 */
export function priceCall(
  tier: ModelTier,
  tokensIn: number,
  tokensOut: number,
  cachedIn = 0,
  cacheWrites = 0,
): number {
  const m = MODELS[tier];
  const fresh = Math.max(0, tokensIn - cachedIn - cacheWrites);
  return (
    (fresh / 1_000_000) * m.inputPerMTok +
    (cachedIn / 1_000_000) * m.cacheReadPerMTok +
    (cacheWrites / 1_000_000) * m.cacheWritePerMTok +
    (tokensOut / 1_000_000) * m.outputPerMTok
  );
}

// ---------------------------------------------------------------------------
// Operating modes
// ---------------------------------------------------------------------------

export interface ModeProfile {
  mode: OperatingMode;
  /** The router may never escalate above this tier in this mode. */
  maxTier: ModelTier;
  /** Reasoning effort passed to the model. */
  effort: 'low' | 'medium' | 'high' | 'xhigh';
  /** Multiplier applied to each employee's per-task token ceiling. */
  tokenBudgetFactor: number;
  /** Complexity score required before escalating past `nano`. */
  escalateAt: number;
  label: { en: string; ar: string };
  /** Plain statement of what this mode actually does to routing and spend. */
  description: { en: string; ar: string };
}

/** ECO is the default: cheapest capable path, rules preferred over models. */
export const MODE_PROFILES: Record<OperatingMode, ModeProfile> = {
  eco: {
    mode: 'eco',
    maxTier: 'standard',
    effort: 'low',
    tokenBudgetFactor: 0.6,
    escalateAt: 0.55,
    label: { en: 'Eco', ar: 'اقتصادي' },
    description: {
      en: 'Rules and cache first. Models only when nothing cheaper can do the job, capped at Sonnet, low effort, per-task token ceilings cut to 60%.',
      ar: 'القواعد والتخزين أولاً. لا يُستخدم النموذج إلا عند الضرورة، بحدّ أقصى Sonnet، وجهد منخفض، وسقف رموز مخفَّض إلى 60%.',
    },
  },
  balanced: {
    mode: 'balanced',
    maxTier: 'standard',
    effort: 'medium',
    tokenBudgetFactor: 1,
    escalateAt: 0.4,
    label: { en: 'Balanced', ar: 'متوازن' },
    description: {
      en: 'Rules and cache still come first, but escalation to Sonnet happens sooner and token ceilings are at their nominal value.',
      ar: 'القواعد والتخزين أولاً، مع تصعيد أسرع إلى Sonnet وسقف رموز بالقيمة الاعتيادية.',
    },
  },
  performance: {
    mode: 'performance',
    maxTier: 'deep',
    effort: 'high',
    tokenBudgetFactor: 1.5,
    escalateAt: 0.3,
    label: { en: 'Performance', ar: 'أداء' },
    description: {
      en: 'Opus is allowed for genuinely complex work, with high effort and 1.5× token ceilings. Costs noticeably more.',
      ar: 'يُسمح باستخدام Opus للمهام المعقدة فعلاً، بجهد عالٍ وسقف رموز 1.5×. التكلفة أعلى بوضوح.',
    },
  },
  max_quality: {
    mode: 'max_quality',
    maxTier: 'deep',
    effort: 'xhigh',
    tokenBudgetFactor: 2.5,
    escalateAt: 0.2,
    label: { en: 'Maximum quality', ar: 'أقصى جودة' },
    description: {
      en: 'Opus with extra-high effort and 2.5× token ceilings. Use for decisions worth the spend; daily caps still apply.',
      ar: 'Opus بجهد مرتفع جداً وسقف رموز 2.5×. للقرارات التي تستحق التكلفة؛ وتبقى الحدود اليومية سارية.',
    },
  },
};

export const DEFAULT_MODE: OperatingMode = 'eco';

/** Clamp a tier to what the active mode allows. */
export function clampTier(tier: ModelTier, mode: OperatingMode): ModelTier {
  const cap = MODE_PROFILES[mode].maxTier;
  return TIER_ORDER.indexOf(tier) > TIER_ORDER.indexOf(cap) ? cap : tier;
}

// ---------------------------------------------------------------------------
// Currency
// ---------------------------------------------------------------------------

/**
 * QAR is pegged to USD at 3.64. Overridable via AI_OS_USD_TO_QAR if the peg
 * ever moves, so figures are never silently wrong.
 */
export const DEFAULT_USD_TO_QAR = 3.64;

export function usdToQar(usd: number, rate = DEFAULT_USD_TO_QAR): number {
  return usd * rate;
}

export function formatQar(usd: number, rate = DEFAULT_USD_TO_QAR, locale = 'en'): string {
  const value = usdToQar(usd, rate);
  const digits = value < 1 ? 4 : 2;
  return locale === 'ar'
    ? `${value.toFixed(digits)} ر.ق`
    : `QAR ${value.toFixed(digits)}`;
}
