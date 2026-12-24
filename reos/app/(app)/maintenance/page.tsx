import { getAppContext, entityScope, requirePage } from '@/lib/context';
import { withOrg } from '@/lib/db';
import { BarList, Empty, Flash, Kpi, Money, PageHeader, Pager, Section, StatusPill, pageOf } from '@/components/ui';

export const metadata = { title: 'Maintenance' };
const OPEN = ['new', 'triaged', 'assigned', 'in_progress', 'on_hold'];

export default async function Maintenance({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await getAppContext();
  requirePage(ctx, 'maintenance.read');
  const { locale } = ctx;
  const q = await searchParams;
  const scope = entityScope(ctx.profile, 'maintenance.read');
  const pg = pageOf(q.page);
  const onlyMine = ctx.profile.roles.length === 1 && ctx.profile.roles[0] === 'technician';

  const data = await withOrg(ctx.session.organisationId, async (c) => {
    const params = [scope, q.status || null, onlyMine ? ctx.session.userId : null];
    const rows = (await c.query(`
      select m.id, m.title, m.category, m.priority, m.status, m.channel, m.created_at, m.sla_due_at, p.name_en property, u.code unit,
             w.total_cost, a.full_name assignee, v.name vendor,
             (m.status = any($4::text[]) and m.sla_due_at < now()) sla_breached, count(*) over () total
        from maintenance_request m join property p on p.id = m.property_id left join unit u on u.id = m.unit_id
        left join lateral (select * from work_order w where w.request_id = m.id order by created_at desc limit 1) w on true
        left join app_user a on a.id = w.assigned_user_id left join vendor v on v.id = w.vendor_id
       where ($1::uuid[] is null or p.legal_entity_id = any($1::uuid[]))
         and ($2::text is null or ($2 = 'open' and m.status = any($4::text[])) or m.status = $2)
         and ($3::uuid is null or w.assigned_user_id = $3)
       order by (m.status = any($4::text[])) desc, case m.priority when 'emergency' then 0 when 'high' then 1 when 'normal' then 2 else 3 end, m.created_at desc
       limit $5 offset $6`, [...params, OPEN, pg.limit, pg.offset])).rows;
    const stats = (await c.query(`
      select count(*) filter (where m.status = any($2::text[])) open_n,
             count(*) filter (where m.status = any($2::text[]) and m.sla_due_at < now()) breached,
             avg(extract(epoch from m.closed_at - m.created_at) / 86400) filter (where m.closed_at is not null) avg_days,
             (select coalesce(sum(w.total_cost),0) from work_order w join maintenance_request mr on mr.id = w.request_id
               where w.created_at >= current_date - 365) cost
        from maintenance_request m join property p on p.id = m.property_id
       where ($1::uuid[] is null or p.legal_entity_id = any($1::uuid[]))`, [scope, OPEN])).rows[0];
    const recurring = (await c.query<{ label: string; n: string }>(`
      select p.name_en || ' · ' || m.category label, count(*) n
        from maintenance_request m join property p on p.id = m.property_id
       where m.created_at >= now() - interval '180 days' and ($1::uuid[] is null or p.legal_entity_id = any($1::uuid[]))
       group by 1 having count(*) >= 2 order by 2 desc limit 6`, [scope])).rows;
    return { rows, total: Number((rows[0] as { total?: string } | undefined)?.total ?? 0), stats, recurring };
  });

  return (
    <>
      <PageHeader title={ctx.t.nav.maintenance} subtitle={onlyMine ? 'Work orders assigned to you' : 'Requests, work orders, SLA and cost'}
        actions={ctx.can('maintenance.write') && <a href="/maintenance/new" className="btn-gold">+ Log a request</a>} />
      <Flash ok={q.ok} error={q.error} />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi label="Open requests" value={<span className="num">{data.stats.open_n}</span>} href="/maintenance?status=open" />
        <Kpi label="SLA breached" value={<span className="num">{data.stats.breached}</span>} tone="bad" />
        <Kpi label="Avg. days to close" value={<span className="num">{data.stats.avg_days ? Number(data.stats.avg_days).toFixed(1) : '—'}</span>} />
        <Kpi label="Work-order cost, 12 months" value={<Money value={data.stats.cost} locale={locale} />} tone="gold" />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="card overflow-x-auto lg:col-span-2">
          <div className="flex gap-1 border-b border-navy-100 p-3">
            {[['', 'All'], ['open', 'Open'], ['completed', 'Completed'], ['verified', 'Verified']].map(([s, l]) =>
              <a key={s} href={`/maintenance${s ? `?status=${s}` : ''}`} className={(q.status ?? '') === s ? 'btn-primary' : 'btn-ghost'}>{l}</a>)}
          </div>
          {data.rows.length === 0 ? <Empty text={ctx.t.common.none} /> : (
            <table className="table">
              <thead><tr><th>Request</th><th>Location</th><th>Priority</th><th>Assigned</th><th>Opened</th><th>Status</th></tr></thead>
              <tbody>{data.rows.map((r) => (
                <tr key={r.id}>
                  <td>{r.title}<div className="text-xs text-navy-700/60">{r.category} · via {r.channel}</div></td>
                  <td className="text-xs">{r.property}{r.unit && <span className="num"> #{r.unit}</span>}</td>
                  <td><StatusPill status={r.priority === 'emergency' ? 'emergency' : r.priority} />{r.sla_breached && <div className="mt-1 text-xs text-red-700">SLA breached</div>}</td>
                  <td className="text-xs">{r.assignee ?? r.vendor ?? '—'}{r.total_cost && Number(r.total_cost) > 0 && <div><Money value={r.total_cost} locale={locale} /></div>}</td>
                  <td className="num text-xs">{r.created_at.toISOString().slice(0, 10)}</td>
                  <td><StatusPill status={r.status} /></td>
                </tr>
              ))}</tbody>
            </table>
          )}
          <Pager page={pg.page} total={data.total} params={q} basePath="/maintenance" />
        </div>
        <div className="space-y-6">
          <Section title="Recurring problems (180 days)">
            {data.recurring.length === 0 ? <p className="text-sm text-navy-700/60">None detected.</p>
              : <BarList rows={data.recurring.map((r) => ({ label: r.label, value: Number(r.n), display: `${r.n} requests`, tone: 'bg-gold-500' }))} />}
          </Section>
        </div>
      </div>
    </>
  );
}
