/**
 * Collections: recording money an employee says they received, depositing it, and
 * handling returned cheques. The rule this module exists to enforce is that marking
 * a receipt as received changes nothing about whether the money is in the bank.
 */
import type { PoolClient } from 'pg';
import { toDecimalString, toMinor } from './money';
import { postEntry, receiptDebitAccount, reverseEntry } from './ledger';

export type RecordReceiptInput = {
  organisationId: string;
  legalEntityId: string;
  leaseId?: string | null;
  tenantPartyId?: string | null;
  receiptNo: string;
  method: 'cash' | 'cheque' | 'bank_transfer' | 'card' | 'online' | 'offset' | 'other';
  amount: string;
  receivedOn: string;
  collectedBy?: string | null;
  chequeId?: string | null;
  bankAccountId?: string | null;
  notes?: string | null;
  createdBy: string;
  /** Charges this money settles. Must not exceed the receipt or the charge. */
  allocations?: Array<{ rentChargeId: string; amount: string }>;
};

export async function recordReceipt(client: PoolClient, input: RecordReceiptInput): Promise<string> {
  const amount = toMinor(input.amount);
  if (amount <= 0n) throw new Error('A receipt must be for a positive amount');

  const allocated = (input.allocations ?? []).reduce((t, a) => t + toMinor(a.amount), 0n);
  if (allocated > amount) {
    throw new Error(
      `Allocations (${toDecimalString(allocated)}) exceed the receipt amount (${toDecimalString(amount)})`,
    );
  }

  // Cash is "in hand" until a deposit is recorded; a transfer is already at the bank
  // but still unmatched until a bank transaction confirms it.
  const status = input.method === 'cash' ? 'cash_in_hand' : 'collected';

  const { rows } = await client.query<{ id: string }>(
    `insert into payment_receipt
       (organisation_id, legal_entity_id, lease_id, tenant_party_id, receipt_no, method, amount,
        received_on, collected_by, cheque_id, bank_account_id, status, notes, created_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)
     returning id`,
    [
      input.organisationId, input.legalEntityId, input.leaseId ?? null, input.tenantPartyId ?? null,
      input.receiptNo, input.method, toDecimalString(amount), input.receivedOn,
      input.collectedBy ?? null, input.chequeId ?? null, input.bankAccountId ?? null,
      status, input.notes ?? null, input.createdBy,
    ],
  );
  const receiptId = rows[0].id;

  for (const allocation of input.allocations ?? []) {
    await client.query(
      `insert into payment_allocation (receipt_id, rent_charge_id, amount, allocated_by)
       values ($1,$2,$3,$4)`,
      [receiptId, allocation.rentChargeId, toDecimalString(toMinor(allocation.amount)), input.createdBy],
    );
  }

  const context = await leaseContext(client, input.leaseId ?? null);
  const entryId = await postEntry(client, {
    organisationId: input.organisationId,
    legalEntityId: input.legalEntityId,
    entryDate: input.receivedOn,
    memo: `Receipt ${input.receiptNo} (${input.method})`,
    sourceKind: 'payment_receipt',
    sourceId: receiptId,
    postedBy: input.createdBy,
    lines: [
      {
        account: receiptDebitAccount(input.method),
        debit: toDecimalString(amount),
        leaseId: input.leaseId ?? null,
        propertyId: context?.propertyId ?? null,
        unitId: context?.unitId ?? null,
        bankAccountId: input.bankAccountId ?? null,
        description: `Collected by receipt ${input.receiptNo}`,
      },
      {
        // Unallocated money is not income; it sits against the receivable only to the
        // extent it was allocated, and in suspense otherwise.
        account: allocated === amount ? 'rentReceivable' : 'suspense',
        credit: toDecimalString(amount),
        leaseId: input.leaseId ?? null,
        propertyId: context?.propertyId ?? null,
        unitId: context?.unitId ?? null,
      },
    ],
  });

  await client.query('update payment_receipt set journal_entry_id = $2 where id = $1', [receiptId, entryId]);
  if (input.chequeId) {
    await client.query("update cheque set status = 'in_custody' where id = $1 and status = 'in_custody'", [
      input.chequeId,
    ]);
  }
  return receiptId;
}

async function leaseContext(client: PoolClient, leaseId: string | null) {
  if (!leaseId) return null;
  const { rows } = await client.query<{ property_id: string; unit_id: string | null }>(
    'select property_id, unit_id from lease where id = $1',
    [leaseId],
  );
  return rows[0] ? { propertyId: rows[0].property_id, unitId: rows[0].unit_id } : null;
}

/** Records a bank deposit of previously collected cash, and moves the ledger with it. */
export async function recordDeposit(
  client: PoolClient,
  input: {
    organisationId: string;
    legalEntityId: string;
    bankAccountId: string;
    depositedOn: string;
    receiptIds: string[];
    depositRef?: string | null;
    depositedBy: string;
  },
): Promise<string> {
  if (input.receiptIds.length === 0) throw new Error('A deposit must include at least one receipt');

  const { rows: receipts } = await client.query<{ id: string; amount: string; status: string; method: string }>(
    `select id, amount, status, method from payment_receipt
      where id = any($1::uuid[]) and organisation_id = $2 for update`,
    [input.receiptIds, input.organisationId],
  );
  if (receipts.length !== input.receiptIds.length) throw new Error('One or more receipts were not found');
  const alreadyBanked = receipts.find((r) => r.status === 'deposited' || r.status === 'bank_matched');
  if (alreadyBanked) throw new Error(`Receipt ${alreadyBanked.id} is already recorded as deposited`);

  const total = receipts.reduce((t, r) => t + toMinor(r.amount), 0n);

  const { rows } = await client.query<{ id: string }>(
    `insert into cash_deposit
       (organisation_id, legal_entity_id, bank_account_id, deposit_ref, deposited_on, amount, deposited_by)
     values ($1,$2,$3,$4,$5,$6,$7) returning id`,
    [
      input.organisationId, input.legalEntityId, input.bankAccountId, input.depositRef ?? null,
      input.depositedOn, toDecimalString(total), input.depositedBy,
    ],
  );
  const depositId = rows[0].id;

  await client.query(
    `update payment_receipt set deposit_id = $1, status = 'deposited' where id = any($2::uuid[])`,
    [depositId, input.receiptIds],
  );

  const entryId = await postEntry(client, {
    organisationId: input.organisationId,
    legalEntityId: input.legalEntityId,
    entryDate: input.depositedOn,
    memo: `Cash deposit ${input.depositRef ?? ''}`.trim(),
    sourceKind: 'cash_deposit',
    sourceId: depositId,
    postedBy: input.depositedBy,
    lines: [
      { account: 'bank', debit: toDecimalString(total), bankAccountId: input.bankAccountId },
      { account: 'cashUndeposited', credit: toDecimalString(total) },
    ],
  });
  await client.query('update cash_deposit set journal_entry_id = $2 where id = $1', [depositId, entryId]);
  return depositId;
}

/**
 * A returned cheque. The original receipt is not deleted and its journal entry is not
 * edited: the receipt is marked returned and a reversal entry puts the receivable back.
 */
export async function recordChequeReturn(
  client: PoolClient,
  input: {
    chequeId: string;
    returnedOn: string;
    reason: string;
    actorUserId: string;
    penaltyAmount?: string | null;
  },
): Promise<void> {
  const { rows } = await client.query<{
    id: string; organisation_id: string; lease_id: string | null; amount: string;
  }>('select id, organisation_id, lease_id, amount from cheque where id = $1 for update', [input.chequeId]);
  const cheque = rows[0];
  if (!cheque) throw new Error('Cheque not found');

  await client.query(
    `update cheque set status = 'returned', returned_on = $2, return_reason = $3 where id = $1`,
    [input.chequeId, input.returnedOn, input.reason],
  );

  const { rows: receipts } = await client.query<{ id: string; journal_entry_id: string | null }>(
    `select id, journal_entry_id from payment_receipt where cheque_id = $1 and status <> 'void'`,
    [input.chequeId],
  );

  for (const receipt of receipts) {
    await client.query("update payment_receipt set status = 'returned' where id = $1", [receipt.id]);
    if (receipt.journal_entry_id) {
      await reverseEntry(
        client,
        receipt.journal_entry_id,
        input.actorUserId,
        `Returned cheque — ${input.reason}`,
      );
    }
  }

  await client.query(
    `insert into alert (organisation_id, alert_type, severity, subject_table, subject_id, title_en, title_ar, detail, due_date)
     values ($1,'cheque_returned','critical','cheque',$2,$3,$4,$5,$6)
     on conflict do nothing`,
    [
      cheque.organisation_id, cheque.id,
      `Returned cheque — ${input.reason}`,
      `شيك مرتجع — ${input.reason}`,
      JSON.stringify({ amount: cheque.amount, leaseId: cheque.lease_id }),
      input.returnedOn,
    ],
  );
}
