import { notFound } from 'next/navigation';
import { getAppContext, requirePage } from '@/lib/context';
import { withOrg } from '@/lib/db';
import { Flash, Kpi, Money, PageHeader, Section, StatusPill } from '@/components/ui';
import { sumMinor, toDecimalString } from '@/lib/money';

export default async function LeaseDetail({ params, searchParams }: {
  params: Promise<{ id: string }>; searchParams: Promise<{ ok?: string; error?: string }>;
}) {
  const ctx = await getAppContext();
  requirePage(ctx, 'lease.read');
  const { id } = await params;
  const flash = await searchParams;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { locale } = ctx;

  const data = await withOrg(ctx.session.organisationId, async (c) => {
    const lease = (await c.query(`
      select l.*, t.name_en tenant, t.phone, t.email, p.name_en property, p.id property_id, u.code unit, le.name_en entity
        from lease l join tenant_party t on t.id = l.tenant_party_id join property p on p.id = l.property_id
        join legal_entity le on le.id = l.legal_entity_id left join unit u on u.id = l.unit_id
       where l.id = $1`, [id])).rows[0];
    if (!lease) return null;
    const schedule = (await c.query(`
      select v.*, rc.period_start, rc.period_end from v_rent_charge_status v join rent_charge rc on rc.id = v.rent_charge_id
       where v.lease_id = $1 order by v.due_date, v.charge_type`, [id])).rows;
    const receipts = (await c.query(`
      select r.*, rp.pipeline_status, u.full_name collector from payment_receipt r
        join v_receipt_pipeline rp on rp.receipt_id = r.id
        left join app_user u on u.id = r.collected_by
       where r.lease_id = $1 order by r.received_on desc`, [id])).rows;
    const cheques = (await c.query('select * from cheque where lease_id = $1 order by cheque_date', [id])).rows;
    const documents = (await c.query(`
      select id, doc_type, file_name, version, uploaded_at, extraction_status, byte_size
        from document where subject_table = 'lease' and subject_id = $1 order by uploaded_at desc`, [id])).rows;
    return { lease, schedule, receipts, cheques, documents };
  });
  if (!data) notFound();
  const { lease: l, schedule, receipts, cheques, documents } = data;
  const due = schedule.filter((s) => new Date(s.due_date) <= new Date());
  const outstanding = sumMinor(due.map((s) => s.outstanding_amount));

  return (
    <>
      <PageHeader title={`Lease ${l.lease_no}`}
        subtitle={`${l.tenant} · ${l.property}${l.unit ? ` #${l.unit}` : ''} · ${l.entity}`}
        actions={<StatusPill status={l.status} />} />
      <Flash {...flash} />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <Kpi label="Term" value={<span className="num text-base">{l.start_date.toISOString().slice(0, 10)} → {l.end_date.toISOString().slice(0, 10)}</span>} />
        <Kpi label={`Rent (${l.payment_frequency})`} value={<Money value={l.rent_amount} locale={locale} />} tone="gold" />
        <Kpi label="Annual rent" value={<Money value={l.annual_rent} locale={locale} />} />
        <Kpi label="Security deposit" value={<Money value={l.security_deposit} locale={locale} />} />
        <Kpi label="Outstanding now" value={<Money value={toDecimalString(outstanding)} locale={locale} />} tone={outstanding > 0n ? 'bad' : 'good'} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Section title="Payment schedule (contractual)">
            <div className="overflow-x-auto">
              <table className="table">
                <thead><tr><th>Due</th><th>Type</th><th>Period</th><th className="text-end">Expected</th><th className="text-end">Settled</th><th>Status</th></tr></thead>
                <tbody>{schedule.map((s) => (
                  <tr key={s.rent_charge_id}>
                    <td className="num">{s.due_date.toISOString().slice(0, 10)}</td>
                    <td className="text-xs">{s.charge_type.replace(/_/g, ' ')}</td>
                    <td className="num text-xs">{s.period_start?.toISOString().slice(0, 10)} → {s.period_end?.toISOString().slice(0, 10)}</td>
                    <td className="text-end"><Money value={s.amount} locale={locale} /></td>
                    <td className="text-end"><Money value={s.settled_amount} locale={locale} /></td>
                    <td><StatusPill status={s.settlement_status} /></td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </Section>
          <Section title="Receipts — where each payment actually stands">
            {receipts.length === 0 ? <p className="text-sm text-navy-700/60">No receipts recorded.</p> : (
              <table className="table">
                <thead><tr><th>Receipt</th><th>Method</th><th>Received</th><th>Collected by</th><th className="text-end">Amount</th><th>Bank status</th></tr></thead>
                <tbody>{receipts.map((r) => (
                  <tr key={r.id}><td className="num">{r.receipt_no}</td><td className="text-xs">{r.method}</td>
                    <td className="num text-xs">{r.received_on.toISOString().slice(0, 10)}</td><td className="text-xs">{r.collector}</td>
                    <td className="text-end"><Money value={r.amount} locale={locale} /></td><td><StatusPill status={r.pipeline_status} /></td></tr>
                ))}</tbody>
              </table>
            )}
          </Section>
        </div>
        <div className="space-y-6">
          <Section title="Tenant">
            <p className="font-medium">{l.tenant}</p>
            <p className="text-sm text-navy-700/70">{l.phone}<br />{l.email}</p>
            <dl className="mt-3 grid grid-cols-2 gap-y-1 text-sm">
              <dt className="text-navy-700/60">Grace period</dt><dd className="num">{l.grace_period_days} days</dd>
              <dt className="text-navy-700/60">Escalation</dt><dd className="num">{Number(l.escalation_percent)}% / yr</dd>
              <dt className="text-navy-700/60">Auto-renew</dt><dd>{l.auto_renew ? 'Yes' : 'No'}</dd>
              <dt className="text-navy-700/60">Notice</dt><dd className="num">{l.renewal_notice_days} days</dd>
            </dl>
          </Section>
          <Section title="Cheques">
            {cheques.length === 0 ? <p className="text-sm text-navy-700/60">None on file.</p> : (
              <ul className="space-y-1.5 text-sm">{cheques.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2">
                  <span className="num text-xs">#{c.cheque_number} · {c.cheque_date.toISOString().slice(0, 10)}</span>
                  <span className="flex items-center gap-2"><Money value={c.amount} locale={locale} className="text-xs" /><StatusPill status={c.status} /></span>
                </li>
              ))}</ul>
            )}
          </Section>
          <Section title="Contract documents">
            <ul className="space-y-1.5 text-sm">{documents.map((d) => (
              <li key={d.id}><a className="hover:underline" href={`/api/documents/${d.id}`}>{d.file_name}</a>
                <span className="ms-1 text-xs text-navy-700/60">v{d.version} · {d.uploaded_at.toISOString().slice(0, 10)} · extraction {d.extraction_status}</span></li>
            ))}</ul>
            {documents.length === 0 && <p className="text-sm text-amber-800">No signed contract on file.</p>}
            {ctx.can('document.upload') && (
              <form action="/api/documents" method="post" encType="multipart/form-data" className="mt-3 space-y-2">
                <input type="hidden" name="subject_table" value="lease" />
                <input type="hidden" name="subject_id" value={l.id} />
                <input type="hidden" name="doc_type" value="lease" />
                <input type="hidden" name="back" value={`/leases/${l.id}`} />
                <input className="input text-xs" type="file" name="file" accept="application/pdf,image/*" required />
                <button className="btn-ghost w-full justify-center text-xs">Upload signed contract</button>
                <p className="text-[11px] text-navy-700/60">Originals are never overwritten — a new upload becomes a new version.</p>
              </form>
            )}
          </Section>
        </div>
      </div>
    </>
  );
}
