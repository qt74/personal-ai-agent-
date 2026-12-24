import { getAppContext, entityScope, requirePage } from '@/lib/context';
import { orgQuery } from '@/lib/db';
import { Flash, PageHeader, Section } from '@/components/ui';

export const metadata = { title: 'New lease' };

export default async function NewLease({ searchParams }: { searchParams: Promise<{ error?: string; unit?: string }> }) {
  const ctx = await getAppContext();
  requirePage(ctx, 'lease.write');
  const q = await searchParams;
  const scope = entityScope(ctx.profile, 'lease.write');
  const units = await orgQuery<{ id: string; code: string; property: string; market_rent: string | null }>(
    ctx.session.organisationId, `
    select u.id, u.code, p.name_en property, u.market_rent from unit u join property p on p.id = u.property_id
     where u.status in ('vacant','reserved') and ($1::uuid[] is null or p.legal_entity_id = any($1::uuid[]))
     order by p.name_en, u.code`, [scope]);

  return (
    <>
      <PageHeader title="New lease" subtitle="The lease is saved as a draft and its schedule is generated on activation." />
      <Flash error={q.error} />
      <form action="/api/leases" method="post" className="grid gap-6 lg:grid-cols-2">
        <Section title="Unit & tenant">
          <div className="space-y-3">
            <div><label className="label">Vacant unit</label>
              <select className="input" name="unit_id" required defaultValue={q.unit ?? ''}>
                <option value="" disabled>Select…</option>
                {units.map((u) => <option key={u.id} value={u.id}>{u.property} — #{u.code}{u.market_rent ? ` (asking ${Number(u.market_rent).toLocaleString()} QAR)` : ''}</option>)}
              </select></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="label">Tenant type</label>
                <select className="input" name="party_type"><option value="individual">Individual</option><option value="company">Company</option></select></div>
              <div><label className="label">QID / CR no.</label><input className="input" name="national_id" maxLength={40} /></div>
            </div>
            <div><label className="label">Tenant name</label><input className="input" name="tenant_name" required maxLength={200} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="label">Phone</label><input className="input" name="phone" maxLength={40} /></div>
              <div><label className="label">Email</label><input className="input" name="email" type="email" maxLength={254} /></div>
            </div>
          </div>
        </Section>
        <Section title="Terms">
          <div className="grid grid-cols-2 gap-3">
            <div><label className="label">Lease no.</label><input className="input" name="lease_no" required maxLength={40} /></div>
            <div><label className="label">Kind</label>
              <select className="input" name="lease_kind"><option value="long_term">Long-term</option><option value="short_term">Short-term</option></select></div>
            <div><label className="label">Start</label><input className="input" type="date" name="start_date" required /></div>
            <div><label className="label">End</label><input className="input" type="date" name="end_date" required /></div>
            <div><label className="label">Rent per period (QAR)</label><input className="input num" name="rent_amount" inputMode="decimal" pattern="\d+(\.\d{1,2})?" required /></div>
            <div><label className="label">Frequency</label>
              <select className="input" name="payment_frequency">
                {['monthly', 'quarterly', 'semi_annual', 'annual', 'one_off'].map((f) => <option key={f} value={f}>{f.replace('_', '-')}</option>)}
              </select></div>
            <div><label className="label">Payment day (1–28)</label><input className="input num" name="payment_day" type="number" min={1} max={28} defaultValue={1} /></div>
            <div><label className="label">Security deposit (QAR)</label><input className="input num" name="security_deposit" inputMode="decimal" pattern="\d+(\.\d{1,2})?" defaultValue="0" /></div>
            <div><label className="label">Grace period (days)</label><input className="input num" name="grace_period_days" type="number" min={0} max={60} defaultValue={5} /></div>
            <div><label className="label">Annual escalation %</label><input className="input num" name="escalation_percent" inputMode="decimal" defaultValue="0" /></div>
          </div>
          <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" name="activate" value="1" defaultChecked /> Activate now (generate schedule and post receivables)</label>
          <button className="btn-primary mt-4">Save lease</button>
        </Section>
      </form>
    </>
  );
}
