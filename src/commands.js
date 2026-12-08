// Command entry point for chat / voice / iPhone. Common requests are answered
// by plain software (zero tokens). Everything else becomes a task for the
// cheapest suitable employee.
import { q, getSetting, setSetting } from './db.js';
import { emit } from './events.js';
import { createTask } from './queue.js';
import { routeEmployee } from './employees.js';
import { buildDayPlan } from './modules/planner.js';
import { upcomingDeadlines } from './modules/academic.js';
import { usageReport } from './budget.js';
import { qatarDate } from './time.js';

const fmtQar = (v) => (v == null ? 'unpriced' : `${v.toFixed(2)} QAR`);

export async function halt(on) {
  await setSetting('halted', on);
  if (on) {
    await q(`UPDATE tasks SET status='paused' WHERE status IN ('queued','scheduled')`);
    await q(`UPDATE employees SET state='offline', activity='Emergency stop' WHERE enabled`);
  } else {
    await q(`UPDATE tasks SET status='queued' WHERE status='paused' AND error IS NULL`);
    await q(`UPDATE employees SET state='idle', activity=NULL WHERE enabled`);
  }
  await emit(on ? 'system.halted' : 'system.resumed', { data: {} });
}

export async function handleCommand(text, { priority = 3, employeeId = null } = {}) {
  const t = text.trim();
  const lang = /[؀-ۿ]/.test(t) ? 'ar' : 'en';

  if (/^(emergency stop|stop all|halt)$|^(أوقف|اوقف|وقف) (كل|الكل|الجميع)/i.test(t)) { await halt(true); return { rules: true, reply: lang === 'ar' ? 'تم إيقاف كل الموظفين.' : 'Emergency stop: all employees halted.' }; }
  if (/^(resume|resume all)$|^(استأنف|كمل|شغل الكل)/i.test(t)) { await halt(false); return { rules: true, reply: lang === 'ar' ? 'رجع الشغل.' : 'Resumed.' }; }

  const mode = t.match(/^(?:mode|الوضع)\s+(eco|balanced|performance|max)$/i);
  if (mode) { await setSetting('mode', mode[1].toLowerCase()); await emit('settings.changed', { data: { mode: mode[1] } }); return { rules: true, reply: `Mode: ${mode[1].toUpperCase()}` }; }

  if (!employeeId && /^(today|my day|schedule( today)?|what'?s my (day|schedule))\??$|^(جدولي|جدول اليوم|يومي)( اليوم)?\??$/i.test(t)) {
    const p = await buildDayPlan(qatarDate());
    const lines = p.blocks.map((b) => `${b.from}–${b.to}  ${b.title}`);
    if (p.conflicts.length) lines.push('', `⚠ Conflicts: ${p.conflicts.map((c) => `${c.a} / ${c.b} @${c.at}`).join('; ')}`);
    if (p.unscheduled.length) lines.push('', `Didn't fit: ${p.unscheduled.map((u) => u.title).join(', ')}`);
    return { rules: true, reply: lines.join('\n') || 'Nothing planned.', data: p };
  }
  if (!employeeId && /^(deadlines|what'?s due)\??$|^(المواعيد|التسليمات|وش علي)\??$/i.test(t)) {
    const d = await upcomingDeadlines(14);
    const lines = d.deadlines.map((x) => `${new Date(x.due_at).toISOString().slice(0, 10)}  ${x.course || ''} ${x.kind}: ${x.title} (${x.hours_left}h left)`);
    return { rules: true, reply: lines.join('\n') || 'No deadlines in the next 14 days.', data: d };
  }
  if (!employeeId && /^(usage|costs?|tokens)\??$|^(كم صرفت|الاستهلاك|التكلفة)\??$/i.test(t)) {
    const u = await usageReport();
    return { rules: true, reply: `Today: ${u.today.tokens.toLocaleString()} tokens · ${fmtQar(u.today.costQar)}\nThis month: ${u.month.tokens.toLocaleString()} tokens · ${fmtQar(u.month.costQar)}${u.unpricedCalls ? `\n(${u.unpricedCalls} calls unpriced — set PRICES_JSON)` : ''}`, data: u };
  }

  const emp = employeeId || routeEmployee(t);
  const task = await createTask({ employeeId: emp, title: t.split('\n')[0].slice(0, 100), input: t, priority });
  return { rules: false, task: { id: Number(task.id), employeeId: emp } };
}
