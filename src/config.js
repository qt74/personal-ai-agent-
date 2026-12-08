// Central configuration. Everything comes from environment variables so that
// the same code runs locally (PGlite) and in the cloud (Supabase Postgres).
import crypto from 'node:crypto';

const env = process.env;

export const config = {
  port: Number(env.PORT || 8787),
  publicUrl: env.PUBLIC_URL || `http://localhost:${env.PORT || 8787}`,
  databaseUrl: env.DATABASE_URL || '',            // empty → embedded PGlite in ./data
  dataDir: env.DATA_DIR || './data/pg',
  appSecret: env.APP_SECRET || '',                // 32+ chars, used to encrypt OAuth tokens
  timezone: 'Asia/Qatar',
  currency: 'QAR',
  usdToQar: Number(env.USD_TO_QAR || 3.64),       // QAR is pegged at 3.64 per USD

  anthropicKey: env.ANTHROPIC_API_KEY || '',
  // Model per routing tier. Override with env vars if Anthropic renames models.
  models: {
    light: env.MODEL_LIGHT || 'claude-haiku-5-5',
    mid: env.MODEL_MID || 'claude-sonnet-5-5',
    advanced: env.MODEL_ADVANCED || 'claude-opus-5-5',
  },
  // Prices in USD per million tokens. Left EMPTY on purpose: copy the current
  // numbers from https://www.anthropic.com/pricing into PRICES_JSON. Until you do,
  // costs show as "unpriced" and only token budgets are enforced — the app never
  // invents a cost.
  // Example: PRICES_JSON='{"claude-haiku-5-5":{"in":1,"out":5,"cacheRead":0.1,"cacheWrite":1.25}}'
  prices: safeJson(env.PRICES_JSON, {}),
  webSearchPriceUsd: env.WEB_SEARCH_PRICE_USD ? Number(env.WEB_SEARCH_PRICE_USD) : null,

  google: {
    clientId: env.GOOGLE_CLIENT_ID || '',
    clientSecret: env.GOOGLE_CLIENT_SECRET || '',
  },
  microsoft: {
    clientId: env.MS_CLIENT_ID || '',
    clientSecret: env.MS_CLIENT_SECRET || '',
    tenant: env.MS_TENANT || 'common',
  },
  vapid: {
    publicKey: env.VAPID_PUBLIC_KEY || '',
    privateKey: env.VAPID_PRIVATE_KEY || '',
    subject: env.VAPID_SUBJECT || 'mailto:owner@example.com',
  },
  desktopAgentToken: env.DESKTOP_AGENT_TOKEN || '',
  workerId: env.WORKER_ID || `w-${crypto.randomBytes(3).toString('hex')}`,
};

function safeJson(s, fallback) {
  if (!s) return fallback;
  try { return JSON.parse(s); } catch { console.warn('Invalid JSON in env var, ignoring'); return fallback; }
}

// Defaults for owner-editable settings (stored in the settings table).
export const DEFAULT_SETTINGS = {
  mode: 'eco',                       // eco | balanced | performance | max
  language: 'ar',
  halted: false,                     // emergency stop
  budgets: {
    maxTokensPerRequest: 4000,       // output cap per model call
    maxTokensPerTask: 40000,         // input+output across one task
    maxTokensPerEmployeeDaily: 150000,
    dailyTokens: 400000,
    monthlyTokens: 6000000,
    maxCostPerTaskQar: 2,
    dailySpendQar: 10,
    monthlySpendQar: 150,
  },
  email: {
    autoMoveSpam: false,             // must be explicitly enabled by the owner
    spamConfidence: 0.95,
    blockedSenders: [],
    vipSenders: [],
    summarizeImportant: true,
  },
  planner: {
    wake: '07:00', sleep: '23:30',
    meals: [{ name: 'Breakfast', at: '07:30', min: 30 }, { name: 'Lunch', at: '13:30', min: 45 }, { name: 'Dinner', at: '20:00', min: 45 }],
    prayers: { enabled: false, times: {} },   // e.g. {"Fajr":"04:45","Dhuhr":"11:30",...} entered by owner
    gym: { enabled: true, days: [0, 2, 4], at: '18:00', min: 60 },
    familyMin: 60,
    maxFocusBlockMin: 90,
    breakMin: 15,
  },
};
