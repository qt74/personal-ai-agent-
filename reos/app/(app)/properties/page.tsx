import { getAppContext, entityScope, requirePage } from '@/lib/context';
import { orgQuery } from '@/lib/db';
import { formatPercent } from '@/lib/money';
import { Empty, Money, PageHeader, Pager, pageOf } from '@/components/ui';

export const metadata = { title: 'Properties' };

const CATEGORIES = ['commercial_complex', 'residential_building', 'apartment', 'retail_shop', 'villa', 'office', 'land', 'short_term_rental', 'warehouse', 'other'];

export default async function Properties({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await getAppContext();
  requirePage(ctx, 'property.read');
  const { t, locale } = ctx;
  const q = await searchParams;
  const scope = entityScope(ctx.profile, 'property.read');
  const showRent = ctx.can('lease.read');
  const pg = pageOf(q.page);

  const rows = await orgQuery<{
    id: string; reference: string; name_en: string; name_ar: string | null; category: string; district: string | null;
    entity: string; units: string; occupied: string; vacant: string; annual_rent: string; latitude: string | null; longitude: string | null; total: string;
  }>(ctx.session.organisationId, `
    select p.id, p.reference, p.name_en, p.name_ar, p.category, p.district, le.code entity,
           count(u.id) units, count(u.id) filter (where u.status = 'occupied') occupied,
           count(u.id) filter (where u.status = 'vacant') vacant,
           coalesce((select sum(annual_rent) from lease l where l.property_id = p.id and l.status = 'active'), 0) annual_rent,
           p.latitude, p.longitude, count(*) over () total
      from property p
      join legal_entity le on le.id = p.legal_entity_id
      left join unit u on u.property_id = p.id
     where ($1::uuid[] is null or p.legal_entity_id = any($1::uuid[]))
       and ($2::text is null or p.name_en ilike '%' || $2 || '%' or p.reference ilike '%' || $2 || '%'
            or p.name_ar ilike '%' || $2 || '%' or p.district ilike '%' || $2 || '%')
       and ($3::text is null or p.category = $3)
       and ($4::uuid is null or p.legal_entity_id = $4)
     group by p.id, le.code
    having ($5::text is null or ($5 = 'vacant' and count(u.id) filter (where u.status = 'vacant') > 0))
     order by p.reference
     limit $6 offset $7`,
    [scope, q.q || null, q.category || null, q.entity || null, q.status || null, pg.limit, pg.offset]);
  const total = Number(rows[0]?.total ?? 0);

  const entities = await orgQuery<{ id: string; name_en: string }>(ctx.session.organisationId,
    'select id, name_en from legal_entity where ($1::uuid[] is null or id = any($1::uuid[])) order by code', [scope]);

  // Simple projected map: plots each property inside the Doha bounding box. No third-party tiles are loaded.
  const geo = rows.filter((r) => r.latitude && r.longitude);
  const lat = geo.map((r) => Number(r.latitude)), lng = geo.map((r) => Number(r.longitude));
  const [minLat, maxLat, minLng, maxLng] = [Math.min(...lat), Math.max(...lat), Math.min(...lng), Math.max(...lng)];

  return (
    <>
      <PageHeader title={t.nav.properties} subtitle={`${total} ${locale === 'ar' ? 'عقار' : 'properties'}`} />
      <form className="card mb-4 grid gap-3 p-4 md:grid-cols-5" method="get">
        <input className="input md:col-span-2" name="q" defaultValue={q.q} placeholder={`${t.common.search}: name, reference, district`} />
        <select className="input" name="category" defaultValue={q.category ?? ''}>
          <option value="">{t.common.all} — category</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>)}
        </select>
        <select className="input" name="entity" defaultValue={q.entity ?? ''}>
          <option value="">{t.common.all} — {t.common.entity}</option>
          {entities.map((e) => <option key={e.id} value={e.id}>{e.name_en}</option>)}
        </select>
        <div className="flex gap-2">
          <select className="input" name="status" defaultValue={q.status ?? ''}>
            <option value="">{t.common.all}</option><option value="vacant">Has vacancy</option>
          </select>
          <button className="btn-primary">{t.common.apply}</button>
        </div>
      </form>

      {geo.length > 0 && (
        <div className="card mb-4 p-4">
          <div className="relative h-64 overflow-hidden rounded-lg bg-gradient-to-br from-navy-100 to-gold-100/40">
            {geo.map((r) => {
              const x = maxLng === minLng ? 50 : ((Number(r.longitude) - minLng) / (maxLng - minLng)) * 92 + 4;
              const y = maxLat === minLat ? 50 : (1 - (Number(r.latitude) - minLat) / (maxLat - minLat)) * 88 + 6;
              return (
                <a key={r.id} href={`/properties/${r.id}`} title={`${r.reference} — ${r.name_en}`}
                   className={`absolute h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white ${Number(r.vacant) > 0 ? 'bg-gold-500' : 'bg-navy-800'}`}
                   style={{ left: `${x}%`, top: `${y}%` }} />
              );
            })}
            <div className="absolute bottom-2 end-2 rounded bg-white/80 px-2 py-1 text-[10px] text-navy-800">
              ● navy: fully let · <span className="text-gold-600">●</span> gold: has vacancy · relative positions, Doha
            </div>
          </div>
        </div>
      )}

      <div className="card overflow-x-auto">
        {rows.length === 0 ? <Empty text={t.common.none} /> : (
          <table className="table">
            <thead><tr><th>Ref</th><th>{t.common.property}</th><th>Category</th><th>{t.common.entity}</th>
              <th className="text-end">{t.kpi.units}</th><th className="text-end">{t.kpi.occupancy}</th>
              {showRent && <th className="text-end">{locale === 'ar' ? 'الإيجار السنوي' : 'Annual rent'}</th>}</tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="num text-xs text-navy-700/70">{r.reference}</td>
                  <td><a href={`/properties/${r.id}`} className="font-medium hover:underline">{locale === 'ar' && r.name_ar ? r.name_ar : r.name_en}</a>
                    <div className="text-xs text-navy-700/60">{r.district}</div></td>
                  <td className="text-xs">{r.category.replace(/_/g, ' ')}</td>
                  <td className="text-xs">{r.entity}</td>
                  <td className="num text-end">{r.units}{Number(r.vacant) > 0 && <span className="ms-1 text-xs text-gold-600">({r.vacant} vacant)</span>}</td>
                  <td className="num text-end">{formatPercent(Number(r.units) ? Number(r.occupied) / Number(r.units) : 0, locale, 0)}</td>
                  {showRent && <td className="text-end"><Money value={r.annual_rent} locale={locale} /></td>}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <Pager page={pg.page} total={total} params={q} basePath="/properties" />
      </div>
    </>
  );
}
