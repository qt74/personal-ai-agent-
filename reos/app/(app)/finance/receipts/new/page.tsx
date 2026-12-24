import { getAppContext, entityScope, requirePage } from '@/lib/context';
import { withOrg } from '@/lib/db';
import { Flash, PageHeader, Section } from '@/components/ui';

export const metadata = { title: 'Record receipt' };

export default async function NewReceipt({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await getAppContext();
  requirePage(ctx, 'finance.receipt.record');
  const q = await searchParams;
  const scope = entityScope(ctx.profile, 'finance.receipt.record');
  const P = [scope, q.lease?.trim() || null];
  const ef = (col: string) => `($1::uuid[] is null or ${col} = any($1::uuid[]))`;

  const data = await withOrg(ctx.session.organisationId, async (c) => {
    const banks = (await c.query<{ id: string; label: string }>(`
      select ba.id, ba.bank_name || ' ••' || coalesce(ba.account_last4, '') || ' — ' || le.code label
        from bank_account ba join legal_entity le on le.id = ba.legal_entity_id where ${ef('ba.legal_entity_id')} and ba.is_active`, [scope])).rows;
    const openCharges = (await c.query<{ id: string; label: string }>(`
      select v.rent_charge_id id, l.lease_no || ' · ' || t.name_en || ' · due ' || v.due_date || ' · ' || v.outstanding_amount || ' QAR' label
        from v_rent_charge_status v join lease l on l.id = v.lease_id join tenant_party t on t.id = v.tenant_party_id
       where v.outstanding_amount > 0 and v.settlement_status <> 'void' and v.due_date <= current_date + 31 and ${ef('v.legal_entity_id')}
         and ($2::text is null or l.lease_no ilike '%' || $2 || '%' or t.name_en ilike '%' || $2 || '%')
       order by v.due_date limit 200`, P)).rows;
    return { banks, openCharges };
  });

  return (
    <>
      <PageHeader title="Record a collected payment" subtitle="Recording is a claim by the collector. It is treated as banked only when an imported bank transaction confirms it." />
      <Flash ok={q.ok} error={q.error} />
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <form method="get" className="card mb-4 flex gap-3 p-4">
            <input className="input" name="lease" defaultValue={q.lease} placeholder="Filter open charges by lease no. or tenant" />
            <button className="btn-ghost">{ctx.t.common.apply}</button>
          </form>
          <Section title="Record a collected payment">
            <form action="/api/receipts" method="post" className="space-y-3">
              <div><label className="label">Charge being paid</label>
                <select className="input" name="rent_charge_id" required>
                  <option value="">Select an open charge…</option>
                  {data.openCharges.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                </select></div>
              <div className="grid grid-cols-2 gap-3">
                <div><label className="label">Method</label>
                  <select className="input" name="method">{['cash', 'bank_transfer', 'cheque', 'card', 'online'].map((m) => <option key={m} value={m}>{m.replace('_', ' ')}</option>)}</select></div>
                <div><label className="label">Amount (QAR)</label><input className="input num" name="amount" inputMode="decimal" pattern="\d+(\.\d{1,2})?" required /></div>
                <div><label className="label">Received on</label><input className="input" type="date" name="received_on" required /></div>
                <div><label className="label">Receipt no.</label><input className="input" name="receipt_no" required maxLength={40} /></div>
              </div>
              <div><label className="label">Cheque no. (if cheque)</label><input className="input" name="cheque_number" maxLength={40} /></div>
              <div><label className="label">Destination account (transfers)</label>
                <select className="input" name="bank_account_id"><option value="">—</option>{data.banks.map((b) => <option key={b.id} value={b.id}>{b.label}</option>)}</select></div>
              <div><label className="label">Notes</label><input className="input" name="notes" maxLength={500} /></div>
              <button className="btn-primary w-full justify-center">Record receipt</button>
              <p className="text-xs text-navy-700/60">You are recorded as the collector. The amount is not treated as banked until a bank transaction confirms it.</p>
            </form>
          </Section>
        </div>
        <Section title="How this is recorded">
          <ul className="list-disc space-y-2 ps-5 text-sm text-navy-700/80">
            <li>Cash goes to &ldquo;cash received, not deposited&rdquo; until a deposit is recorded.</li>
            <li>Cheques and transfers stay &ldquo;collected, unreconciled&rdquo; until matched to a bank transaction.</li>
            <li>Any amount above the charge is held in suspense, never silently applied.</li>
            <li>Showing up to 200 open charges due within 31 days; use the filter to narrow.</li>
          </ul>
        </Section>
      </div>
    </>
  );
}
