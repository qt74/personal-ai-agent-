import { getAppContext, entityScope, requirePage } from '@/lib/context';
import { orgQuery } from '@/lib/db';
import { Empty, Money, PageHeader, Pager, StatusPill, pageOf } from '@/components/ui';

export const metadata = { title: 'Leases' };

export default async function Leases({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await getAppContext();
  requirePage(ctx, 'lease.read');
  const { t, locale } = ctx;
  const q = await searchParams;
  const scope = entityScope(ctx.profile, 'lease.read');
  const pg = pageOf(q.page);

  const rows = await orgQuery<{
    id: string; lease_no: string; tenant: string; property: string; property_id: string; unit: string | null;
    start_date: Date; end_date: Date; rent_amount: string; payment_frequency: string; annual_rent: string; status: string;
    outstanding: string; days_left: number; total: string;
  }>(ctx.session.organisationId, `
    select l.id, l.lease_no, t.name_en tenant, p.name_en property, p.id property_id, u.code unit,
           l.start_date, l.end_date, l.rent_amount, l.payment_frequency, l.annual_rent, l.status,
           coalesce((select sum(outstanding_amount) from v_rent_charge_status v
                      where v.lease_id = l.id and v.due_date <= current_date and v.outstanding_amount > 0), 0) outstanding,
           (l.end_date - current_date) days_left, count(*) over () total
      from lease l
      join tenant_party t on t.id = l.tenant_party_id
      join property p on p.id = l.property_id
      left join unit u on u.id = l.unit_id
     where ($1::uuid[] is null or l.legal_entity_id = any($1::uuid[]))
       and ($2::text is null or t.name_en ilike '%' || $2 || '%' or l.lease_no ilike '%' || $2 || '%' or p.name_en ilike '%' || $2 || '%')
       and ($3::text is null
            or ($3 = 'expiring' and l.status = 'active' and l.end_date <= current_date + 90)
            or ($3 = 'arrears' and exists (select 1 from v_rent_charge_status v where v.lease_id = l.id
                                            and v.settlement_status in ('overdue','partially_overdue','returned_cheque')))
            or l.status = $3)
     order by case when $3 = 'expiring' then l.end_date end, l.lease_no
     limit $4 offset $5`, [scope, q.q || null, q.filter || null, pg.limit, pg.offset]);
  const total = Number(rows[0]?.total ?? 0);

  const filters = [['', 'All'], ['active', 'Active'], ['expiring', 'Expiring ≤ 90 days'], ['arrears', 'In arrears'], ['expired', 'Expired'], ['draft', 'Draft']];

  return (
    <>
      <PageHeader title={t.nav.leases} subtitle={`${total} total`}
        actions={ctx.can('lease.write') && <a href="/leases/new" className="btn-gold">+ New lease</a>} />
      <form className="card mb-4 flex flex-wrap gap-3 p-4" method="get">
        <input className="input max-w-xs" name="q" defaultValue={q.q} placeholder={`${t.common.search}: tenant, lease no, property`} />
        <div className="flex flex-wrap gap-1">
          {filters.map(([v, label]) => (
            <button key={v} name="filter" value={v}
                    className={(q.filter ?? '') === v ? 'btn-primary' : 'btn-ghost'}>{label}</button>
          ))}
        </div>
      </form>
      <div className="card overflow-x-auto">
        {rows.length === 0 ? <Empty text={t.common.none} /> : (
          <table className="table">
            <thead><tr><th>Lease</th><th>{t.common.tenant}</th><th>{t.common.property}</th><th>Term</th>
              <th className="text-end">Rent</th><th className="text-end">Outstanding</th><th>{t.common.status}</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td><a href={`/leases/${r.id}`} className="num font-medium hover:underline">{r.lease_no}</a></td>
                <td>{r.tenant}</td>
                <td><a className="hover:underline" href={`/properties/${r.property_id}`}>{r.property}</a>{r.unit && <span className="num ms-1 text-xs text-navy-700/60">#{r.unit}</span>}</td>
                <td className="num text-xs">{r.start_date.toISOString().slice(0, 10)} → {r.end_date.toISOString().slice(0, 10)}
                  {r.status === 'active' && r.days_left <= 90 && <div className={r.days_left <= 30 ? 'text-red-700' : 'text-amber-700'}>{r.days_left} days left</div>}</td>
                <td className="text-end"><Money value={r.rent_amount} locale={locale} /><div className="text-xs text-navy-700/60">{r.payment_frequency}</div></td>
                <td className="text-end">{Number(r.outstanding) > 0 ? <Money value={r.outstanding} locale={locale} className="text-red-700" /> : '—'}</td>
                <td><StatusPill status={r.status} /></td>
              </tr>
            ))}</tbody>
          </table>
        )}
        <Pager page={pg.page} total={total} params={q} basePath="/leases" />
      </div>
    </>
  );
}
