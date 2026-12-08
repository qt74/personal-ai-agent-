// Token budget controller + model routing. All deterministic, zero tokens.
import { config } from './config.js';
import { q, q1, getSetting } from './db.js';

const TIERS = ['light', 'mid', 'advanced'];

// Price lookup. Returns null if the owner has not configured a price, so cost is
// reported as unknown instead of guessed.
export function costUsd(model, u) {
  const p = config.prices[model];
  if (!p) return null;
  const m = 1e6;
  let c = (u.input_tokens * p.in + u.output_tokens * p.out
    + (u.cache_read_tokens || 0) * (p.cacheRead ?? p.in) + (u.cache_write_tokens || 0) * (p.cacheWrite ?? p.in)) / m;
  if (u.web_searches) {
    if (config.webSearchPriceUsd == null) return null;
    c += u.web_searches * config.webSearchPriceUsd;
  }
  return c;
}
export const toQar = (usd) => (usd == null ? null : usd * config.usdToQar);

// Complexity estimate from the request itself.
export function estimateComplexity(text) {
  let score = 0;
  if (text.length > 600) score++;
  if (text.length > 2000) score++;
  if (/\b(analy[sz]e|strategy|compare|evaluate|architecture|trade-?offs?|in depth|detailed report|plan .* (month|semester))\b|حلل|قارن|استراتيجية|تقرير مفصل/i.test(text)) score++;
  if (/\b(code|debug|implement|prove|derive)\b|برمج/i.test(text)) score++;
  return score; // 0..4
}

// Pick tier from: employee default, complexity, operating mode, explicit override.
export function chooseTier({ employeeTier = 'light', complexity = 0, mode = 'eco', important = false, override = null }) {
  if (override && TIERS.includes(override)) return override;
  let idx = TIERS.indexOf(employeeTier);
  if (complexity >= 2) idx++;
  if (complexity >= 4) idx++;
  if (mode === 'eco') idx = Math.min(idx, complexity >= 3 ? 1 : 0);
  if (mode === 'balanced') idx = Math.min(idx, 1);
  if (mode === 'performance') idx = Math.max(idx, 1);
  if (mode === 'max' && important) idx = 2;
  return TIERS[Math.max(0, Math.min(2, idx))];
}

const estTokens = (s) => Math.ceil((s || '').length / 3.5);
export { estTokens };

// Sums of real recorded usage.
export async function usageTotals() {
  const r = await q1(`SELECT
     COALESCE(SUM(input_tokens+output_tokens+cache_read_tokens+cache_write_tokens) FILTER (WHERE at >= date_trunc('day', now() AT TIME ZONE 'Asia/Qatar') AT TIME ZONE 'Asia/Qatar'),0) AS day_tokens,
     COALESCE(SUM(cost_usd) FILTER (WHERE at >= date_trunc('day', now() AT TIME ZONE 'Asia/Qatar') AT TIME ZONE 'Asia/Qatar'),0) AS day_usd,
     COALESCE(SUM(input_tokens+output_tokens+cache_read_tokens+cache_write_tokens) FILTER (WHERE at >= date_trunc('month', now() AT TIME ZONE 'Asia/Qatar') AT TIME ZONE 'Asia/Qatar'),0) AS month_tokens,
     COALESCE(SUM(cost_usd) FILTER (WHERE at >= date_trunc('month', now() AT TIME ZONE 'Asia/Qatar') AT TIME ZONE 'Asia/Qatar'),0) AS month_usd,
     COUNT(*) FILTER (WHERE cost_usd IS NULL) AS unpriced_calls
   FROM usage`);
  return { dayTokens: Number(r.day_tokens), dayUsd: Number(r.day_usd), monthTokens: Number(r.month_tokens), monthUsd: Number(r.month_usd), unpricedCalls: Number(r.unpriced_calls) };
}

// Check every configured limit BEFORE a model call. Returns {ok, reason}.
export async function checkBudget({ taskId, employeeId, model, promptText, maxOutput, essential = true }) {
  const b = (await getSetting('budgets'));
  const est = estTokens(promptText) + maxOutput;
  if (maxOutput > b.maxTokensPerRequest) return { ok: false, reason: `Request output cap ${maxOutput} > limit ${b.maxTokensPerRequest}` };

  const t = await usageTotals();
  if (t.dayTokens + est > b.dailyTokens) return { ok: false, reason: 'Daily token budget reached', hard: true };
  if (t.monthTokens + est > b.monthlyTokens) return { ok: false, reason: 'Monthly token budget reached', hard: true };
  if (toQar(t.dayUsd) >= b.dailySpendQar) return { ok: false, reason: 'Daily spending limit reached', hard: true };
  if (toQar(t.monthUsd) >= b.monthlySpendQar) return { ok: false, reason: 'Monthly spending limit reached', hard: true };
  // Nonessential (background) work pauses at 80% of the daily budget.
  if (!essential && t.dayTokens + est > b.dailyTokens * 0.8) return { ok: false, reason: 'Nonessential work paused: 80% of daily budget used' };

  if (taskId) {
    const tk = await q1('SELECT COALESCE(SUM(input_tokens+output_tokens+cache_read_tokens+cache_write_tokens),0) AS tok, COALESCE(SUM(cost_usd),0) AS usd FROM usage WHERE task_id=$1', [taskId]);
    if (Number(tk.tok) + est > b.maxTokensPerTask) return { ok: false, reason: 'Task token limit reached' };
    if (toQar(Number(tk.usd)) >= b.maxCostPerTaskQar) return { ok: false, reason: 'Task cost limit reached' };
  }
  if (employeeId) {
    const e = await q1(`SELECT COALESCE(SUM(input_tokens+output_tokens+cache_read_tokens+cache_write_tokens),0) AS tok FROM usage
      WHERE employee_id=$1 AND at >= date_trunc('day', now() AT TIME ZONE 'Asia/Qatar') AT TIME ZONE 'Asia/Qatar'`, [employeeId]);
    if (Number(e.tok) + est > b.maxTokensPerEmployeeDaily) return { ok: false, reason: 'Employee daily token limit reached' };
  }
  // Pre-flight cost estimate for the task cost cap.
  const estCost = toQar(costUsd(model, { input_tokens: estTokens(promptText), output_tokens: maxOutput }));
  return { ok: true, estimatedTokens: est, estimatedCostQar: estCost };
}

export async function recordUsage(row) {
  const cost = costUsd(row.model, row);
  await q(`INSERT INTO usage(task_id,employee_id,model,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,web_searches,cost_usd,latency_ms)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [row.task_id, row.employee_id, row.model, row.input_tokens, row.output_tokens, row.cache_read_tokens || 0, row.cache_write_tokens || 0, row.web_searches || 0, cost, row.latency_ms || null]);
  return cost;
}

export async function usageReport() {
  const totals = await usageTotals();
  const byEmployee = await q(`SELECT employee_id, model, SUM(input_tokens)::int AS input, SUM(output_tokens)::int AS output,
      SUM(cache_read_tokens)::int AS cached, SUM(cost_usd) AS usd, COUNT(*)::int AS calls
    FROM usage WHERE at >= date_trunc('month', now() AT TIME ZONE 'Asia/Qatar') AT TIME ZONE 'Asia/Qatar'
    GROUP BY employee_id, model ORDER BY SUM(input_tokens+output_tokens) DESC`);
  const daily = await q(`SELECT to_char(at AT TIME ZONE 'Asia/Qatar','YYYY-MM-DD') AS day, SUM(input_tokens+output_tokens)::int AS tokens, SUM(cost_usd) AS usd
    FROM usage WHERE at > now() - interval '30 days' GROUP BY 1 ORDER BY 1`);
  const map = (x) => (x == null ? null : Number(x) * config.usdToQar);
  return {
    currency: 'QAR',
    pricesConfigured: Object.keys(config.prices),
    today: { tokens: totals.dayTokens, costQar: map(totals.dayUsd) },
    month: { tokens: totals.monthTokens, costQar: map(totals.monthUsd) },
    unpricedCalls: totals.unpricedCalls,
    byEmployee: byEmployee.map((r) => ({ ...r, costQar: map(r.usd) })),
    daily: daily.map((r) => ({ ...r, costQar: map(r.usd) })),
    budgets: await getSetting('budgets'),
  };
}
