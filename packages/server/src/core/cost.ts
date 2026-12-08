import type { BudgetStatus, CostEntry, CostKind, ModelTier } from '@ai-os/shared';
import { priceCall } from '@ai-os/shared';
import { config } from '../config.js';
import { bumpCounter, getDb, nowIso, readCounter } from '../db/index.js';
import { publish } from './bus.js';
import { id } from './ids.js';
import { operatingMode } from './state.js';

/**
 * The cost ledger. Every figure reported to the CEO is either read straight
 * from this table (measured) or explicitly labelled an estimate. No savings
 * number is ever invented.
 */

const C_ZERO_OPS = 'zero_token_ops';
const C_MODEL_OPS = 'model_ops';
const C_CACHE_HITS = 'cache_hits';
/** Accumulated ESTIMATE of spend avoided; always presented with its basis. */
const C_AVOIDED_EST = 'avoided_usd_estimate';

function dayKey(d = new Date()): string {
  return d.toISOString().slice(0, 10);
}
function monthKey(d = new Date()): string {
  return d.toISOString().slice(0, 7);
}

function insertEntry(entry: CostEntry): void {
  getDb()
    .prepare(
      `INSERT INTO cost_entries(id, kind, task_id, employee_id, source, tokens_in, tokens_out, cached_in, cost_usd, at)
       VALUES(@id, @kind, @taskId, @employeeId, @source, @tokensIn, @tokensOut, @cachedIn, @costUsd, @at)`,
    )
    .run(entry);
}

/** Record a real model call from measured usage returned by the API. */
export function recordModelCall(args: {
  taskId?: string | null;
  employeeId?: string | null;
  tier: ModelTier;
  model: string;
  tokensIn: number;
  tokensOut: number;
  cachedIn?: number;
  cacheWrites?: number;
}): CostEntry {
  const cachedIn = args.cachedIn ?? 0;
  const costUsd = priceCall(
    args.tier,
    args.tokensIn,
    args.tokensOut,
    cachedIn,
    args.cacheWrites ?? 0,
  );
  const entry: CostEntry = {
    id: id('cost'),
    kind: 'model',
    taskId: args.taskId ?? null,
    employeeId: args.employeeId ?? null,
    source: args.model,
    tokensIn: args.tokensIn,
    tokensOut: args.tokensOut,
    cachedIn,
    costUsd,
    at: nowIso(),
  };
  insertEntry(entry);
  bumpCounter(C_MODEL_OPS);
  if (args.employeeId) {
    getDb()
      .prepare(
        `UPDATE employee_runtime SET tokens_in = tokens_in + ?, tokens_out = tokens_out + ?,
           cost_usd = cost_usd + ? WHERE employee_id = ?`,
      )
      .run(args.tokensIn, args.tokensOut, costUsd, args.employeeId);
  }
  publish({ type: 'budget', data: budgetStatus() });
  return entry;
}

/** Record external credit spend (image generation, build credits, and so on). */
export function recordExternalCost(args: {
  taskId?: string | null;
  employeeId?: string | null;
  service: string;
  costUsd: number;
  kind?: CostKind;
}): CostEntry {
  const entry: CostEntry = {
    id: id('cost'),
    kind: args.kind ?? 'external_credits',
    taskId: args.taskId ?? null,
    employeeId: args.employeeId ?? null,
    source: args.service,
    tokensIn: 0,
    tokensOut: 0,
    cachedIn: 0,
    costUsd: args.costUsd,
    at: nowIso(),
  };
  insertEntry(entry);
  publish({ type: 'budget', data: budgetStatus() });
  return entry;
}

/**
 * Count an operation that completed with no model call.
 *
 * The count is a measured fact. The avoided-spend figure is an ESTIMATE: it
 * prices the same work at the tier the router would have chosen, using a fixed
 * reference size. That assumption is reported alongside the number so it can
 * never be mistaken for measured spend.
 */
const REF_TOKENS_IN = 900;
const REF_TOKENS_OUT = 350;

export function recordZeroTokenOp(avoidedTier: ModelTier, isCacheHit = false): number {
  const estimate = priceCall(avoidedTier, REF_TOKENS_IN, REF_TOKENS_OUT);
  bumpCounter(C_ZERO_OPS);
  if (isCacheHit) bumpCounter(C_CACHE_HITS);
  bumpCounter(C_AVOIDED_EST, estimate);
  publish({ type: 'budget', data: budgetStatus() });
  return estimate;
}

function sumSince(prefix: string, kind?: CostKind): number {
  const row = kind
    ? (getDb()
        .prepare(
          `SELECT COALESCE(SUM(cost_usd), 0) AS total FROM cost_entries WHERE at LIKE ? AND kind = ?`,
        )
        .get(`${prefix}%`, kind) as { total: number })
    : (getDb()
        .prepare(`SELECT COALESCE(SUM(cost_usd), 0) AS total FROM cost_entries WHERE at LIKE ?`)
        .get(`${prefix}%`) as { total: number });
  return row.total;
}

function tokensSince(prefix: string): { tin: number; tout: number; cached: number } {
  const row = getDb()
    .prepare(
      `SELECT COALESCE(SUM(tokens_in),0) AS tin, COALESCE(SUM(tokens_out),0) AS tout,
              COALESCE(SUM(cached_in),0) AS cached
       FROM cost_entries WHERE at LIKE ?`,
    )
    .get(`${prefix}%`) as { tin: number; tout: number; cached: number };
  return row;
}

export function budgetStatus(): BudgetStatus {
  const today = dayKey();
  const month = monthKey();
  const spentTodayUsd = sumSince(today);
  const spentMonthUsd = sumSince(month);
  const tok = tokensSince(today);

  const overDaily = spentTodayUsd >= config.budget.dailyUsd;
  const overMonthly = spentMonthUsd >= config.budget.monthlyUsd;

  return {
    mode: operatingMode(),
    currency: 'QAR',
    usdToQar: config.usdToQar,
    dailyLimitUsd: config.budget.dailyUsd,
    monthlyLimitUsd: config.budget.monthlyUsd,
    maxCostPerTaskUsd: config.budget.maxPerTaskUsd,
    spentTodayUsd,
    spentMonthUsd,
    modelSpendTodayUsd: sumSince(today, 'model'),
    externalSpendTodayUsd: sumSince(today, 'external_credits'),
    infraSpendMonthUsd: config.budget.infraMonthlyUsd,
    tokensInToday: tok.tin,
    tokensOutToday: tok.tout,
    cachedInToday: tok.cached,
    zeroTokenOps: readCounter(C_ZERO_OPS),
    modelOps: readCounter(C_MODEL_OPS),
    cacheHits: readCounter(C_CACHE_HITS),
    estimatedAvoidedUsd: readCounter(C_AVOIDED_EST),
    avoidedBasis: {
      en: `Estimate only: each of the ${readCounter(C_ZERO_OPS)} zero-token operations priced at ${REF_TOKENS_IN} input + ${REF_TOKENS_OUT} output tokens on the tier the router would otherwise have used. Not measured spend.`,
      ar: `تقدير فقط: كل عملية من ${readCounter(C_ZERO_OPS)} عملية بلا رموز حُسبت بـ ${REF_TOKENS_IN} رمز إدخال و${REF_TOKENS_OUT} رمز إخراج على الطبقة التي كان سيختارها الموجّه. ليست إنفاقاً مقيساً.`,
    },
    throttled: overDaily || overMonthly,
    throttleReason: overDaily
      ? { en: 'daily spending cap reached', ar: 'بلغت حد الإنفاق اليومي' }
      : overMonthly
        ? { en: 'monthly spending cap reached', ar: 'بلغت حد الإنفاق الشهري' }
        : null,
  };
}

/** Spend by this employee today, for its own per-employee cap. */
export function spentTodayByEmployee(employeeId: string): number {
  const row = getDb()
    .prepare(
      `SELECT COALESCE(SUM(cost_usd), 0) AS total FROM cost_entries
       WHERE employee_id = ? AND at LIKE ?`,
    )
    .get(employeeId, `${dayKey()}%`) as { total: number };
  return row.total;
}

export interface SpendDecision {
  ok: boolean;
  reason?: { en: string; ar: string };
}

/**
 * Consulted before every model call: global caps, the per-employee daily cap,
 * and the per-task ceiling. When any is hit, the office keeps working on rules
 * rather than quietly overspending.
 */
export function canSpend(args: {
  employeeId: string;
  employeeDailyCapUsd: number;
  taskSpentUsd?: number;
  estimatedUsd?: number;
}): SpendDecision {
  const b = budgetStatus();
  if (b.throttled) return { ok: false, reason: b.throttleReason! };

  const est = args.estimatedUsd ?? 0;
  if (b.spentTodayUsd + est > b.dailyLimitUsd) {
    return {
      ok: false,
      reason: { en: 'this call would exceed the daily cap', ar: 'هذا النداء يتجاوز الحد اليومي' },
    };
  }
  const mine = spentTodayByEmployee(args.employeeId);
  if (mine + est > args.employeeDailyCapUsd) {
    return {
      ok: false,
      reason: {
        en: `this employee has reached its own daily cap of $${args.employeeDailyCapUsd.toFixed(2)}`,
        ar: `بلغ هذا الموظف حدّه اليومي ${args.employeeDailyCapUsd.toFixed(2)}$`,
      },
    };
  }
  if ((args.taskSpentUsd ?? 0) + est > config.budget.maxPerTaskUsd) {
    return {
      ok: false,
      reason: {
        en: `this task has reached the per-task ceiling of $${config.budget.maxPerTaskUsd.toFixed(2)}`,
        ar: `بلغت هذه المهمة سقف المهمة الواحدة ${config.budget.maxPerTaskUsd.toFixed(2)}$`,
      },
    };
  }
  return { ok: true };
}

function rowToEntry(r: Record<string, any>): CostEntry {
  return {
    id: r['id'] as string,
    kind: r['kind'] as CostKind,
    taskId: r['task_id'] as string | null,
    employeeId: r['employee_id'] as string | null,
    source: r['source'] as string,
    tokensIn: r['tokens_in'] as number,
    tokensOut: r['tokens_out'] as number,
    cachedIn: r['cached_in'] as number,
    costUsd: r['cost_usd'] as number,
    at: r['at'] as string,
  };
}

export function costHistory(limit = 100): CostEntry[] {
  const rows = getDb()
    .prepare(`SELECT * FROM cost_entries ORDER BY at DESC LIMIT ?`)
    .all(limit) as Array<Record<string, any>>;
  return rows.map(rowToEntry);
}

/** Measured per-employee totals for the cost view. */
export function costByEmployee(): Array<{ employeeId: string; costUsd: number; tokensIn: number; tokensOut: number }> {
  const rows = getDb()
    .prepare(
      `SELECT employee_id, COALESCE(SUM(cost_usd),0) AS cost_usd,
              COALESCE(SUM(tokens_in),0) AS tokens_in, COALESCE(SUM(tokens_out),0) AS tokens_out
       FROM cost_entries WHERE employee_id IS NOT NULL
       GROUP BY employee_id ORDER BY cost_usd DESC`,
    )
    .all() as Array<Record<string, any>>;
  return rows.map((r) => ({
    employeeId: r['employee_id'] as string,
    costUsd: r['cost_usd'] as number,
    tokensIn: r['tokens_in'] as number,
    tokensOut: r['tokens_out'] as number,
  }));
}
