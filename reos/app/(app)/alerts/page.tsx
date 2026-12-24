import { getAppContext, entityScope } from '@/lib/context';
import { orgQuery } from '@/lib/db';
import { Empty, PageHeader, StatusPill } from '@/components/ui';

export const metadata = { title: 'Alerts' };
const LINKS: Record<string, (id: string) => string> = {
  lease: (id) => `/leases/${id}`, rent_charge: () => '/finance?view=overdue', payment_receipt: () => '/finance?view=cash',
  bank_transaction: () => '/finance/bank?status=unmatched', cheque: () => '/finance?view=returned',
};

export default async function Alerts({ searchParams }: { searchParams: Promise<{ type?: string }> }) {
  const ctx = await getAppContext();
  const { type } = await searchParams;
  const scope = entityScope(ctx.profile, 'property.read');
  const financeTypes = ['payment_overdue', 'cash_undeposited', 'bank_unmatched', 'cheque_returned', 'reconciliation_gap'];
  const rows = await orgQuery<{ id: string; alert_type: string; severity: string; title_en: string; title_ar: string | null;
    subject_table: string | null; subject_id: string | null; due_date: Date | null; created_at: Date }>(ctx.session.organisationId, `
    select id, alert_type, severity, title_en, title_ar, subject_table, subject_id, due_date, created_at from alert
     where status = 'open' and ($1::text is null or alert_type = $1)
       and ($2::uuid[] is null or legal_entity_id = any($2::uuid[]))
       and ($3::boolean or not (alert_type = any($4::text[])))
     order by case severity when 'critical' then 0 when 'warning' then 1 else 2 end, due_date limit 500`,
    [type ?? null, scope, ctx.can('finance.read'), financeTypes]);
  return (
    <>
      <PageHeader title={ctx.t.nav.alerts} subtitle={`${rows.length} open${type ? ` · ${type.replace(/_/g, ' ')}` : ''}`}
        actions={type && <a href="/alerts" className="btn-ghost">Show all</a>} />
      <div className="card overflow-x-auto">
        {rows.length === 0 ? <Empty text={ctx.t.common.none} /> : (
          <table className="table">
            <thead><tr><th>Severity</th><th>Type</th><th>Alert</th><th>Date</th></tr></thead>
            <tbody>{rows.map((a) => (
              <tr key={a.id}><td><StatusPill status={a.severity} /></td><td className="text-xs">{a.alert_type.replace(/_/g, ' ')}</td>
                <td>{a.subject_table && LINKS[a.subject_table] ? <a className="hover:underline" href={LINKS[a.subject_table](a.subject_id!)}>{ctx.locale === 'ar' && a.title_ar ? a.title_ar : a.title_en}</a> : a.title_en}</td>
                <td className="num text-xs">{a.due_date?.toISOString().slice(0, 10)}</td></tr>))}</tbody>
          </table>
        )}
      </div>
    </>
  );
}
