// Daily planner — fully deterministic (zero AI tokens). Builds a realistic day
// from fixed commitments, spreads study time across days before each deadline,
// inserts breaks, protects sleep, family time and free time, and flags conflicts.
import { q, getSetting } from '../db.js';
import { qatarTime, qatarWeekday, qatarHHMM, minutes, qatarDate } from '../time.js';

const MAX_FOCUS_PER_DAY_MIN = 360;   // never plan more than 6h of focused work
const MIN_FREE_MIN = 60;             // keep at least 1h unplanned

export async function buildDayPlan(dateStr) {
  const s = await getSetting('planner');
  const dayStart = qatarTime(dateStr, s.wake);
  const dayEnd = qatarTime(dateStr, s.sleep);
  const wd = qatarWeekday(dateStr);
  const fixed = [];

  const cal = await q(`SELECT id, provider, title, starts_at, ends_at, location, all_day FROM calendar_events
    WHERE starts_at < $2 AND ends_at > $1 ORDER BY starts_at`, [qatarTime(dateStr, '00:00'), qatarTime(dateStr, '23:59')]);
  for (const e of cal) if (!e.all_day) fixed.push({ kind: 'event', title: e.title, start: new Date(e.starts_at), end: new Date(e.ends_at), location: e.location, source: e.provider });

  const courses = await q('SELECT code, name, schedule FROM courses');
  for (const c of courses) for (const sl of c.schedule || []) if (Number(sl.day) === wd)
    fixed.push({ kind: 'class', title: `${c.code} ${c.name !== c.code ? c.name : ''}`.trim(), start: qatarTime(dateStr, sl.start), end: qatarTime(dateStr, sl.end), location: sl.room });

  if (s.prayers?.enabled) for (const [name, t] of Object.entries(s.prayers.times || {})) {
    const st = qatarTime(dateStr, t); fixed.push({ kind: 'prayer', title: name, start: st, end: new Date(st.getTime() + 20 * 60000) });
  }
  const soft = [];
  for (const m of s.meals || []) { const st = qatarTime(dateStr, m.at); soft.push({ kind: 'meal', title: m.name, start: st, end: new Date(st.getTime() + m.min * 60000) }); }
  if (s.gym?.enabled && (s.gym.days || []).includes(wd)) { const st = qatarTime(dateStr, s.gym.at); soft.push({ kind: 'gym', title: 'Gym', start: st, end: new Date(st.getTime() + Math.min(s.gym.min, 90) * 60000) }); }

  // Conflicts between hard commitments.
  fixed.sort((a, b) => a.start - b.start);
  const conflicts = [];
  for (let i = 0; i < fixed.length; i++) for (let j = i + 1; j < fixed.length; j++)
    if (fixed[j].start < fixed[i].end) conflicts.push({ a: fixed[i].title, b: fixed[j].title, at: qatarHHMM(fixed[j].start) });
  // Soft blocks yield to hard ones.
  const placedSoft = soft.filter((b) => !fixed.some((f) => b.start < f.end && f.start < b.end));
  const movedSoft = soft.filter((b) => !placedSoft.includes(b)).map((b) => b.title);

  let busy = [...fixed, ...placedSoft].sort((a, b) => a.start - b.start);
  // For today, only plan from now on (rounded up to the next 15 minutes).
  let planFrom = dayStart;
  if (dateStr === qatarDate()) { const n = Math.ceil(Date.now() / 900000) * 900000; if (n > planFrom.getTime()) planFrom = new Date(n); }
  const free = planFrom < dayEnd ? freeSlots(busy, planFrom, dayEnd) : [];

  // Flexible work: open academic items + to-dos, most urgent first.
  const items = await q(`SELECT a.id, c.code, a.kind, a.title, a.due_at, a.est_hours FROM academic_items a LEFT JOIN courses c ON c.id=a.course_id
    WHERE a.status='open' AND a.due_at > $1 AND a.due_at < $1::timestamptz + interval '14 days' ORDER BY a.due_at`, [dayStart]);
  const todos = await q(`SELECT id, area, title, due_at, est_minutes, priority FROM todos WHERE status='open'
    AND (due_at IS NULL OR due_at > $1) ORDER BY priority, due_at NULLS LAST LIMIT 20`, [dayStart]);
  const work = [
    ...items.map((i) => {
      const daysLeft = Math.max(1, Math.ceil((new Date(i.due_at) - dayStart) / 86400000));
      const need = Math.max(30, Math.ceil((Number(i.est_hours) * 60) / daysLeft / 15) * 15);
      return { title: `${i.kind === 'exam' ? 'Study' : 'Work on'}: ${i.code || ''} ${i.title}`.trim(), need, urgency: daysLeft, kind: 'study' };
    }),
    ...todos.map((t) => ({ title: t.title, need: t.est_minutes || 30, urgency: t.due_at ? Math.max(1, Math.ceil((new Date(t.due_at) - dayStart) / 86400000)) : 10 + t.priority, kind: t.area === 'academic' ? 'study' : 'task' })),
  ].sort((a, b) => a.urgency - b.urgency);

  const planned = [];
  const unscheduled = [];
  let focus = 0;
  const totalFree = free.reduce((n, f) => n + minutes(f.start, f.end), 0);
  let budget = Math.min(MAX_FOCUS_PER_DAY_MIN, Math.max(0, totalFree - MIN_FREE_MIN - (s.familyMin || 0)));
  for (const w of work) {
    let left = w.need;
    for (const slot of free) {
      while (left > 0 && budget > 0) {
        const avail = minutes(slot.start, slot.end);
        if (avail < 30) break;
        const len = Math.min(left, s.maxFocusBlockMin, avail, budget);
        if (len < 25) break;
        const start = new Date(slot.start);
        const end = new Date(start.getTime() + len * 60000);
        planned.push({ kind: w.kind, title: w.title, start, end });
        left -= len; budget -= len; focus += len;
        slot.start = new Date(end.getTime() + s.breakMin * 60000);   // break after each block
        if (minutes(end, slot.start) > 0 && slot.start <= slot.end) planned.push({ kind: 'break', title: 'Break', start: end, end: new Date(Math.min(slot.start, slot.end)) });
      }
      if (left <= 0 || budget <= 0) break;
    }
    if (left > 0) unscheduled.push({ title: w.title, minutesLeft: left });
  }
  // Family time in the largest remaining evening slot.
  const evening = free.filter((f) => qatarHHMM(f.start) >= '17:00').sort((a, b) => minutes(b.start, b.end) - minutes(a.start, a.end))[0];
  if (evening && s.familyMin && minutes(evening.start, evening.end) >= s.familyMin) {
    planned.push({ kind: 'family', title: 'Family time', start: new Date(evening.start), end: new Date(evening.start.getTime() + s.familyMin * 60000) });
  }

  const blocks = [...busy, ...planned].sort((a, b) => a.start - b.start)
    .map((b) => ({ ...b, from: qatarHHMM(b.start), to: qatarHHMM(b.end) }));
  return {
    date: dateStr, wake: s.wake, sleep: s.sleep, blocks, conflicts, movedSoft, unscheduled,
    stats: { focusMinutes: focus, freeMinutesLeft: totalFree - focus - (evening ? s.familyMin : 0), fixedCount: fixed.length },
    notes: [focus >= MAX_FOCUS_PER_DAY_MIN ? 'Daily focus cap reached; extra work moved to other days.' : null,
      unscheduled.length ? 'Some work did not fit — consider moving it to tomorrow.' : null].filter(Boolean),
  };
}

function freeSlots(busy, start, end) {
  const slots = [];
  let cur = start;
  for (const b of busy) {
    if (b.end <= cur) continue;
    if (b.start > cur) slots.push({ start: new Date(cur), end: new Date(Math.min(b.start, end)) });
    if (b.end > cur) cur = b.end;
    if (cur >= end) break;
  }
  if (cur < end) slots.push({ start: new Date(cur), end: new Date(end) });
  return slots.filter((s) => s.end > s.start);
}
