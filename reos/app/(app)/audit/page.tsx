import { getAppContext, requirePage } from '@/lib/context';
import { orgQuery } from '@/lib/db';
import { Empty, PageHeader } from '@/components/ui';

export const metadata = { title: 'Audit trail' };

export default async function Audit({ searchParams }: { searchParams: Promise<{ action?: string; actor?: string }> }) {
  const ctx = await getAppContext();
  requirePage(ctx, 'audit.read');
  const q = await searchParams;
  const rows = await orgQuery<{ id: string; occurred_at: Date; actor: string | null; actor_kind: string; action: string;
    subject_table: string | null; subject_id: string | null; ip: string | null; after_state: unknown }>(ctx.session.organisationId, `
    select a.id, a.occurred_at, coalesce(u.full_name, a.actor_label) actor, a.actor_kind, a.action, a.subject_table, a.subject_id,
           host(a.ip) ip, a.after_state
      from audit_log a left join app_user u on u.id = a.actor_user_id
     where ($1::text is null or a.action ilike $1 || '%') and ($2::text is null or u.full_name ilike '%' || $2 || '%')
     order by a.id desc limit 300`, [q.action || null, q.actor || null]);
  return (
    <>
      <PageHeader title={ctx.t.nav.audit} subtitle="Append-only. The database rejects any update or deletion of these rows." />
      <form className="card mb-4 flex flex-wrap gap-3 p-4" method="get">
        <input className="input max-w-xs" name="action" defaultValue={q.action} placeholder="Action prefix, e.g. finance." />
        <input className="input max-w-xs" name="actor" defaultValue={q.actor} placeholder="Employee name" />
        <button className="btn-primary">{ctx.t.common.apply}</button>
      </form>
      <div className="card overflow-x-auto">
        {rows.length === 0 ? <Empty text={ctx.t.common.none} /> : (
          <table className="table">
            <thead><tr><th>When (UTC)</th><th>Who</th><th>Action</th><th>Subject</th><th>Detail</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td className="num text-xs">{r.occurred_at.toISOString().replace('T', ' ').slice(0, 19)}</td>
                <td className="text-xs">{r.actor ?? '—'}<div className="text-navy-700/60">{r.actor_kind}{r.ip ? ` · ${r.ip}` : ''}</div></td>
                <td className="num text-xs">{r.action}</td>
                <td className="num text-xs">{r.subject_table}{r.subject_id && ` ${r.subject_id.slice(0, 8)}`}</td>
                <td className="max-w-md truncate text-xs text-navy-700/70">{r.after_state ? JSON.stringify(r.after_state).slice(0, 160) : ''}</td>
              </tr>))}</tbody>
          </table>
        )}
      </div>
    </>
  );
}
