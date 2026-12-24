import { type NextRequest } from 'next/server';
import { requireSession } from '@/lib/auth';
import { loadAccessProfile, requirePermission } from '@/lib/rbac';
import { withOrg } from '@/lib/db';
import { applyMatch, postUnidentifiedCredit } from '@/lib/banking';
import { recordAudit } from '@/lib/audit';
import { assertSameOrigin, backTo, clientIp } from '@/lib/http';

/** Human decisions on bank matches: confirm, reject, park in suspense, or mark as not rent. */
export async function POST(request: NextRequest) {
  const form = await request.formData();
  const action = String(form.get('action') ?? '');
  const txnId = String(form.get('bank_transaction_id') ?? '');
  const back = action === 'confirm' || action === 'reject' ? 'suggested' : 'unmatched';
  try {
    assertSameOrigin(request);
    const session = await requireSession();
    const profile = await loadAccessProfile(session);
    const message = await withOrg(session.organisationId, async (c) => {
      const { rows } = await c.query<{ legal_entity_id: string; match_status: string; journal_entry_id: string | null }>(
        `select ba.legal_entity_id, bt.match_status, bt.journal_entry_id from bank_transaction bt
           join bank_account ba on ba.id = bt.bank_account_id where bt.id = $1 for update of bt`, [txnId]);
      const txn = rows[0];
      if (!txn) throw new Error('Bank transaction not found');
      requirePermission(profile, 'finance.bank.match', txn.legal_entity_id);

      if (action === 'confirm' || action === 'reject') {
        const matchId = String(form.get('match_id') ?? '');
        const { rows: m } = await c.query<{ target_kind: 'payment_receipt' | 'cash_deposit' | 'cheque'; target_id: string; matched_by: string | null }>(
          'select target_kind, target_id, matched_by from bank_match where id = $1 and bank_transaction_id = $2 and confirmed_at is null', [matchId, txnId]);
        if (!m[0]) throw new Error('That match is no longer pending.');
        if (action === 'confirm') {
          await c.query('update bank_match set confirmed_at = now(), confirmed_by = $2 where id = $1', [matchId, session.userId]);
          await applyMatch(c, txnId, m[0].target_kind, m[0].target_id);
        } else {
          await c.query('delete from bank_match where id = $1', [matchId]);
          await c.query("update bank_transaction set match_status = 'unmatched' where id = $1", [txnId]);
        }
      } else if (action === 'suspense') {
        if (txn.journal_entry_id) throw new Error('This credit is already posted.');
        await postUnidentifiedCredit(c, { bankTransactionId: txnId, organisationId: session.organisationId, postedBy: session.userId });
      } else if (action === 'ignore') {
        await c.query("update bank_transaction set match_status = 'ignored' where id = $1", [txnId]);
      } else {
        throw new Error('Unknown action');
      }
      await recordAudit({ organisationId: session.organisationId, actorUserId: session.userId, action: `finance.bank.${action}`,
        subjectTable: 'bank_transaction', subjectId: txnId, before: { status: txn.match_status }, ip: clientIp(request) }, c);
      return { confirm: 'Match confirmed — the record is now bank-confirmed.', reject: 'Suggestion rejected; the credit is unidentified again.',
        suspense: 'Posted to the suspense account pending identification.', ignore: 'Marked as not rent.' }[action];
    });
    return backTo(request, '/finance/bank', { status: back, ok: message! });
  } catch (error) {
    return backTo(request, '/finance/bank', { status: back, error: error instanceof Error ? error.message : 'Action failed.' });
  }
}
