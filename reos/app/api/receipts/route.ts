import { type NextRequest } from 'next/server';
import { z } from 'zod';
import { requireSession } from '@/lib/auth';
import { loadAccessProfile, requirePermission } from '@/lib/rbac';
import { withOrg } from '@/lib/db';
import { recordReceipt } from '@/lib/collections';
import { toMinor } from '@/lib/money';
import { recordAudit } from '@/lib/audit';
import { assertSameOrigin, backTo, clientIp } from '@/lib/http';

const schema = z.object({
  rent_charge_id: z.string().uuid(),
  method: z.enum(['cash', 'bank_transfer', 'cheque', 'card', 'online']),
  amount: z.string().trim().regex(/^\d{1,15}(\.\d{1,2})?$/),
  received_on: z.string().date(),
  receipt_no: z.string().trim().min(1).max(40),
  cheque_number: z.string().trim().max(40).optional().default(''),
  bank_account_id: z.string().uuid().or(z.literal('')).optional().default(''),
  notes: z.string().trim().max(500).optional().default(''),
});

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const session = await requireSession();
    const profile = await loadAccessProfile(session);
    const parsed = schema.safeParse(Object.fromEntries(await request.formData()));
    if (!parsed.success) return backTo(request, '/finance/receipts/new', { error: 'Check the receipt details: ' + parsed.error.issues.map((i) => i.path.join('.')).join(', ') });
    const v = parsed.data;
    if (v.received_on > new Date().toISOString().slice(0, 10)) return backTo(request, '/finance/receipts/new', { error: 'A receipt cannot be dated in the future.' });
    if (v.method === 'cheque' && !v.cheque_number) return backTo(request, '/finance/receipts/new', { error: 'A cheque number is required for cheque payments.' });

    await withOrg(session.organisationId, async (c) => {
      const { rows } = await c.query<{ lease_id: string; legal_entity_id: string; tenant_party_id: string; outstanding_amount: string }>(
        `select v.lease_id, v.legal_entity_id, v.tenant_party_id, v.outstanding_amount from v_rent_charge_status v where v.rent_charge_id = $1`,
        [v.rent_charge_id]);
      const charge = rows[0];
      if (!charge) throw new Error('Charge not found');
      requirePermission(profile, 'finance.receipt.record', charge.legal_entity_id);

      let chequeId: string | null = null;
      if (v.method === 'cheque') {
        const { rows: ch } = await c.query<{ id: string }>(
          `insert into cheque (organisation_id, lease_id, tenant_party_id, cheque_number, cheque_date, amount, custody_user_id, status)
           values ($1,$2,$3,$4,$5,$6,$7,'in_custody')
           on conflict (organisation_id, cheque_number, drawer_bank) do update set custody_user_id = excluded.custody_user_id
           returning id`,
          [session.organisationId, charge.lease_id, charge.tenant_party_id, v.cheque_number, v.received_on, v.amount, session.userId]);
        chequeId = ch[0].id;
      }
      // Allocate up to what is outstanding; any excess stays unallocated (suspense) rather than being lost.
      const allocate = toMinor(v.amount) > toMinor(charge.outstanding_amount) ? charge.outstanding_amount : v.amount;
      const receiptId = await recordReceipt(c, {
        organisationId: session.organisationId, legalEntityId: charge.legal_entity_id, leaseId: charge.lease_id,
        tenantPartyId: charge.tenant_party_id, receiptNo: v.receipt_no, method: v.method, amount: v.amount,
        receivedOn: v.received_on, collectedBy: session.userId, chequeId, bankAccountId: v.bank_account_id || null,
        notes: v.notes || null, createdBy: session.userId,
        allocations: toMinor(allocate) > 0n ? [{ rentChargeId: v.rent_charge_id, amount: allocate }] : [],
      });
      await recordAudit({ organisationId: session.organisationId, actorUserId: session.userId, action: 'finance.receipt.record',
        subjectTable: 'payment_receipt', subjectId: receiptId, after: v, ip: clientIp(request) }, c);
    });
    return backTo(request, '/finance', { ok: `Receipt ${v.receipt_no} recorded.` });
  } catch (error) {
    return backTo(request, '/finance/receipts/new', { error: error instanceof Error ? error.message : 'Could not record the receipt.' });
  }
}
