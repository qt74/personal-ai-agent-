import { getAppContext, entityScope } from '@/lib/context';
import { withOrg } from '@/lib/db';
import { monthBounds, portfolioMetrics } from '@/lib/queries';
import { runReconciliation } from '@/lib/reconciliation';
import { formatCompactMoney, formatMoney, formatPercent, toMinor } from '@/lib/money';
import { categoryLabel, countLabel, dataQualityLabel } from '@/lib/i18n';
import { BarList, Kpi, Money, PageHeader, Section, StatusPill } from '@/components/ui';

export const metadata = { title: 'Command Center' };

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ entity?: string; denied?: string }> }) {
  const ctx = await getAppContext();
  const { t, locale } = ctx;
  const params = await searchParams;
  const scope = entityScope(ctx.profile, 'property.read');
  const entityParam = params.entity && (!scope || scope.includes(params.entity)) ? params.entity : null;
  const entityIds = entityParam ? [entityParam] : scope;
  const showFinance = ctx.can('finance.read');
  const month = monthBounds(0);

  const data = await withOrg(ctx.session.organisationId, async (c) => {
    const metrics = await portfolioMetrics(c, ctx.session.organisationId, entityIds);
    const recon = showFinance && (!entityIds || entityIds.length === 1)
      ? await runReconciliation(c, {
          organisationId: ctx.session.organisationId, legalEntityId: entityIds?.[0] ?? null,
          periodStart: month.start, periodEnd: month.end,
        })
      : null;
    return { metrics, recon };
  });
  const { metrics: m, recon } = data;

  const units = Number(m.units.units);
  const occupancy = units ? Number(m.units.occupied) / units : 0;
  const noi = toMinor(m.money.income_ytd) - toMinor(m.money.expenses_ytd);
  const fmt = (v: string | bigint) => formatMoney(v, 'QAR', locale);

  return (
    <>
      <PageHeader
        title={t.nav.dashboard}
        subtitle={`${new Intl.DateTimeFormat(locale === 'ar' ? 'ar-QA-u-nu-latn' : 'en-GB', { dateStyle: 'full', timeZone: 'Asia/Qatar' }).format(new Date())} · Asia/Qatar`}
        actions={
          <form className="flex gap-2" method="get">
            <select name="entity" defaultValue={entityParam ?? ''} className="input w-56">
              {!scope && <option value="">{locale === 'ar' ? 'جميع الكيانات (موحّد)' : 'All entities (consolidated)'}</option>}
              {m.byEntity.map((e) => <option key={e.id} value={e.id}>{locale === 'ar' && e.name_ar ? e.name_ar : e.name_en}</option>)}
            </select>
            <button className="btn-ghost">{t.common.apply}</button>
          </form>
        }
      />
      {params.denied && (
        <p className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          Your role does not include <code>{params.denied}</code>.
        </p>
      )}

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-6">
        <Kpi label={t.kpi.properties} value={<span className="num">{m.units.properties}</span>} href="/properties" />
        <Kpi label={t.kpi.units} value={<span className="num">{m.units.units}</span>} />
        <Kpi label={t.kpi.occupancy} value={<span className="num">{formatPercent(occupancy, locale)}</span>} tone={occupancy > 0.9 ? 'good' : 'warn'} />
        <Kpi label={t.kpi.vacant} value={<span className="num">{m.units.vacant}</span>} href="/properties?status=vacant" tone="gold" />
        <Kpi label={t.kpi.activeLeases} value={<span className="num">{m.leases.active}</span>} href="/leases" />
        <Kpi label={t.kpi.expiring} value={<span className="num">{m.leases.expiring}</span>} href="/leases?filter=expiring" tone="warn" />
      </div>

      {showFinance && (
        <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Kpi label={t.kpi.expected} value={recon ? fmt(recon.expectedTotal) : '—'} hint={`${month.start} → ${month.end}`} tone="gold" />
          <Kpi label={t.kpi.collected} value={recon ? fmt(recon.collectedTotal) : '—'} hint={locale === 'ar' ? 'حسب سجلات الموظفين' : 'As recorded by staff'} />
          <Kpi label={t.kpi.bankConfirmed} value={recon ? fmt(recon.matchedTotal) : '—'}
               hint={locale === 'ar' ? 'مطابق مع كشف بنكي' : 'Matched to an imported bank transaction'} tone="good" />
          <Kpi label={locale === 'ar' ? 'الفرق: متوقع − إيداعات بنكية' : 'Gap: expected − bank credits'} value={recon ? fmt(recon.varianceTotal) : '—'}
               hint={recon && toMinor(recon.unexplainedTotal) !== 0n
                 ? <span className="text-red-700">{locale === 'ar' ? 'غير مفسر: ' : 'Unexplained: '}{fmt(recon.unexplainedTotal)}</span>
                 : (locale === 'ar' ? 'مصنّف بالكامل' : 'Fully classified')}
               tone={recon && toMinor(recon.unexplainedTotal) !== 0n ? 'bad' : 'warn'} href="/finance/reconciliation" />
          <Kpi label={t.kpi.outstanding} value={fmt(m.money.outstanding)} tone="bad" href="/finance?view=overdue" />
          <Kpi label={t.kpi.cashInHand} value={fmt(m.money.cash)} hint={countLabel(Number(m.money.cash_count), 'receipts', locale)} tone="warn" href="/finance?view=cash" />
          <Kpi label={t.kpi.returnedCheques} value={fmt(m.money.returned)} hint={countLabel(Number(m.money.returned_count), 'cheques', locale)} tone="bad" href="/finance?view=returned" />
          <Kpi label={t.kpi.noi} value={fmt(noi)} hint={`${t.kpi.expenses}: ${fmt(m.money.expenses_ytd)}`}
               tone={noi >= 0n ? 'good' : 'bad'} />
        </div>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        {recon && (
          <Section title={locale === 'ar' ? 'أين الفرق؟ (هذا الشهر)' : 'Where is the gap? (this month)'}
                   actions={<a href="/finance/reconciliation" className="text-xs text-gold-600 hover:underline">{t.common.view} →</a>}>
            <BarList locale={locale} rows={recon.buckets.map((b) => ({
              label: locale === 'ar' ? b.labelAr : b.labelEn, value: Number(b.amount),
              tone: Number(b.amount) < 0 ? 'bg-emerald-600' : b.code === 'unexplained' ? 'bg-red-600' : 'bg-gold-500',
            }))} />
            {recon.dataQualityCodes.map((q) => <p key={q.code} className="mt-3 text-xs text-amber-800">⚠ {dataQualityLabel(q, locale)}</p>)}
          </Section>
        )}

        <Section title={locale === 'ar' ? 'حسب الكيان القانوني' : 'By legal entity'}>
          <table className="table">
            <thead><tr><th>{t.common.entity}</th><th className="text-end">{t.kpi.occupancy}</th><th className="text-end">{locale === 'ar' ? 'الإيجار السنوي' : 'Annual rent'}</th></tr></thead>
            <tbody>
              {m.byEntity.map((e) => (
                <tr key={e.id}>
                  <td><a className="hover:underline" href={`/dashboard?entity=${e.id}`}>{locale === 'ar' && e.name_ar ? e.name_ar : e.name_en}</a>
                    {showFinance && toMinor(e.outstanding) > 0n && <div className="text-xs text-red-700">{t.kpi.outstanding}: <span className="num">{formatCompactMoney(e.outstanding, locale)}</span></div>}
                  </td>
                  <td className="num text-end">{formatPercent(Number(e.units) ? Number(e.occupied) / Number(e.units) : 0, locale)}</td>
                  <td className="num text-end" title={formatMoney(e.annual_rent, 'QAR', locale)}>{showFinance ? formatCompactMoney(e.annual_rent, locale) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>

        <Section title={locale === 'ar' ? 'الإشغال حسب الفئة' : 'Occupancy by category'}>
          <BarList locale={locale} rows={m.byCategory.map((r) => ({
            label: categoryLabel(r.category, locale), value: Number(r.units) ? Number(r.occupied) / Number(r.units) : 0,
            display: `${r.occupied}/${r.units} · ${formatPercent(Number(r.units) ? Number(r.occupied) / Number(r.units) : 0, locale, 0)}`,
            tone: 'bg-navy-700',
          }))} />
        </Section>

        {showFinance && (
          <Section title={locale === 'ar' ? 'تحصيلات غير مؤكدة حسب الموظف' : 'Unverified collections by employee'}>
            {m.collectorRisk.length === 0 ? <p className="text-sm text-navy-700/60">{t.common.none}</p> : (
              <table className="table">
                <thead><tr><th>{locale === 'ar' ? 'الموظف' : 'Employee'}</th><th className="text-end">{t.common.amount}</th><th className="text-end">{locale === 'ar' ? 'الأقدم' : 'Oldest'}</th></tr></thead>
                <tbody>{m.collectorRisk.map((r) => (
                  <tr key={r.full_name}><td>{r.full_name}<div className="text-xs text-navy-700/60">{r.receipts} receipts</div></td>
                    <td className="text-end"><Money value={r.cash} locale={locale} /></td>
                    <td className="num text-end text-xs">{r.oldest.toISOString().slice(0, 10)}</td></tr>
                ))}</tbody>
              </table>
            )}
            <p className="mt-3 text-xs text-navy-700/60">
              {locale === 'ar' ? 'مبالغ سجلها الموظف كمُستلمة ولم تؤكدها حركة بنكية بعد.' : 'Amounts staff recorded as received that no bank transaction has confirmed yet.'}
            </p>
          </Section>
        )}

        <Section title={t.nav.alerts} actions={<a href="/alerts" className="text-xs text-gold-600 hover:underline">{t.common.view} →</a>}>
          <ul className="space-y-2">
            {m.alerts.map((a) => (
              <li key={a.id} className="flex items-start gap-2 text-sm">
                <StatusPill status={a.severity} />
                <span>{locale === 'ar' && a.title_ar ? a.title_ar : a.title_en}</span>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-wrap gap-2 text-xs">
            {Object.entries(m.alertCounts.reduce<Record<string, number>>((acc, r) => { acc[r.alert_type] = (acc[r.alert_type] ?? 0) + Number(r.n); return acc; }, {}))
              .map(([type, n]) => <a key={type} href={`/alerts?type=${type}`} className="pill bg-navy-100 text-navy-800 hover:bg-gold-100">{type.replace(/_/g, ' ')}: {n}</a>)}
          </div>
        </Section>
      </div>
    </>
  );
}
