import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireSession } from '@/lib/auth';
import { loadAccessProfile, requirePermission } from '@/lib/rbac';
import { withOrg } from '@/lib/db';
import { recordAudit } from '@/lib/audit';
import { assertSameOrigin, backTo, clientIp } from '@/lib/http';

const SLA_HOURS = { emergency: 4, high: 24, normal: 72, low: 168 } as const;
const schema = z.object({
  unit_id: z.string().uuid(),
  title: z.string().trim().min(3).max(200),
  category: z.enum(['plumbing', 'electrical', 'ac_hvac', 'appliance', 'structural', 'pest', 'cleaning', 'elevator', 'security', 'other']),
  priority: z.enum(['low', 'normal', 'high', 'emergency']),
  channel: z.enum(['phone', 'portal', 'whatsapp', 'email', 'walk_in']),
  description: z.string().trim().max(2000).optional().default(''),
});

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const session = await requireSession();
    const profile = await loadAccessProfile(session);
    const parsed = schema.safeParse(Object.fromEntries(await request.formData()));
    if (!parsed.success) return backTo(request, '/maintenance/new', { error: 'Please complete the unit, title, category and priority.' });
    const v = parsed.data;
    await withOrg(session.organisationId, async (c) => {
      const { rows } = await c.query<{ property_id: string; legal_entity_id: string; lease_id: string | null }>(`
        select u.property_id, p.legal_entity_id, (select id from lease l where l.unit_id = u.id and l.status = 'active') lease_id
          from unit u join property p on p.id = u.property_id where u.id = $1`, [v.unit_id]);
      if (!rows[0]) throw new Error('Unit not found');
      requirePermission(profile, 'maintenance.write', rows[0].legal_entity_id);
      const { rows: ins } = await c.query<{ id: string }>(`
        insert into maintenance_request (organisation_id, property_id, unit_id, lease_id, reported_by_user, channel, category,
                                         priority, title, description, sla_due_at)
        values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10, now() + make_interval(hours => $11)) returning id`,
        [session.organisationId, rows[0].property_id, v.unit_id, rows[0].lease_id, session.userId, v.channel, v.category,
         v.priority, v.title, v.description || null, SLA_HOURS[v.priority]]);
      await recordAudit({ organisationId: session.organisationId, actorUserId: session.userId, action: 'maintenance.create',
        subjectTable: 'maintenance_request', subjectId: ins[0].id, after: v, ip: clientIp(request) }, c);
    });
    return backTo(request, '/maintenance', { ok: 'Request logged.' });
  } catch (error) {
    return backTo(request, '/maintenance/new', { error: error instanceof Error ? error.message : 'Could not log the request.' });
  }
}
