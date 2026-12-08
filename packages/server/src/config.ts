import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

function env(name: string, fallback?: string): string | undefined {
  const v = process.env[name];
  return v === undefined || v === '' ? fallback : v;
}

function num(name: string, fallback: number): number {
  const v = process.env[name];
  if (!v) return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function bool(name: string, fallback: boolean): boolean {
  const v = process.env[name];
  if (v === undefined) return fallback;
  return v === '1' || v.toLowerCase() === 'true';
}

const dataDir = path.resolve(env('AI_OS_DATA_DIR', './data')!);
if (!existsSync(dataDir)) mkdirSync(dataDir, { recursive: true });

/**
 * Secrets are never generated into source control. On first run we mint an
 * access token and an encryption key into the data directory so a fresh
 * deployment is secure by default rather than open.
 */
function persistentSecret(file: string, bytes: number): string {
  const p = path.join(dataDir, file);
  if (existsSync(p)) return readFileSync(p, 'utf8').trim();
  const value = randomBytes(bytes).toString('hex');
  writeFileSync(p, value, { mode: 0o600 });
  return value;
}

const accessToken = env('AI_OS_ACCESS_TOKEN') ?? persistentSecret('access-token', 24);
const encryptionKey = env('AI_OS_ENCRYPTION_KEY') ?? persistentSecret('encryption-key', 32);

export const config = {
  env: env('NODE_ENV', 'development')!,
  host: env('AI_OS_HOST', '0.0.0.0')!,
  port: num('AI_OS_PORT', 8787),
  dataDir,
  dbPath: path.join(dataDir, 'ai-os.db'),

  /** Bearer token the iPhone / browser must present. */
  accessToken,
  /** AES-256-GCM key (hex) for the connector secret vault. */
  encryptionKey,
  /** Set false only behind another auth layer. */
  authRequired: bool('AI_OS_AUTH_REQUIRED', true),
  /**
   * How long a device stays signed in before it must present the master
   * token again. Ninety days by default: long enough that a phone is not a
   * nuisance, short enough that a forgotten device does not stay valid.
   */
  sessionTtlMs: num('AI_OS_SESSION_TTL_MS', 90 * 24 * 60 * 60 * 1000),

  ceoName: env('AI_OS_CEO_NAME', 'CEO')!,
  defaultLocale: (env('AI_OS_LOCALE', 'en') === 'ar' ? 'ar' : 'en') as 'en' | 'ar',
  /** Qatari Arabic phrasing is preferred when available. */
  arabicVariant: (env('AI_OS_ARABIC_VARIANT', 'ar-QA') === 'ar' ? 'ar' : 'ar-QA') as 'ar' | 'ar-QA',
  timezone: env('AI_OS_TIMEZONE', 'Asia/Qatar')!,
  /** Reporting currency is QAR; the peg is overridable if it ever moves. */
  usdToQar: num('AI_OS_USD_TO_QAR', 3.64),

  anthropicApiKey: env('ANTHROPIC_API_KEY'),
  /** When no key is present the office still runs, on rules only. */
  get simulated(): boolean {
    return !this.anthropicApiKey;
  },

  budget: {
    dailyUsd: num('AI_OS_DAILY_BUDGET_USD', 2),
    monthlyUsd: num('AI_OS_MONTHLY_BUDGET_USD', 40),
    /** Hard ceiling for any single task, whatever the employee's own cap. */
    maxPerTaskUsd: num('AI_OS_MAX_COST_PER_TASK_USD', 0.35),
    /** Monthly cloud hosting cost, entered by you so totals are honest. */
    infraMonthlyUsd: num('AI_OS_INFRA_MONTHLY_USD', 0),
  },

  /** ECO is the default operating mode: cheapest capable path. */
  defaultMode: env('AI_OS_MODE', 'eco')!,

  /** Cached model results are reused for this long. */
  cacheTtlMs: num('AI_OS_CACHE_TTL_MS', 6 * 60 * 60 * 1000),
  /** How often the scheduler ticks (zero-token routines). */
  tickMs: num('AI_OS_TICK_MS', 60_000),
  /** Drop animation and polling cost on weak devices. */
  lowResourceDefault: bool('AI_OS_LOW_RESOURCE', false),
  /** How long a desktop host may be silent before it counts as offline. */
  desktopTimeoutMs: num('AI_OS_DESKTOP_TIMEOUT_MS', 90_000),
  /** Serve the built web client from the API process. */
  serveWeb: bool('AI_OS_SERVE_WEB', true),
  webDist: path.resolve(env('AI_OS_WEB_DIST', '../web/dist')!),
  corsOrigin: env('AI_OS_CORS_ORIGIN', '*')!,
} as const;

export type Config = typeof config;
