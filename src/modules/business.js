// Business department data. Every metric is tagged actual vs estimate, so the
// analysts can never blur the two.
import { q, q1 } from '../db.js';

export async function seedBusiness() {
  const exists = await q1('SELECT id FROM business_projects LIMIT 1');
  if (!exists) {
    await q(`INSERT INTO business_projects(name,url,description,goals) VALUES($1,$2,$3,$4)`,
      ['Elegant Baby Qatar', 'https://elegantbaby.qa', 'E-commerce baby products, pre-order model.', JSON.stringify([])]);
  }
}

export async function metricsSummary(projectName, days = 30) {
  const p = projectName
    ? await q1('SELECT * FROM business_projects WHERE name ILIKE $1 LIMIT 1', [`%${projectName}%`])
    : await q1('SELECT * FROM business_projects ORDER BY id LIMIT 1');
  if (!p) return { error: 'No such project' };
  const rows = await q(`SELECT metric, kind, SUM(value)::float AS total, COUNT(*)::int AS entries, MIN(period_date) AS first, MAX(period_date) AS last
    FROM business_metrics WHERE project_id=$1 AND period_date >= (now() AT TIME ZONE 'Asia/Qatar')::date - $2::int
    GROUP BY metric, kind ORDER BY metric`, [p.id, days]);
  const prev = await q(`SELECT metric, kind, SUM(value)::float AS total FROM business_metrics WHERE project_id=$1
    AND period_date < (now() AT TIME ZONE 'Asia/Qatar')::date - $2::int AND period_date >= (now() AT TIME ZONE 'Asia/Qatar')::date - 2*$2::int
    GROUP BY metric, kind`, [p.id, days]);
  return { project: p.name, url: p.url, goals: p.goals, windowDays: days, current: rows, previousWindow: prev,
    note: rows.length ? 'Values are as recorded by the CEO; kind=estimate rows are not actuals.' : 'No metrics recorded yet.' };
}

export async function listProjects() {
  return q(`SELECT p.*, (SELECT json_agg(m ORDER BY m.period_date DESC) FROM (SELECT * FROM business_metrics WHERE project_id=p.id ORDER BY period_date DESC LIMIT 50) m) AS metrics
    FROM business_projects p ORDER BY id`);
}
