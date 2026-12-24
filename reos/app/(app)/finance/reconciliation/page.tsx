import { getAppContext, entityScope, requirePage } from '@/lib/context';
import { withOrg } from '@/lib/db';
import { monthBounds } from '@/lib/queries';
import { runReconciliation } from '@/lib/reconciliation';
import { formatMoney, toMinor } from '@/lib/money';
import { Flash, Kpi, PageHeader, Section } from '@/components/ui';

export const metadata = { title: 'Reconciliation' };

export default async function Reconciliation({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await getAppContext();
  requirePage(ctx, 'finance.read');
  const { locale } = ctx;
  const q = await searchParams;
  const scope = entityScope(ctx.profile, 'finance.read');
  const last = monthBounds(-1);
  const valid = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : undefined);
  const start = valid(q.from) ?? last.start;
  const end = valid(q.to) ?? last.end;
  const entity = q.entity && (!scope || scope.includes(q.entity)) ? q.entity : scope?.[0] ?? null;

  const { result, entities, runs } = await withOrg(ctx.session.organisationId, async (c) => ({
    result: await runReconciliation(c, { organisationId: ctx.session.organisationId, legalEntityId: entity, periodStart: start, periodEnd: end }),
    entities: (await c.query<{ id: string; name_en: string }>('select id, name_en from legal_entity where ($1::uuid[] is null or id = any($1::uuid[])) order by code', [scope])).rows,
    runs: (await c.query<{ id: string; period_start: Date; period_end: Date; variance_total: string; run_at: Date; who: string | null; entity: string | null }>(`
      select r.id, r.period_start, r.period_end, r.variance_total, r.run_at, u.full_name who, le.code entity
        from reconciliation_run r left join app_user u on u.id = r.run_by left join legal_entity le on le.id = r.legal_entity_id
       order by r.run_at desc limit 8`)).rows,
  }));
  const fmt = (v: string) => formatMoney(v, 'QAR', locale);
  const unexplained = toMinor(result.unexplainedTotal);
  const qs = new URLSearchParams({ from: start, to: end, ...(entity ? { entity } : {}) }).toString();

  return (
    <>
      <PageHeader title={ctx.t.nav.reconciliation}
        subtitle="Expected rent → collected → deposited → bank. Every difference is classified against records that exist; whatever cannot be is shown as unexplained."
        actions={<a className="btn-ghost" href={`/api/reconciliation?${qs}&format=csv`}>{ctx.t.common.export}</a>} />
      <Flash ok={q.ok} error={q.error} />
      <form className="card mb-6 flex flex-wrap items-end gap-3 p-4" method="get">
        <div><label className="label">{ctx.t.common.from}</label><input className="input" type="date" name="from" defaultValue={start} /></div>
        <div><label className="label">{ctx.t.common.to}</label><input className="input" type="date" name="to" defaultValue={end} /></div>
        <div><label className="label">{ctx.t.common.entity}</label>
          <select className="input" name="entity" defaultValue={entity ?? ''}>
            {!scope && <option value="">All entities (consolidated)</option>}
            {entities.map((e) => <option key={e.id} value={e.id}>{e.name_en}</option>)}
          </select></div>
        <button className="btn-primary">{ctx.t.common.apply}</button>
      </form>

      <div className="grid grid-cols-2 gap-4 md:grid-cols-3 2xl:grid-cols-5">
        <Kpi label="1 · Expected" value={fmt(result.expectedTotal)} hint="Charges due in period" tone="gold" />
        <Kpi label="2 · Collected (recorded)" value={fmt(result.collectedTotal)} hint="Receipts dated in period" />
        <Kpi label="3 · Deposited (recorded)" value={fmt(result.depositedTotal)} hint="Per staff records" />
        <Kpi label="4 · Bank credits" value={fmt(result.bankCreditTotal)} hint={`Of which confirmed: ${fmt(result.matchedTotal)}`} tone="good" />
        <Kpi label="Gap: 1 − 4" value={fmt(result.varianceTotal)}
             hint={unexplained === 0n ? 'Fully classified' : <span className="text-red-700">Unexplained {fmt(result.unexplainedTotal)}</span>}
             tone={unexplained === 0n ? 'warn' : 'bad'} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <Section title="Classification of the gap">
            <table className="table">
              <thead><tr><th>Bucket</th><th>{ctx.t.common.evidence}</th><th className="text-end">{ctx.t.common.count}</th><th className="text-end">{ctx.t.common.amount}</th></tr></thead>
              <tbody>
                {result.buckets.map((b) => (
                  <tr key={b.code} className={b.code === 'unexplained' ? 'bg-red-50' : ''}>
                    <td>{locale === 'ar' ? b.labelAr : b.labelEn}</td>
                    <td className="text-xs">{b.evidence.replace('_', ' ')}</td>
                    <td className="num text-end">{b.count || '—'}</td>
                    <td className={`num text-end ${toMinor(b.amount) < 0n ? 'text-emerald-700' : ''}`}>{fmt(b.amount)}</td>
                  </tr>
                ))}
                <tr className="font-semibold"><td colSpan={3}>Gap (expected − bank credits)</td><td className="num text-end">{fmt(result.varianceTotal)}</td></tr>
              </tbody>
            </table>
            <p className="mt-3 text-xs text-navy-700/60">
              Positive amounts are expected money that has not reached a bank account. Negative amounts are bank credits in this period
              that do not correspond to this period's charges (earlier/later periods, unidentified, or awaiting a confirmed match).
            </p>
          </Section>
        </div>
        <div className="space-y-6">
          <Section title="Data quality">
            {result.dataQuality.length === 0 ? <p className="text-sm text-emerald-800">No data gaps detected for this period.</p>
              : <ul className="space-y-2 text-sm text-amber-900">{result.dataQuality.map((d) => <li key={d}>⚠ {d}</li>)}</ul>}
          </Section>
          {ctx.can('finance.reconcile') && (
            <Section title="Sign-off">
              <form action="/api/reconciliation" method="post" className="space-y-2">
                <input type="hidden" name="from" value={start} /><input type="hidden" name="to" value={end} />
                <input type="hidden" name="entity" value={entity ?? ''} />
                <p className="text-xs text-navy-700/70">Saves these figures as a dated, attributable run so they can be reproduced later.</p>
                <button className="btn-primary w-full justify-center">Save reconciliation run</button>
              </form>
            </Section>
          )}
          <Section title="Previous runs">
            <ul className="space-y-1.5 text-xs">{runs.map((r) => (
              <li key={r.id} className="flex justify-between gap-2">
                <span className="num">{r.period_start.toISOString().slice(0, 10)}→{r.period_end.toISOString().slice(0, 10)} {r.entity ?? 'ALL'}</span>
                <span className="num">{fmt(r.variance_total)}</span>
              </li>))}</ul>
          </Section>
        </div>
      </div>
    </>
  );
}
