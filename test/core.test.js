import { test, before } from 'node:test';
import assert from 'node:assert/strict';

process.env.APP_SECRET = 'test_secret_test_secret_test_secret_12';
process.env.PRICES_JSON = JSON.stringify({ 'claude-haiku-5-5': { in: 1, out: 5 } }); // test-only prices
const { buildServer } = await import('../src/server.js');
const { q, q1, setSetting, getSetting } = await import('../src/db.js');
const { chooseTier, costUsd, estimateComplexity } = await import('../src/budget.js');
const { routeEmployee } = await import('../src/employees.js');
const { classifyEmail, detectDeadline } = await import('../src/integrations/email-rules.js');
const { buildDayPlan } = await import('../src/modules/planner.js');
const { setTestClient } = await import('../src/llm.js');
const { processTask } = await import('../src/engine.js');
const { createTask } = await import('../src/queue.js');
const { handleCommand } = await import('../src/commands.js');
const { totp } = await import('../src/totp.js');
const { qatarDate, qatarWeekday } = await import('../src/time.js');

let app;
before(async () => { app = await buildServer({ dbOpts: { memory: true }, background: false }); });

test('model routing respects mode', () => {
  assert.equal(chooseTier({ employeeTier: 'light', complexity: 0, mode: 'eco' }), 'light');
  assert.equal(chooseTier({ employeeTier: 'mid', complexity: 0, mode: 'eco' }), 'light');
  assert.equal(chooseTier({ employeeTier: 'mid', complexity: 3, mode: 'eco' }), 'mid');
  assert.equal(chooseTier({ employeeTier: 'light', complexity: 4, mode: 'performance' }), 'advanced');
  assert.equal(chooseTier({ employeeTier: 'light', complexity: 0, mode: 'max', important: true }), 'advanced');
  assert.ok(estimateComplexity('Analyze and compare these two strategies in depth') >= 1);
});

test('cost is null (never invented) for unpriced models', () => {
  assert.equal(costUsd('claude-sonnet-5-5', { input_tokens: 1000, output_tokens: 100 }), null);
  assert.equal(costUsd('claude-haiku-5-5', { input_tokens: 1e6, output_tokens: 0 }), 1);
});

test('zero-token routing to employees', () => {
  assert.equal(routeEmployee('Summarize my inbox'), 'email');
  assert.equal(routeEmployee('عندي امتحان embedded الأسبوع الجاي'), 'academic');
  assert.equal(routeEmployee('How are Elegant Baby sales this month?'), 'business');
  assert.equal(routeEmployee('hello'), 'chief');
});

test('email rules run before AI', () => {
  const r = { blockedSenders: ['spam.biz'], vipSenders: ['dean@lu.edu.qa'] };
  assert.equal(classifyEmail({ from: 'x@spam.biz', subject: 'hi' }, r).category, 'spam');
  assert.equal(classifyEmail({ from: 'Dean <dean@lu.edu.qa>', subject: 'hi' }, r).category, 'important');
  assert.equal(classifyEmail({ from: 'PayPal <alerts@paypa1-secure.com>', subject: 'Verify your account now' }, r).category, 'suspicious');
  assert.equal(classifyEmail({ from: 'shop@store.com', subject: '50% off sale', listUnsubscribe: true }, r).category, 'promo');
  assert.equal(detectDeadline('Report due tomorrow please'), 'tomorrow');
});

test('planner builds a conflict-aware, capped day with breaks', async () => {
  const d = qatarDate(new Date(Date.now() + 86400000));
  const wd = qatarWeekday(d);
  const c = await q1(`INSERT INTO courses(code,name,schedule) VALUES('CSAI401','Embedded',$1) RETURNING id`, [JSON.stringify([{ day: wd, start: '10:00', end: '11:15' }])]);
  await q(`INSERT INTO academic_items(course_id,kind,title,due_at,est_hours) VALUES($1,'exam','Final',$2::timestamptz + interval '3 days',9)`, [c.id, `${d}T09:00:00+03:00`]);
  await q(`INSERT INTO calendar_events(id,provider,title,starts_at,ends_at) VALUES('t:1','google','Clash',$1,$2)`, [`${d}T10:30:00+03:00`, `${d}T11:30:00+03:00`]);
  const p = await buildDayPlan(d);
  assert.ok(p.blocks.some((b) => b.kind === 'class'));
  assert.ok(p.blocks.some((b) => b.kind === 'study'));
  assert.ok(p.blocks.some((b) => b.kind === 'break'));
  assert.equal(p.conflicts.length, 1);
  assert.ok(p.stats.focusMinutes <= 360);
  const study = p.blocks.filter((b) => b.kind === 'study');
  for (const s of study) for (const f of p.blocks.filter((b) => ['class', 'event'].includes(b.kind)))
    assert.ok(!(new Date(s.start) < new Date(f.end) && new Date(f.start) < new Date(s.end)), 'study overlaps a fixed block');
});

test('engine: tool call creates approval, real usage recorded, no fake completion', async () => {
  const calls = [];
  setTestClient({ messages: { create: async (req) => {
    calls.push(req);
    if (calls.length === 1) return { model: req.model, stop_reason: 'tool_use', usage: { input_tokens: 900, output_tokens: 60 },
      content: [{ type: 'text', text: 'Booking.' }, { type: 'tool_use', id: 'tu1', name: 'create_calendar_event', input: { title: 'Study', start: '2026-12-10T16:00:00+03:00', end: '2026-12-10T17:00:00+03:00' } }] };
    return { model: req.model, stop_reason: 'end_turn', usage: { input_tokens: 1000, output_tokens: 40 }, content: [{ type: 'text', text: 'Requested; awaiting your approval.' }] };
  } } });
  const t = await createTask({ employeeId: 'planner', title: 'Book study', input: 'Book a study session Thursday 4pm' });
  const r = await processTask({ ...t, id: Number(t.id) });
  assert.equal(r.status, 'waiting_approval');
  assert.equal(calls[0].model, 'claude-haiku-5-5', 'eco mode uses light model');
  assert.ok(calls[0].system[0].cache_control, 'stable system prompt is cacheable');
  const u = await q1('SELECT SUM(input_tokens)::int AS i, SUM(output_tokens)::int AS o, SUM(cost_usd)::float AS c FROM usage WHERE task_id=$1', [t.id]);
  assert.equal(u.i, 1900); assert.equal(u.o, 100);
  assert.ok(Math.abs(u.c - (1900 * 1 + 100 * 5) / 1e6) < 1e-9);
  const a = await q1(`SELECT status, action FROM approvals WHERE task_id=$1`, [t.id]);
  assert.deepEqual(a, { status: 'pending', action: 'calendar.create' });
  const e = await q1(`SELECT state FROM employees WHERE id='planner'`);
  assert.equal(e.state, 'waiting_approval');
});

test('budget controller blocks calls over the daily cap', async () => {
  const b = await getSetting('budgets');
  await setSetting('budgets', { ...b, dailyTokens: 10 });
  const t = await createTask({ employeeId: 'research', title: 'x', input: 'Research something' });
  await assert.rejects(processTask({ ...t, id: Number(t.id) }), /Daily token budget/);
  await setSetting('budgets', b);
});

test('idempotency prevents duplicate tasks', async () => {
  const a = await createTask({ employeeId: 'chief', title: 'dup', input: 'x', idempotencyKey: 'k1' });
  const b = await createTask({ employeeId: 'chief', title: 'dup', input: 'x', idempotencyKey: 'k1' });
  assert.ok(a); assert.equal(b, null);
});

test('zero-token commands and emergency stop', async () => {
  const r = await handleCommand('usage');
  assert.equal(r.rules, true);
  assert.match(r.reply, /tokens/);
  await handleCommand('emergency stop');
  assert.equal(await getSetting('halted'), true);
  const e = await q1(`SELECT state FROM employees WHERE id='chief'`);
  assert.equal(e.state, 'offline');
  await handleCommand('resume');
  assert.equal(await getSetting('halted'), false);
});

test('auth: setup with TOTP, protected routes, CSRF header', async () => {
  let r = await app.inject({ method: 'GET', url: '/api/state' });
  assert.equal(r.statusCode, 401);
  const begin = (await app.inject({ method: 'POST', url: '/api/setup/begin', payload: {} })).json();
  r = await app.inject({ method: 'POST', url: '/api/setup/finish', payload: { pass: 'correct horse battery', code: '000000', device: 'test' } });
  assert.equal(r.statusCode, 400);
  r = await app.inject({ method: 'POST', url: '/api/setup/finish', payload: { pass: 'correct horse battery', code: totp(begin.secret), device: 'iPhone', name: 'Abdelrahman' } });
  assert.equal(r.statusCode, 200);
  const sid = r.headers['set-cookie'].split(';')[0];
  r = await app.inject({ method: 'GET', url: '/api/state', headers: { cookie: sid } });
  assert.equal(r.statusCode, 200);
  assert.equal(r.json().employees.length, 18);
  r = await app.inject({ method: 'POST', url: '/api/halt', headers: { cookie: sid }, payload: { on: false } });
  assert.equal(r.statusCode, 403, 'mutations need CSRF header');
  r = await app.inject({ method: 'POST', url: '/api/login', payload: { pass: 'wrong pass here', code: totp(begin.secret), device: 'x' } });
  assert.equal(r.statusCode, 400);
});
