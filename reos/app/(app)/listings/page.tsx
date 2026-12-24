import { getAppContext, entityScope, requirePage } from '@/lib/context';
import { withOrg } from '@/lib/db';
import { Empty, Kpi, Money, PageHeader, Section, StatusPill } from '@/components/ui';

export const metadata = { title: 'Listings' };

export default async function Listings() {
  const ctx = await getAppContext();
  requirePage(ctx, 'marketplace.read');
  const { locale } = ctx;
  const scope = entityScope(ctx.profile, 'marketplace.read');
  const data = await withOrg(ctx.session.organisationId, async (c) => ({
    listings: (await c.query(`
      select l.id, l.slug, l.title_en, l.asking_rent, l.rent_period, l.is_published, l.view_count, u.status unit_status, p.name_en property,
             (select count(*) from enquiry e where e.listing_id = l.id) enquiries
        from listing l join unit u on u.id = l.unit_id join property p on p.id = u.property_id
       where ($1::uuid[] is null or p.legal_entity_id = any($1::uuid[])) order by l.is_published desc, l.updated_at desc limit 300`, [scope])).rows,
    funnel: (await c.query<{ status: string; n: string }>(`select status, count(*) n from enquiry group by status`)).rows,
    enquiries: (await c.query(`select id, name, channel, status, message, preferred_lang, created_at, ai_handled from enquiry order by created_at desc limit 12`)).rows,
  }));
  const n = (s: string) => Number(data.funnel.find((f) => f.status === s)?.n ?? 0);
  const total = data.funnel.reduce((t, f) => t + Number(f.n), 0);

  return (
    <>
      <PageHeader title="Listings & enquiries" subtitle="Listings are generated from vacant units. A unit that becomes occupied disappears from the public site automatically."
        actions={<a className="btn-ghost" href="/rent" target="_blank">Open public site ↗</a>} />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Kpi label="Published" value={<span className="num">{data.listings.filter((l) => l.is_published).length}</span>} tone="gold" />
        <Kpi label="Enquiries" value={<span className="num">{total}</span>} />
        <Kpi label="Viewings booked" value={<span className="num">{n('viewing_booked')}</span>} />
        <Kpi label="Won" value={<span className="num">{n('won')}</span>} tone="good" />
        <Kpi label="Conversion" value={<span className="num">{total ? Math.round((n('won') / total) * 100) : 0}%</span>} />
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="card overflow-x-auto lg:col-span-2">
          {data.listings.length === 0 ? <Empty text={ctx.t.common.none} /> : (
            <table className="table">
              <thead><tr><th>Listing</th><th className="text-end">Asking</th><th>Unit</th><th className="text-end">Enquiries</th><th>Public</th></tr></thead>
              <tbody>{data.listings.map((l) => (
                <tr key={l.id}>
                  <td>{l.is_published ? <a className="hover:underline" href={`/rent/${l.slug}`} target="_blank">{l.title_en}</a> : l.title_en}<div className="text-xs text-navy-700/60">{l.property}</div></td>
                  <td className="text-end"><Money value={l.asking_rent} locale={locale} /><span className="text-xs">/{l.rent_period}</span></td>
                  <td><StatusPill status={l.unit_status} /></td>
                  <td className="num text-end">{l.enquiries}</td>
                  <td>{l.is_published ? <StatusPill status="active" /> : <span className="text-xs text-navy-700/60">draft</span>}</td>
                </tr>))}</tbody>
            </table>
          )}
        </div>
        <Section title="Latest enquiries">
          <ul className="space-y-3 text-sm">{data.enquiries.map((e) => (
            <li key={e.id} className="border-b border-navy-100 pb-2">
              <div className="flex justify-between gap-2"><span className="font-medium">{e.name}</span><StatusPill status={e.status} /></div>
              <div className="text-xs text-navy-700/60">{e.channel} · {e.preferred_lang} · {e.created_at.toISOString().slice(0, 10)}{e.ai_handled ? ' · AI replied (disclosed)' : ''}</div>
              {e.message && <p className="mt-1 text-xs">{e.message}</p>}
            </li>))}</ul>
        </Section>
      </div>
    </>
  );
}
