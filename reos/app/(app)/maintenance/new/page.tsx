import { getAppContext, entityScope, requirePage } from '@/lib/context';
import { orgQuery } from '@/lib/db';
import { Flash, PageHeader, Section } from '@/components/ui';

export const metadata = { title: 'Log a maintenance request' };

export default async function NewRequest({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await getAppContext();
  requirePage(ctx, 'maintenance.write');
  const q = await searchParams;
  const scope = entityScope(ctx.profile, 'maintenance.write');
  const units = await orgQuery<{ id: string; label: string }>(ctx.session.organisationId, `
    select u.id, p.name_en || ' #' || u.code label from unit u join property p on p.id = u.property_id
     where ($1::uuid[] is null or p.legal_entity_id = any($1::uuid[]))
       and ($2::text is null or p.name_en ilike '%' || $2 || '%' or p.reference ilike '%' || $2 || '%' or u.code ilike '%' || $2 || '%')
     order by 2 limit 300`, [scope, q.unit?.trim() || null]);
  const data = { units };

  return (
    <>
      <PageHeader title="Log a maintenance request" />
      <Flash ok={q.ok} error={q.error} />
      <div className="max-w-2xl space-y-4">
        <form method="get" className="card flex gap-3 p-4">
          <input className="input" name="unit" defaultValue={q.unit} placeholder="Filter units by property, reference or unit code" />
          <button className="btn-ghost">{ctx.t.common.apply}</button>
        </form>
            <Section title="Log a request">
              <form action="/api/maintenance" method="post" className="space-y-3">
                <div><label className="label">Unit</label><select className="input" name="unit_id" required>
                  <option value="">Select…</option>{data.units.map((u) => <option key={u.id} value={u.id}>{u.label}</option>)}</select></div>
                <div><label className="label">Title</label><input className="input" name="title" required maxLength={200} /></div>
                <div className="grid grid-cols-2 gap-3">
                  <div><label className="label">Category</label><select className="input" name="category">
                    {['plumbing', 'electrical', 'ac_hvac', 'appliance', 'structural', 'pest', 'cleaning', 'elevator', 'security', 'other'].map((c) => <option key={c}>{c}</option>)}</select></div>
                  <div><label className="label">Priority</label><select className="input" name="priority" defaultValue="normal">
                    {['low', 'normal', 'high', 'emergency'].map((c) => <option key={c}>{c}</option>)}</select></div>
                </div>
                <div><label className="label">Channel</label><select className="input" name="channel">
                  {['phone', 'portal', 'whatsapp', 'email', 'walk_in'].map((c) => <option key={c}>{c}</option>)}</select></div>
                <textarea className="input" name="description" rows={3} maxLength={2000} placeholder="Details" />
                <button className="btn-primary w-full justify-center">Create request</button>
                <p className="text-xs text-navy-700/60">SLA: emergency 4 h · high 24 h · normal 72 h · low 7 days.</p>
              </form>
            </Section>
      </div>
    </>
  );
}
