import { notFound } from 'next/navigation';
import { getAppContext, requirePage } from '@/lib/context';
import { withOrg } from '@/lib/db';
import { requirePermission } from '@/lib/rbac';
import { toMinor, toDecimalString } from '@/lib/money';
import { Kpi, Money, PageHeader, Section, StatusPill } from '@/components/ui';

export default async function PropertyDetail({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getAppContext();
  requirePage(ctx, 'property.read');
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { locale } = ctx;

  const data = await withOrg(ctx.session.organisationId, async (c) => {
    const property = (await c.query(`
      select p.*, le.name_en entity_name, le.id entity_id from property p join legal_entity le on le.id = p.legal_entity_id
       where p.id = $1`, [id])).rows[0];
    if (!property) return null;
    const units = (await c.query(`
      select u.*, l.id lease_id, l.lease_no, l.end_date, l.rent_amount, l.payment_frequency, t.name_en tenant
        from unit u
        left join lease l on l.unit_id = u.id and l.status = 'active'
        left join tenant_party t on t.id = l.tenant_party_id
       where u.property_id = $1 order by u.code`, [id])).rows;
    const finance = (await c.query<{ income: string; collected: string; outstanding: string; expenses: string }>(`
      select
        (select coalesce(sum(v.amount),0) from v_rent_charge_status v where v.property_id = $1 and v.charge_type = 'rent'
          and v.due_date between current_date - 365 and current_date) income,
        (select coalesce(sum(v.settled_amount),0) from v_rent_charge_status v where v.property_id = $1 and v.charge_type = 'rent'
          and v.due_date between current_date - 365 and current_date) collected,
        (select coalesce(sum(v.outstanding_amount),0) from v_rent_charge_status v where v.property_id = $1
          and v.due_date <= current_date and v.outstanding_amount > 0) outstanding,
        (select coalesce(sum(amount),0) from expense where property_id = $1 and expense_date >= current_date - 365) expenses`, [id])).rows[0];
    const maintenance = (await c.query(`
      select m.id, m.title, m.category, m.priority, m.status, m.created_at, u.code unit
        from maintenance_request m left join unit u on u.id = m.unit_id
       where m.property_id = $1 order by m.created_at desc limit 10`, [id])).rows;
    return { property, units, finance, maintenance };
  });
  if (!data) notFound();
  const { property: p, units, finance, maintenance } = data;
  const showFinance = ctx.can('finance.read', p.entity_id);
  if (!ctx.can('property.read', p.entity_id)) requirePermission(ctx.profile, 'property.read', p.entity_id);
  const noi = toMinor(finance.income) - toMinor(finance.expenses);

  return (
    <>
      <PageHeader title={locale === 'ar' && p.name_ar ? p.name_ar : p.name_en}
                  subtitle={`${p.reference} · ${p.category.replace(/_/g, ' ')} · ${p.district ?? ''}, ${p.city} · ${p.entity_name}`} />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Kpi label="Units" value={<span className="num">{units.length}</span>} />
        <Kpi label="Occupied" value={<span className="num">{units.filter((u) => u.status === 'occupied').length}</span>} tone="good" />
        {showFinance && <>
          <Kpi label="Rent due, last 12 months" value={<Money value={finance.income} locale={locale} />} tone="gold" />
          <Kpi label="Outstanding" value={<Money value={finance.outstanding} locale={locale} />} tone="bad" />
          <Kpi label="NOI, last 12 months" value={<Money value={toDecimalString(noi)} locale={locale} />}
               hint={<>Expenses <Money value={finance.expenses} locale={locale} /></>} tone={noi >= 0n ? 'good' : 'bad'} />
        </>}
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Section title="Units & current leases">
            <div className="overflow-x-auto">
              <table className="table">
                <thead><tr><th>Unit</th><th>Type</th><th>Status</th><th>Tenant</th><th className="text-end">Rent</th><th>Ends</th></tr></thead>
                <tbody>{units.map((u) => (
                  <tr key={u.id}>
                    <td className="num font-medium">{u.code}</td>
                    <td className="text-xs">{u.unit_type}{u.bedrooms !== null && ` · ${u.bedrooms} BR`}{u.area_sqm && ` · ${Number(u.area_sqm)} m²`}</td>
                    <td><StatusPill status={u.status} /></td>
                    <td>{u.lease_id ? <a className="hover:underline" href={`/leases/${u.lease_id}`}>{u.tenant}</a> : <span className="text-xs text-navy-700/60">Asking <Money value={u.market_rent} locale={locale} />/mo</span>}</td>
                    <td className="text-end">{u.rent_amount ? <><Money value={u.rent_amount} locale={locale} /><div className="text-xs text-navy-700/60">{u.payment_frequency}</div></> : '—'}</td>
                    <td className="num text-xs">{u.end_date ? u.end_date.toISOString().slice(0, 10) : '—'}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </Section>
        </div>
        <div className="space-y-6">
          <Section title="Record">
            <dl className="grid grid-cols-2 gap-y-2 text-sm">
              <dt className="text-navy-700/60">Title deed</dt><dd>{p.title_deed_no ?? '—'}</dd>
              <dt className="text-navy-700/60">Built area</dt><dd className="num">{p.built_area_sqm ? `${Number(p.built_area_sqm).toLocaleString()} m²` : '—'}</dd>
              <dt className="text-navy-700/60">Year built</dt><dd className="num">{p.year_built ?? '—'}</dd>
              <dt className="text-navy-700/60">Acquired</dt><dd className="num">{p.acquisition_date?.toISOString().slice(0, 10) ?? '—'}</dd>
              {showFinance && <><dt className="text-navy-700/60">Cost</dt><dd><Money value={p.acquisition_cost} locale={locale} /></dd></>}
              <dt className="text-navy-700/60">Coordinates</dt><dd className="num text-xs">{p.latitude}, {p.longitude}</dd>
            </dl>
            {p.notes && <p className="mt-3 rounded bg-gold-100/60 p-2 text-xs">{p.notes}</p>}
          </Section>
          <Section title="Recent maintenance">
            <ul className="space-y-2 text-sm">{maintenance.map((m) => (
              <li key={m.id} className="flex justify-between gap-2"><span>{m.unit && <span className="num me-1 text-xs text-navy-700/60">{m.unit}</span>}{m.title}</span><StatusPill status={m.status} /></li>
            ))}</ul>
          </Section>
        </div>
      </div>
    </>
  );
}
