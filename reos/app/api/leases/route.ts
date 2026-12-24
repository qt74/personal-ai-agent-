import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireSession } from '@/lib/auth';
import { loadAccessProfile, requirePermission } from '@/lib/rbac';
import { withOrg } from '@/lib/db';
import { activateLease } from '@/lib/leases';
import { recordAudit } from '@/lib/audit';
import { assertSameOrigin, backTo, clientIp, errorResponse } from '@/lib/http';

const money = z.string().trim().regex(/^\d{1,15}(\.\d{1,2})?$/, 'Amounts must be numbers with at most two decimals');
const schema = z.object({
  unit_id: z.string().uuid(),
  party_type: z.enum(['individual', 'company']),
  tenant_name: z.string().trim().min(2).max(200),
  national_id: z.string().trim().max(40).optional().default(''),
  phone: z.string().trim().max(40).optional().default(''),
  email: z.string().trim().max(254).optional().default(''),
  lease_no: z.string().trim().min(1).max(40),
  lease_kind: z.enum(['long_term', 'short_term']),
  start_date: z.string().date(),
  end_date: z.string().date(),
  rent_amount: money,
  payment_frequency: z.enum(['monthly', 'quarterly', 'semi_annual', 'annual', 'one_off']),
  payment_day: z.coerce.number().int().min(1).max(28),
  security_deposit: money,
  grace_period_days: z.coerce.number().int().min(0).max(60),
  escalation_percent: z.coerce.number().min(0).max(25),
  activate: z.string().optional(),
}).refine((v) => v.end_date > v.start_date, { message: 'The end date must be after the start date', path: ['end_date'] });

export async function POST(request: NextRequest) {
  const wantsJson = request.headers.get('accept')?.includes('application/json');
  try {
    assertSameOrigin(request);
    const session = await requireSession();
    const profile = await loadAccessProfile(session);
    const raw = wantsJson ? await request.json() : Object.fromEntries(await request.formData());
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      const message = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
      return wantsJson ? NextResponse.json({ error: message }, { status: 422 }) : backTo(request, '/leases/new', { error: message });
    }
    const v = parsed.data;

    const leaseId = await withOrg(session.organisationId, async (c) => {
      const { rows } = await c.query<{ property_id: string; legal_entity_id: string; status: string }>(
        `select u.property_id, p.legal_entity_id, u.status from unit u join property p on p.id = u.property_id
          where u.id = $1 for update of u`, [v.unit_id]);
      const unit = rows[0];
      if (!unit) throw new Error('Unit not found');
      requirePermission(profile, 'lease.write', unit.legal_entity_id);
      if (unit.status === 'occupied') throw Object.assign(new Error('This unit already has an active lease'), { code: '23505' });

      const { rows: tenant } = await c.query<{ id: string }>(
        `insert into tenant_party (organisation_id, party_type, name_en, national_id, phone, email)
         values ($1,$2,$3,$4,$5,$6) returning id`,
        [session.organisationId, v.party_type, v.tenant_name, v.national_id || null, v.phone || null, v.email || null]);
      const { rows: lease } = await c.query<{ id: string }>(
        `insert into lease (organisation_id, legal_entity_id, property_id, unit_id, tenant_party_id, lease_no, lease_kind,
                            start_date, end_date, rent_amount, payment_frequency, payment_day, security_deposit,
                            grace_period_days, escalation_percent, created_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) returning id`,
        [session.organisationId, unit.legal_entity_id, unit.property_id, v.unit_id, tenant[0].id, v.lease_no, v.lease_kind,
         v.start_date, v.end_date, v.rent_amount, v.payment_frequency, v.payment_day, v.security_deposit,
         v.grace_period_days, v.escalation_percent, session.userId]);

      let charges = 0;
      if (v.activate) charges = (await activateLease(c, lease[0].id, session.userId)).chargesCreated;
      await recordAudit({ organisationId: session.organisationId, actorUserId: session.userId, action: 'lease.create',
        subjectTable: 'lease', subjectId: lease[0].id, after: { ...v, chargesCreated: charges }, ip: clientIp(request) }, c);
      return lease[0].id;
    });

    return wantsJson
      ? NextResponse.json({ id: leaseId }, { status: 201 })
      : backTo(request, `/leases/${leaseId}`, { ok: 'Lease saved.' });
  } catch (error) {
    if (!wantsJson && error instanceof Error && !(error as { status?: number }).status) {
      return backTo(request, '/leases/new', { error: error.message });
    }
    return errorResponse(error);
  }
}
