// Thin wrapper over the Anthropic Messages API. Every call is budget-checked
// first and its REAL usage (from the API response) is written to the ledger.
import { config } from './config.js';
import { checkBudget, recordUsage, toQar } from './budget.js';
import { emit } from './events.js';

let client = null;
let testClient = null;
export function setTestClient(c) { testClient = c; }   // used by the test suite only

async function getClient() {
  if (testClient) return testClient;
  if (!config.anthropicKey) throw Object.assign(new Error('ANTHROPIC_API_KEY is not set. Add it in your environment to enable AI employees.'), { permanent: true });
  if (!client) {
    const Anthropic = (await import('@anthropic-ai/sdk')).default;
    client = new Anthropic({ apiKey: config.anthropicKey, maxRetries: 2 });
  }
  return client;
}

export class BudgetError extends Error { constructor(msg, hard) { super(msg); this.budget = true; this.hard = hard; this.permanent = true; } }

/**
 * One model call. `system` is [{text, cache:true}] blocks; messages per API.
 * Returns the raw response.
 */
export async function callModel({ model, system, messages, tools, maxTokens, taskId, employeeId, essential = true }) {
  const promptText = system.map((s) => s.text).join('\n') + JSON.stringify(messages) + (tools ? JSON.stringify(tools) : '');
  const check = await checkBudget({ taskId, employeeId, model, promptText, maxOutput: maxTokens, essential });
  if (!check.ok) throw new BudgetError(check.reason, check.hard);

  const c = await getClient();
  const t0 = Date.now();
  const res = await c.messages.create({
    model,
    max_tokens: maxTokens,
    system: system.map((s) => ({ type: 'text', text: s.text, ...(s.cache ? { cache_control: { type: 'ephemeral' } } : {}) })),
    messages,
    ...(tools && tools.length ? { tools } : {}),
  });
  const u = res.usage || {};
  const row = {
    task_id: taskId, employee_id: employeeId, model: res.model || model,
    input_tokens: u.input_tokens || 0, output_tokens: u.output_tokens || 0,
    cache_read_tokens: u.cache_read_input_tokens || 0, cache_write_tokens: u.cache_creation_input_tokens || 0,
    web_searches: u.server_tool_use?.web_search_requests || 0, latency_ms: Date.now() - t0,
  };
  const usd = await recordUsage(row);
  await emit('usage', { employeeId, taskId, data: { ...row, costQar: toQar(usd) } });
  return res;
}
