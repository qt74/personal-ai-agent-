// HTTP API + SSE stream + static PWA. Single process: API, queue worker and
// scheduler. Can be split into separate web/worker processes later.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import fstatic from '@fastify/static';
import { config } from './config.js';
import { initDb, q, q1, getSetting, setSetting, dbKind } from './db.js';
import { bus, emit, setEmployeeState } from './events.js';
import { seedEmployees } from './employees.js';
import { seedBusiness, listProjects } from './modules/business.js';
import { listCourses, upcomingDeadlines } from './modules/academic.js';
import { buildDayPlan } from './modules/planner.js';
import { startQueue, queueStats, createTask, kick } from './queue.js';
import { startScheduler } from './scheduler.js';
import { handleCommand, halt } from './commands.js';
import { usageReport } from './budget.js';
import { integrationStatus, syncAll, executeApproval } from './integrations/index.js';
import { googleAuthUrl, googleCallback, googleConfigured } from './integrations/google.js';
import { msAuthUrl, msCallback, msConfigured } from './integrations/microsoft.js';
import * as auth from './auth.js';
import { initPush, saveSubscription } from './push.js';
import { securityReview } from './security.js';
import { randomToken, sha256 } from './crypto.js';
import { qatarDate } from './time.js';
import { cacheGet, cacheSet } from './db.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const EDITABLE_SETTINGS = ['mode', 'language', 'budgets', 'email', 'planner', 'profile', 'memory'];
let desktopSeen = 0;

export async function buildServer({ dbOpts = {}, background = true } = {}) {
  await initDb(dbOpts);
  await seedEmployees();
  await seedBusiness();
  if (background) { await startQueue(); startScheduler(); initPush(); }

  const app = Fastify({ logger: { level: process.env.LOG_LEVEL || 'warn' }, trustProxy: true, bodyLimit: 1_000_000 });
  await app.register(fstatic, { root: path.join(here, '..', 'public') });

  const cookie = (req, name) => (req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).find(([k]) => k === name)?.[1];
  const setCookie = (reply, token) => reply.header('set-cookie',
    `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}${config.publicUrl.startsWith('https') ? '; Secure' : ''}`);

  // Security headers.
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    reply.header('referrer-policy', 'no-referrer');
    reply.header('x-frame-options', 'DENY');
    reply.header('content-security-policy', "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'");
  });

  // Auth gate for /api/* except public routes. Mutations also require a custom header (CSRF).
  const PUBLIC = [/^\/api\/health/, /^\/api\/setup/, /^\/api\/login/, /^\/api\/integrations\/(google|microsoft)\/callback/, /^\/api\/agent\//];
  app.addHook('preHandler', async (req, reply) => {
    if (!req.url.startsWith('/api/') || PUBLIC.some((r) => r.test(req.url))) return;
    const s = await auth.checkSession(cookie(req, 'sid'));
    if (!s) return reply.code(401).send({ error: 'Login required' });
    if (req.method !== 'GET' && req.headers['x-aios'] !== '1') return reply.code(403).send({ error: 'Missing CSRF header' });
    req.session = s;
  });
  app.setErrorHandler((err, req, reply) => { reply.code(err.statusCode || 400).send({ error: err.message }); });

  // ---------- public ----------
  app.get('/api/health', async () => ({ ok: true, db: dbKind(), queue: queueStats(), halted: await getSetting('halted'), desktopOnline: Date.now() - desktopSeen < 90000 }));
  app.get('/api/setup/status', async () => ({ setUp: await auth.isSetUp() }));
  app.post('/api/setup/begin', async () => auth.beginSetup());
  app.post('/api/setup/finish', async (req, reply) => {
    const { pass, code, device } = req.body || {};
    setCookie(reply, await auth.finishSetup(pass, code, device));
    if (req.body.name) await setSetting('profile', { name: req.body.name });
    return { ok: true };
  });
  app.post('/api/login', async (req, reply) => {
    const { pass, code, device } = req.body || {};
    setCookie(reply, await auth.login(pass, code, device, req.ip));
    return { ok: true };
  });
  app.post('/api/logout', async (req, reply) => {
    const t = cookie(req, 'sid'); if (t) await q('UPDATE sessions SET revoked=true WHERE token_hash=$1', [sha256(t)]);
    reply.header('set-cookie', 'sid=; Path=/; Max-Age=0'); return { ok: true };
  });

  // ---------- live stream (SSE) ----------
  app.get('/api/stream', (req, reply) => {
    reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    const send = (e) => reply.raw.write(`data: ${JSON.stringify(e)}\n\n`);
    const onNotify = (n) => send({ type: 'toast', data: n });
    bus.on('event', send); bus.on('notify', onNotify);
    const ping = setInterval(() => reply.raw.write(': ping\n\n'), 25000);
    req.raw.on('close', () => { bus.off('event', send); bus.off('notify', onNotify); clearInterval(ping); });
  });

  // ---------- overview ----------
  app.get('/api/state', async () => {
    const employees = await q(`SELECT e.id, e.name, e.name_ar, e.title, e.department, e.station, e.color, e.state, e.activity, e.enabled, e.paused, e.current_task_id, e.custom,
      t.progress, t.title AS task_title FROM employees e LEFT JOIN tasks t ON t.id=e.current_task_id ORDER BY e.custom, e.id`);
    const pending = await q1(`SELECT COUNT(*)::int AS n FROM approvals WHERE status='pending'`);
    const unread = await q1(`SELECT COUNT(*)::int AS n FROM notifications WHERE NOT read`);
    return { employees, mode: await getSetting('mode'), language: await getSetting('language'), halted: await getSetting('halted'),
      profile: await getSetting('profile'), pendingApprovals: pending.n, unreadNotifications: unread.n, vapidPublicKey: config.vapid.publicKey || null,
      desktopOnline: Date.now() - desktopSeen < 90000, aiConfigured: !!config.anthropicKey };
  });

  app.get('/api/events', async () => q(`SELECT id, type, employee_id AS "employeeId", task_id AS "taskId", data, at FROM events
    WHERE type IN ('task.created','task.completed','task.error','approval.created','approval.decided','tool.used','email.synced','system.halted','system.resumed','integration.error')
    ORDER BY id DESC LIMIT 30`));

  // ---------- employees ----------
  app.get('/api/employees/:id', async (req) => {
    const e = await q1('SELECT * FROM employees WHERE id=$1', [req.params.id]);
    if (!e) throw Object.assign(new Error('Not found'), { statusCode: 404 });
    const current = e.current_task_id ? await q1('SELECT * FROM tasks WHERE id=$1', [e.current_task_id]) : null;
    const pending = await q(`SELECT id,title,status,priority,created_at FROM tasks WHERE employee_id=$1 AND status IN ('queued','scheduled','paused','waiting_approval') ORDER BY priority, id LIMIT 20`, [e.id]);
    const done = await q(`SELECT id,title,status,result,error,model,sources,finished_at FROM tasks WHERE employee_id=$1 AND status IN ('completed','error','cancelled') ORDER BY id DESC LIMIT 15`, [e.id]);
    const events = await q(`SELECT type,data,at,task_id FROM events WHERE employee_id=$1 ORDER BY id DESC LIMIT 25`, [e.id]);
    const usage = await q1(`SELECT COALESCE(SUM(input_tokens),0)::int AS input, COALESCE(SUM(output_tokens),0)::int AS output, COALESCE(SUM(cache_read_tokens),0)::int AS cached,
      SUM(cost_usd) AS usd, COUNT(*)::int AS calls FROM usage WHERE employee_id=$1`, [e.id]);
    const stats = await q1(`SELECT COUNT(*) FILTER (WHERE status='completed')::int AS completed, COUNT(*) FILTER (WHERE status='error')::int AS errors,
      ROUND(AVG(EXTRACT(EPOCH FROM (finished_at-started_at))) FILTER (WHERE status='completed'))::int AS avg_seconds FROM tasks WHERE employee_id=$1`, [e.id]);
    const taskUsage = current ? await q1(`SELECT COALESCE(SUM(input_tokens+output_tokens),0)::int AS tokens, SUM(cost_usd) AS usd FROM usage WHERE task_id=$1`, [current.id]) : null;
    return { employee: e, current, currentUsage: taskUsage && { tokens: taskUsage.tokens, costQar: taskUsage.usd == null ? null : Number(taskUsage.usd) * config.usdToQar },
      pending, done, events, usage: { ...usage, costQar: usage.usd == null ? null : Number(usage.usd) * config.usdToQar }, stats };
  });
  app.patch('/api/employees/:id', async (req) => {
    const allowed = ['enabled', 'paused', 'permission_level', 'responsibilities', 'default_tier', 'style'];
    for (const [k, v] of Object.entries(req.body || {})) if (allowed.includes(k)) await q(`UPDATE employees SET ${k}=$2 WHERE id=$1`, [req.params.id, v]);
    const e = await q1('SELECT state, enabled, paused FROM employees WHERE id=$1', [req.params.id]);
    if (!e.enabled) await setEmployeeState(req.params.id, 'offline', 'Disabled', null);
    else if (e.state === 'offline' && !(await getSetting('halted'))) await setEmployeeState(req.params.id, 'idle', null, null);
    await emit('employee.updated', { employeeId: req.params.id, data: req.body }); kick();
    return { ok: true };
  });
  app.post('/api/employees', async (req) => {
    const b = req.body || {};
    if (!b.name || !b.title) throw new Error('name and title required');
    const id = 'x-' + b.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 20) + '-' + randomToken(2).toLowerCase();
    await q(`INSERT INTO employees(id,name,title,department,station,color,responsibilities,style,tools,custom) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,true)`,
      [id, b.name, b.title, b.department || 'innovation', 'custom', b.color || '#64748b', b.responsibilities || b.title, b.style || 'Concise and professional.', JSON.stringify((b.tools || ['create_todo']).filter((t) => !['local_task', 'delegate'].includes(t)))]);
    await emit('employee.created', { employeeId: id, data: { name: b.name } });
    return { id };
  });

  // ---------- commands & tasks ----------
  app.post('/api/command', async (req) => {
    const { text, priority, employeeId } = req.body || {};
    if (!text || !text.trim()) throw new Error('Empty command');
    return handleCommand(text.slice(0, 8000), { priority: priority || 3, employeeId });
  });
  app.get('/api/tasks', async (req) => q(`SELECT id, employee_id, parent_id, title, status, progress, priority, model, error, created_at, finished_at FROM tasks
    WHERE ($1::text IS NULL OR status=$1) ORDER BY id DESC LIMIT $2`, [req.query.status || null, Math.min(Number(req.query.limit) || 50, 200)]));
  app.get('/api/tasks/:id', async (req) => {
    const t = await q1('SELECT * FROM tasks WHERE id=$1', [req.params.id]);
    const usage = await q('SELECT model,input_tokens,output_tokens,cache_read_tokens,cost_usd,latency_ms,at FROM usage WHERE task_id=$1 ORDER BY id', [req.params.id]);
    const approvals = await q('SELECT * FROM approvals WHERE task_id=$1', [req.params.id]);
    const children = await q('SELECT id, employee_id, title, status FROM tasks WHERE parent_id=$1', [req.params.id]);
    return { task: t, usage, approvals, children };
  });
  app.post('/api/tasks/:id/cancel', async (req) => {
    const t = await q1(`UPDATE tasks SET status='cancelled', finished_at=now() WHERE id=$1 AND status NOT IN ('completed','cancelled') RETURNING employee_id`, [req.params.id]);
    if (t) { await q(`UPDATE approvals SET status='rejected', decided_at=now() WHERE task_id=$1 AND status='pending'`, [req.params.id]);
      await emit('task.cancelled', { employeeId: t.employee_id, taskId: Number(req.params.id) });
      const e = await q1('SELECT current_task_id FROM employees WHERE id=$1', [t.employee_id]);
      if (Number(e.current_task_id) === Number(req.params.id)) await setEmployeeState(t.employee_id, 'idle', null, null); }
    return { ok: !!t };
  });
  app.post('/api/tasks/:id/priority', async (req) => { await q('UPDATE tasks SET priority=$2 WHERE id=$1', [req.params.id, Number(req.body.priority)]); kick(); return { ok: true }; });
  app.post('/api/tasks/:id/retry', async (req) => {
    await q(`UPDATE tasks SET status='queued', error=NULL, attempts=0, run_after=now(), tier=COALESCE($2, tier) WHERE id=$1 AND status IN ('error','paused','cancelled')`, [req.params.id, req.body?.tier || null]);
    kick(); return { ok: true };
  });

  // ---------- approvals ----------
  app.get('/api/approvals', async (req) => q(`SELECT a.*, e.name AS employee_name FROM approvals a LEFT JOIN employees e ON e.id=a.employee_id
    WHERE ($1::text IS NULL OR a.status=$1) ORDER BY a.id DESC LIMIT 50`, [req.query.status || null]));
  app.post('/api/approvals/:id/:decision', async (req) => {
    const { id, decision } = req.params;
    if (!['approve', 'reject'].includes(decision)) throw new Error('bad decision');
    const a = await q1(`UPDATE approvals SET status=$2, decided_at=now() WHERE id=$1 AND status='pending' RETURNING *`, [id, decision === 'approve' ? 'approved' : 'rejected']);
    if (!a) throw new Error('Approval not pending');
    let result = 'Rejected by CEO';
    if (decision === 'approve') {
      // Edited payload (e.g. reworded email) is allowed before approving.
      if (req.body?.payload) a.payload = { ...a.payload, ...req.body.payload };
      try { result = await executeApproval(a); await q(`UPDATE approvals SET status='executed', result=$2, payload=$3 WHERE id=$1`, [id, result, JSON.stringify(a.payload)]); }
      catch (e) { result = `Failed: ${e.message}`; await q(`UPDATE approvals SET status='failed', result=$2 WHERE id=$1`, [id, result]); }
    }
    await emit('approval.decided', { employeeId: a.employee_id, taskId: a.task_id && Number(a.task_id), data: { id: Number(id), decision, result } });
    // Close the task once no approvals remain pending.
    if (a.task_id) {
      const left = await q1(`SELECT COUNT(*)::int AS n FROM approvals WHERE task_id=$1 AND status='pending'`, [a.task_id]);
      if (!left.n) {
        await q(`UPDATE tasks SET status='completed', progress=100, finished_at=now(), result=COALESCE(result,'') || E'\n\n— ' || $2 WHERE id=$1 AND status='waiting_approval'`, [a.task_id, result]);
        const e = await q1('SELECT current_task_id FROM employees WHERE id=$1', [a.employee_id]);
        if (e && Number(e.current_task_id) === Number(a.task_id)) await setEmployeeState(a.employee_id, 'idle', null, null);
        await emit('task.completed', { employeeId: a.employee_id, taskId: Number(a.task_id) });
      }
    }
    return { ok: true, result };
  });

  // ---------- settings / control ----------
  app.get('/api/settings', async () => Object.fromEntries(await Promise.all(EDITABLE_SETTINGS.map(async (k) => [k, await getSetting(k)]))));
  app.put('/api/settings/:key', async (req) => {
    if (!EDITABLE_SETTINGS.includes(req.params.key)) throw new Error('Not editable');
    if (req.params.key === 'mode' && !['eco', 'balanced', 'performance', 'max'].includes(req.body.value)) throw new Error('bad mode');
    await setSetting(req.params.key, req.body.value);
    await emit('settings.changed', { data: { key: req.params.key } });
    return { ok: true };
  });
  app.post('/api/halt', async (req) => { await halt(!!req.body.on); return { ok: true }; });
  app.get('/api/usage', async () => usageReport());
  app.get('/api/security', async () => securityReview());

  // ---------- planner / academic / business / todos ----------
  app.get('/api/plan', async (req) => buildDayPlan(req.query.date || qatarDate()));
  app.get('/api/academic', async () => ({ courses: await listCourses(), upcoming: await upcomingDeadlines(21) }));
  app.post('/api/courses', async (req) => q1('INSERT INTO courses(code,name,schedule) VALUES($1,$2,$3) RETURNING *', [req.body.code, req.body.name || req.body.code, JSON.stringify(req.body.schedule || [])]));
  app.put('/api/courses/:id', async (req) => q1('UPDATE courses SET code=$2, name=$3, schedule=$4 WHERE id=$1 RETURNING *', [req.params.id, req.body.code, req.body.name, JSON.stringify(req.body.schedule || [])]));
  app.delete('/api/courses/:id', async (req) => { await q('DELETE FROM courses WHERE id=$1', [req.params.id]); return { ok: true }; });
  app.post('/api/academic-items', async (req) => {
    const b = req.body; return q1('INSERT INTO academic_items(course_id,kind,title,due_at,est_hours,notes) VALUES($1,$2,$3,$4,$5,$6) RETURNING *', [b.course_id, b.kind, b.title, b.due_at, b.est_hours || 2, b.notes || null]);
  });
  app.patch('/api/academic-items/:id', async (req) => { await q('UPDATE academic_items SET status=COALESCE($2,status) WHERE id=$1', [req.params.id, req.body.status]); return { ok: true }; });
  app.get('/api/business', async () => listProjects());
  app.post('/api/business/projects', async (req) => q1('INSERT INTO business_projects(name,url,description) VALUES($1,$2,$3) RETURNING *', [req.body.name, req.body.url || null, req.body.description || null]));
  app.post('/api/business/metrics', async (req) => {
    const b = req.body;
    if (!['actual', 'estimate'].includes(b.kind || 'actual')) throw new Error('kind must be actual or estimate');
    return q1('INSERT INTO business_metrics(project_id,metric,value,period_date,kind,source) VALUES($1,$2,$3,$4,$5,$6) RETURNING *', [b.project_id, b.metric, b.value, b.period_date, b.kind || 'actual', b.source || 'manual']);
  });
  app.get('/api/todos', async () => q(`SELECT * FROM todos WHERE status='open' OR created_at > now() - interval '7 days' ORDER BY status, due_at NULLS LAST, priority`));
  app.post('/api/todos', async (req) => q1('INSERT INTO todos(area,title,due_at,est_minutes,priority) VALUES($1,$2,$3,$4,$5) RETURNING *', [req.body.area || 'personal', req.body.title, req.body.due_at || null, req.body.est_minutes || 30, req.body.priority || 3]));
  app.patch('/api/todos/:id', async (req) => { await q('UPDATE todos SET status=COALESCE($2,status), priority=COALESCE($3,priority) WHERE id=$1', [req.params.id, req.body.status, req.body.priority]); return { ok: true }; });

  // ---------- email ----------
  app.get('/api/emails', async (req) => q(`SELECT id, provider, from_addr, subject, snippet, received_at, category, rule, summary, actions, needs_reply, replied FROM emails
    WHERE ($1::text IS NULL OR category=$1) ORDER BY received_at DESC LIMIT 100`, [req.query.category || null]));
  app.post('/api/emails/:id/reply-draft', async (req) => {
    const e = await q1('SELECT from_addr, subject, snippet, summary FROM emails WHERE id=$1', [req.params.id]);
    const t = await createTask({ employeeId: 'email', title: `Draft reply: ${e.subject}`.slice(0, 100), priority: 2,
      input: `Draft a reply to email id ${req.params.id} from ${e.from_addr}, subject "${e.subject}". Summary: ${e.summary || e.snippet}. ${req.body?.instructions || ''} Use draft_email_reply so the CEO can approve it.` });
    return { taskId: Number(t.id) };
  });

  // ---------- memory ----------
  app.get('/api/memories', async () => q('SELECT * FROM memories ORDER BY status DESC, id DESC'));
  app.post('/api/memories', async (req) => q1(`INSERT INTO memories(kind,content,status,tags,source,expires_at) VALUES($1,$2,'confirmed',$3,'ceo',$4) RETURNING *`,
    [req.body.kind || 'fact', req.body.content, req.body.tags || [], req.body.expires_at || null]));
  app.patch('/api/memories/:id', async (req) => { await q('UPDATE memories SET status=COALESCE($2,status), content=COALESCE($3,content) WHERE id=$1', [req.params.id, req.body.status, req.body.content]); return { ok: true }; });
  app.delete('/api/memories/:id', async (req) => { await q('DELETE FROM memories WHERE id=$1', [req.params.id]); return { ok: true }; });
  app.get('/api/memories/export', async (req, reply) => {
    reply.header('content-disposition', 'attachment; filename="memories.json"');
    return q('SELECT kind, content, status, tags, created_at, expires_at FROM memories ORDER BY id');
  });

  // ---------- integrations ----------
  app.get('/api/integrations', async () => integrationStatus());
  app.get('/api/integrations/:p/connect', async (req, reply) => {
    const p = req.params.p;
    if (p === 'google' && !googleConfigured()) throw new Error('Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET first (see README).');
    if (p === 'microsoft' && !msConfigured()) throw new Error('Set MS_CLIENT_ID and MS_CLIENT_SECRET first (see README).');
    const state = randomToken(16);
    await cacheSet(`oauth:${state}`, { p }, 600);
    return reply.redirect(p === 'google' ? await googleAuthUrl(state) : msAuthUrl(state));
  });
  app.get('/api/integrations/:p/callback', async (req, reply) => {
    const ok = await cacheGet(`oauth:${req.query.state}`);
    if (!ok || ok.p !== req.params.p) return reply.code(400).send('Invalid OAuth state');
    if (req.query.error) return reply.redirect('/#integrations?error=' + encodeURIComponent(req.query.error));
    await (req.params.p === 'google' ? googleCallback(req.query.code) : msCallback(req.query.code));
    await emit('integration.connected', { employeeId: 'integration', data: { provider: req.params.p } });
    syncAll().catch(() => {});
    return reply.redirect('/#integrations');
  });
  app.post('/api/integrations/:p/disconnect', async (req) => { await q(`UPDATE integrations SET status='disconnected', tokens_enc=NULL WHERE provider=$1`, [req.params.p]); return { ok: true }; });
  app.post('/api/integrations/sync', async () => syncAll());

  // ---------- notifications / devices / push ----------
  app.get('/api/notifications', async () => q('SELECT * FROM notifications ORDER BY id DESC LIMIT 50'));
  app.post('/api/notifications/read', async () => { await q('UPDATE notifications SET read=true WHERE NOT read'); return { ok: true }; });
  app.get('/api/devices', async (req) => auth.listDevices(req.session.token_hash));
  app.delete('/api/devices/:id', async (req) => { await auth.revokeDevice(req.params.id); return { ok: true }; });
  app.post('/api/push/subscribe', async (req) => { await saveSubscription(req.body); return { ok: true }; });

  // ---------- desktop agent (outbound-only connection from the PC) ----------
  const agentAuth = (req) => {
    if (!config.desktopAgentToken || req.headers.authorization !== `Bearer ${config.desktopAgentToken}`) throw Object.assign(new Error('unauthorized'), { statusCode: 401 });
    desktopSeen = Date.now();
  };
  app.post('/api/agent/heartbeat', async (req) => { agentAuth(req); return { ok: true, halted: await getSetting('halted') }; });
  app.post('/api/agent/next', async (req) => {
    agentAuth(req);
    if (await getSetting('halted')) return { task: null };
    const t = await q1(`UPDATE tasks SET status='working', locked_by='desktop', locked_at=now(), started_at=now() WHERE id = (
      SELECT id FROM tasks WHERE requires_local AND status='scheduled' ORDER BY priority, id LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING id, employee_id, input`);
    if (t) await setEmployeeState(t.employee_id, 'working', 'Running on your desktop', Number(t.id));
    return { task: t ? { id: Number(t.id), ...JSON.parse(t.input) } : null };
  });
  app.post('/api/agent/result/:id', async (req) => {
    agentAuth(req);
    const t = await q1(`UPDATE tasks SET status=$2, result=$3, error=$4, progress=100, finished_at=now() WHERE id=$1 AND locked_by='desktop' RETURNING employee_id`,
      [req.params.id, req.body.ok ? 'completed' : 'error', req.body.ok ? String(req.body.output).slice(0, 20000) : null, req.body.ok ? null : req.body.error]);
    if (t) { await emit(req.body.ok ? 'task.completed' : 'task.error', { employeeId: t.employee_id, taskId: Number(req.params.id) }); await setEmployeeState(t.employee_id, 'idle', null, null); }
    return { ok: true };
  });

  app.get('/', (req, reply) => reply.sendFile('index.html'));
  return app;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = await buildServer();
  await app.listen({ port: config.port, host: '0.0.0.0' });
  console.log(`Personal AI OS running on ${config.publicUrl} (db: ${dbKind()}, AI: ${config.anthropicKey ? 'on' : 'OFF — set ANTHROPIC_API_KEY'})`);
  const shutdown = async () => { await app.close(); process.exit(0); };
  process.on('SIGTERM', shutdown); process.on('SIGINT', shutdown);
}
