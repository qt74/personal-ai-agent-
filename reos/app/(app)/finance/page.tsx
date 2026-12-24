import { getAppContext, entityScope, requirePage } from '@/lib/context';
import { withOrg } from '@/lib/db';
import { Empty, Flash, Money, PageHeader, Pager, Section, StatusPill, pageOf } from '@/components/ui';

export const metadata = { title: 'Collections' };

const VIEWS = [
  ['pipeline', 'Receipt pipeline'], ['overdue', 'Overdue rent'], ['cash', 'Cash not deposited'],
  ['unconfirmed', 'Not bank-confirmed'], ['returned', 'Returned cheques'], ['cheques', 'Cheques in custody'],
] as const;

export default async function Finance({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await getAppContext();
  requirePage(ctx, 'finance.read');
  const { locale } = ctx;
  const q = await searchParams;
  const view = VIEWS.some(([v]) => v === q.view) ? q.view! : 'pipeline';
  const scope = entityScope(ctx.profile, 'finance.read');
  const P = [scope];
  const pg = pageOf(q.page);
  const ef = (col: string) => `($1::uuid[] is null or ${col} = any($1::uuid[]))`;

  const data = await withOrg(ctx.session.organisationId, async (c) => {
    const pipeline = (await c.query<{ pipeline_status: string; n: string; amount: string }>(`
      select pipeline_status, count(*) n, sum(amount) amount from v_receipt_pipeline
       where ${ef('legal_entity_id')} and received_on >= current_date - 365 group by 1 order by 1`, P)).rows;
    let rows: Record<string, unknown>[] = [];
    if (view === 'overdue') rows = (await c.query(`
      select v.rent_charge_id id, l.id lease_id, l.lease_no, t.name_en tenant, p.name_en property, u.code unit, v.due_date, v.amount,
             v.outstanding_amount, v.settlement_status, current_date - v.due_date days, count(*) over () total
        from v_rent_charge_status v join lease l on l.id = v.lease_id join tenant_party t on t.id = v.tenant_party_id
        join property p on p.id = v.property_id left join unit u on u.id = v.unit_id
       where v.settlement_status in ('overdue','partially_overdue','returned_cheque') and ${ef('v.legal_entity_id')}
       order by v.due_date limit $2 offset $3`, [scope, pg.limit, pg.offset])).rows;
    else if (view === 'cash' || view === 'unconfirmed' || view === 'pipeline') rows = (await c.query(`
      select r.id, r.receipt_no, r.method, r.amount, r.received_on, r.status, rp.pipeline_status, u.full_name collector,
             l.id lease_id, l.lease_no, t.name_en tenant, r.legal_entity_id, count(*) over () total
        from payment_receipt r join v_receipt_pipeline rp on rp.receipt_id = r.id
        left join app_user u on u.id = r.collected_by left join lease l on l.id = r.lease_id
        left join tenant_party t on t.id = r.tenant_party_id
       where ${ef('r.legal_entity_id')}
         and (($2 = 'cash' and r.status = 'cash_in_hand')
           or ($2 = 'unconfirmed' and rp.pipeline_status in ('collected_unreconciled','deposited_not_matched','cash_in_hand'))
           or ($2 = 'pipeline'))
       order by r.received_on desc, r.receipt_no limit $3 offset $4`, [scope, view, pg.limit, pg.offset])).rows;
    else rows = (await c.query(`
      select ch.id, ch.cheque_number, ch.drawer_name, ch.drawer_bank, ch.cheque_date, ch.amount, ch.status, ch.return_reason,
             ch.returned_on, l.id lease_id, l.lease_no, u.full_name custodian, count(*) over () total
        from cheque ch left join lease l on l.id = ch.lease_id left join app_user u on u.id = ch.custody_user_id
       where ${ef('l.legal_entity_id')} and (($2 = 'returned' and ch.status = 'returned') or ($2 = 'cheques' and ch.status = 'in_custody'))
       order by ch.cheque_date, ch.cheque_number limit $3 offset $4`, [scope, view, pg.limit, pg.offset])).rows;
    const banks = (await c.query<{ id: string; label: string; legal_entity_id: string }>(`
      select ba.id, ba.bank_name || ' ••' || coalesce(ba.account_last4, '') || ' — ' || le.code label, ba.legal_entity_id
        from bank_account ba join legal_entity le on le.id = ba.legal_entity_id where ${ef('ba.legal_entity_id')} and ba.is_active`, P)).rows;
    return { pipeline, rows, total: Number(rows[0]?.total ?? 0), banks };
  });

  const canRecord = ctx.can('finance.receipt.record');
  const canDeposit = ctx.can('finance.deposit.record');

  return (
    <>
      <PageHeader title={ctx.t.nav.finance} subtitle="Collected is a claim. Deposited is a claim. Only a matched bank transaction is confirmation." />
      <Flash ok={q.ok} error={q.error} />
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
        {data.pipeline.map((p) => (
          <div key={p.pipeline_status} className="card p-3">
            <StatusPill status={p.pipeline_status} />
            <div className="mt-2 text-lg font-semibold"><Money value={p.amount} locale={locale} /></div>
            <div className="text-xs text-navy-700/60">{p.n} receipts · 12 months</div>
          </div>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap gap-1">
        {VIEWS.map(([v, label]) => <a key={v} href={`/finance?view=${v}`} className={view === v ? 'btn-primary' : 'btn-ghost'}>{label}</a>)}
        {canRecord && <a className="btn-gold ms-auto" href="/finance/receipts/new">+ Record receipt</a>}
        <a className={`btn-ghost ${canRecord ? '' : 'ms-auto'}`} href={`/api/reconciliation?export=receipts`}>Export receipts CSV</a>
      </div>

      <div>
        <div className="card overflow-x-auto">
          {data.rows.length === 0 ? <Empty text={ctx.t.common.none} /> : (
            <form action="/api/deposits" method="post">
              <table className="table">
                {view === 'overdue' ? (<>
                  <thead><tr><th>Lease</th><th>Tenant</th><th>Due</th><th className="text-end">Outstanding</th><th>Days</th><th>Status</th></tr></thead>
                  <tbody>{data.rows.map((r: any) => (
                    <tr key={r.id}><td><a className="num hover:underline" href={`/leases/${r.lease_id}`}>{r.lease_no}</a><div className="text-xs text-navy-700/60">{r.property} #{r.unit}</div></td>
                      <td>{r.tenant}</td><td className="num text-xs">{r.due_date.toISOString().slice(0, 10)}</td>
                      <td className="text-end"><Money value={r.outstanding_amount} locale={locale} /></td>
                      <td className={`num ${r.days > 30 ? 'text-red-700' : ''}`}>{r.days}</td><td><StatusPill status={r.settlement_status} /></td></tr>
                  ))}</tbody></>
                ) : view === 'returned' || view === 'cheques' ? (<>
                  <thead><tr><th>Cheque</th><th>Drawer</th><th>Date</th><th className="text-end">Amount</th><th>Custody / reason</th><th>Status</th></tr></thead>
                  <tbody>{data.rows.map((r: any) => (
                    <tr key={r.id}><td className="num">#{r.cheque_number}<div className="text-xs"><a className="hover:underline" href={`/leases/${r.lease_id}`}>{r.lease_no}</a></div></td>
                      <td className="text-xs">{r.drawer_name}<div className="text-navy-700/60">{r.drawer_bank}</div></td>
                      <td className="num text-xs">{r.cheque_date.toISOString().slice(0, 10)}</td><td className="text-end"><Money value={r.amount} locale={locale} /></td>
                      <td className="text-xs">{r.status === 'returned' ? <span className="text-red-700">{r.return_reason} ({r.returned_on?.toISOString().slice(0, 10)})</span> : r.custodian}</td>
                      <td><StatusPill status={r.status} /></td></tr>
                  ))}</tbody></>
                ) : (<>
                  <thead><tr>{view === 'cash' && canDeposit && <th></th>}<th>Receipt</th><th>Tenant / lease</th><th>Method</th><th>Received</th><th>Collected by</th><th className="text-end">Amount</th><th>Bank status</th></tr></thead>
                  <tbody>{data.rows.map((r: any) => (
                    <tr key={r.id}>
                      {view === 'cash' && canDeposit && <td><input type="checkbox" name="receipt_ids" value={r.id} aria-label={`Select ${r.receipt_no}`} /></td>}
                      <td className="num">{r.receipt_no}</td>
                      <td>{r.tenant}<div className="text-xs">{r.lease_id && <a className="num hover:underline" href={`/leases/${r.lease_id}`}>{r.lease_no}</a>}</div></td>
                      <td className="text-xs">{r.method}</td><td className="num text-xs">{r.received_on.toISOString().slice(0, 10)}</td>
                      <td className="text-xs">{r.collector}</td><td className="text-end"><Money value={r.amount} locale={locale} /></td>
                      <td><StatusPill status={r.pipeline_status} /></td></tr>
                  ))}</tbody></>
                )}
              </table>
              {view === 'cash' && canDeposit && (
                <div className="flex flex-wrap items-end gap-3 border-t border-navy-100 p-4">
                  <div><label className="label">Deposit to</label>
                    <select className="input" name="bank_account_id" required>{data.banks.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</select></div>
                  <div><label className="label">Deposit date</label><input className="input" type="date" name="deposited_on" required /></div>
                  <div><label className="label">Slip reference</label><input className="input" name="deposit_ref" maxLength={40} required /></div>
                  <button className="btn-primary">Record deposit of selected</button>
                  <p className="w-full text-xs text-navy-700/60">Recording a deposit moves cash to "deposited, not confirmed". It becomes bank-confirmed only when a matching bank transaction is imported.</p>
                </div>
              )}
            </form>
          )}
          <Pager page={pg.page} total={data.total} params={q} basePath="/finance" />
        </div>

      </div>
    </>
  );
}
