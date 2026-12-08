// Academic department data: courses, deadlines. Deadline detection is pure SQL.
import { q } from '../db.js';

export async function upcomingDeadlines(days = 14) {
  const items = await q(`SELECT a.id, c.code AS course, a.kind, a.title, a.due_at, a.est_hours, a.status,
      ROUND(EXTRACT(EPOCH FROM (a.due_at - now()))/3600)::int AS hours_left
    FROM academic_items a LEFT JOIN courses c ON c.id=a.course_id
    WHERE a.status='open' AND a.due_at > now() - interval '1 day' AND a.due_at < now() + ($1::int || ' days')::interval
    ORDER BY a.due_at`, [days]);
  const todos = await q(`SELECT id, area, title, due_at, priority FROM todos WHERE status='open' AND (due_at IS NULL OR due_at < now() + ($1::int || ' days')::interval)
    ORDER BY due_at NULLS LAST, priority LIMIT 30`, [days]);
  return { deadlines: items, todos };
}

export async function listCourses() {
  const courses = await q('SELECT * FROM courses ORDER BY code');
  const items = await q(`SELECT a.*, c.code FROM academic_items a JOIN courses c ON c.id=a.course_id ORDER BY a.due_at`);
  return courses.map((c) => ({ ...c, items: items.filter((i) => Number(i.course_id) === Number(c.id)) }));
}
