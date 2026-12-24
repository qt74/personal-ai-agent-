import { type NextRequest } from 'next/server';
import { requireSession } from '@/lib/auth';
import { loadAccessProfile, requirePermission } from '@/lib/rbac';
import { withOrg } from '@/lib/db';
import { recordDeposit } from '@/lib/collections';
import { recordAudit } from '@/lib/audit';
import { assertSameOrigin, backTo, clientIp } from '@/lib/http';

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const session = await requireSession();
    const profile = await loadAccessProfile(session);
    const form = await request.formData();
    const receiptIds = form.getAll('receipt_ids').map(String).filter((id) => /^[0-9a-f-]{36}$/.test(id));
    const bankAccountId = String(form.get('bank_account_id') ?? '');
    const depositedOn = String(form.get('deposited_on') ?? '');
    const depositRef = String(form.get('deposit_ref') ?? '').trim().slice(0, 40);
    if (!receiptIds.length) return backTo(request, '/finance', { view: 'cash', error: 'Select at least one receipt.' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(depositedOn) || depositedOn > new Date().toISOString().slice(0, 10)) {
      return backTo(request, '/finance', { view: 'cash', error: 'Enter a valid deposit date that is not in the future.' });
    }

    const result = await withOrg(session.organisationId, async (c) => {
      const { rows } = await c.query<{ legal_entity_id: string }>('select legal_entity_id from bank_account where id = $1', [bankAccountId]);
      if (!rows[0]) throw new Error('Bank account not found');
      requirePermission(profile, 'finance.deposit.record', rows[0].legal_entity_id);
      const { rows: mismatched } = await c.query(
        'select 1 from payment_receipt where id = any($1::uuid[]) and legal_entity_id <> $2', [receiptIds, rows[0].legal_entity_id]);
      if (mismatched.length) throw new Error("Every receipt must belong to the bank account's legal entity. Entities are never mixed.");
      const depositId = await recordDeposit(c, {
        organisationId: session.organisationId, legalEntityId: rows[0].legal_entity_id, bankAccountId,
        depositedOn, receiptIds, depositRef, depositedBy: session.userId,
      });
      await recordAudit({ organisationId: session.organisationId, actorUserId: session.userId, action: 'finance.deposit.record',
        subjectTable: 'cash_deposit', subjectId: depositId, after: { receiptIds, bankAccountId, depositedOn, depositRef }, ip: clientIp(request) }, c);
      return receiptIds.length;
    });
    return backTo(request, '/finance', { view: 'cash', ok: `Deposit recorded for ${result} receipt(s). Awaiting bank confirmation.` });
  } catch (error) {
    return backTo(request, '/finance', { view: 'cash', error: error instanceof Error ? error.message : 'Could not record the deposit.' });
  }
}
