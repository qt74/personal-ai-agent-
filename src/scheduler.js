// Background jobs: event-driven where possible, otherwise cheap timers.
// 24/7 availability does not mean 24/7 AI: these jobs are plain code unless
// a step genuinely needs a model, and they all respect the emergency stop.
import { q, getSetting } from './db.js';
import { notify, emit } from './events.js';
import { syncAll } from './integrations/index.js';
import { applyRetention } from './memory.js';
import { qatarDate, qatarHHMM } from './time.js';
import { buildDayPlan } from './modules/planner.js';

const timers = [];
let emailDelay = 2 * 60000;

async function guarded(name, fn) {
  try { if (!(await getSetting('halted'))) await fn(); }
  catch (e) { console.error(`[job ${name}]`, e.message); await emit('job.error', { data: { job: name, error: e.message } }).catch(() => {}); }
}

// Adaptive email polling: 2 min when mail is arriving, backing off to 15 min when quiet.
async function emailLoop() {
  await guarded('email-sync', async () => {
    const s = await syncAll();
    emailDelay = s && s.new ? 2 * 60000 : Math.min(emailDelay * 1.5, 15 * 60000);
  });
  timers.push(setTimeout(emailLoop, emailDelay));
}

// Deadline reminders (zero tokens): 72h, 24h, 3h before due.
async function deadlineReminders() {
  await guarded('deadlines', async () => {
    const rows = await q(`SELECT a.id, c.code, a.kind, a.title, a.due_at, EXTRACT(EPOCH FROM (a.due_at-now()))/3600 AS h
      FROM academic_items a LEFT JOIN courses c ON c.id=a.course_id WHERE a.status='open' AND a.due_at > now() AND a.due_at < now() + interval '73 hours'`);
    for (const r of rows) {
      const mark = r.h <= 3 ? '3h' : r.h <= 24 ? '24h' : '72h';
      await notify(`${r.kind === 'exam' ? 'Exam' : 'Due'} in ${mark}: ${r.code || ''} ${r.title}`, `Due ${new Date(r.due_at).toISOString().slice(0, 16).replace('T', ' ')} UTC`, 'action', `dl-${r.id}-${mark}`);
    }
    const todos = await q(`SELECT id, title FROM todos WHERE status='open' AND due_at BETWEEN now() AND now() + interval '2 hours'`);
    for (const t of todos) await notify(`Due soon: ${t.title}`, '', 'action', `todo-${t.id}`);
  });
}

// Morning brief at 07:00 Qatar — built by code, no tokens.
async function morningBrief() {
  await guarded('morning', async () => {
    if (qatarHHMM(new Date()) !== '07:00') return;
    const d = qatarDate();
    const p = await buildDayPlan(d);
    const imp = await q(`SELECT COUNT(*)::int AS n FROM emails WHERE category='important' AND NOT replied AND received_at > now() - interval '2 days'`);
    await notify('Good morning — your day', `${p.blocks.filter((b) => ['class', 'event'].includes(b.kind)).length} commitments, ${Math.round(p.stats.focusMinutes / 60 * 10) / 10}h focus planned, ${imp[0].n} important emails${p.conflicts.length ? `, ${p.conflicts.length} conflict(s)` : ''}`, 'info', `brief-${d}`);
  });
}

export function startScheduler() {
  timers.push(setTimeout(emailLoop, 5000));
  timers.push(setInterval(deadlineReminders, 10 * 60000));
  timers.push(setInterval(morningBrief, 60000));
  timers.push(setInterval(() => guarded('retention', applyRetention), 6 * 3600000));
  deadlineReminders();
}
export function stopScheduler() { for (const t of timers) { clearTimeout(t); clearInterval(t); } }
