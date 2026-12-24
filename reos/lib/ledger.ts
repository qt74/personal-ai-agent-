/**
 * Double-entry posting. The database enforces that entries balance and that posted
 * lines are immutable; this module enforces *which* accounts each business event hits,
 * so "collected", "deposited" and "bank matched" are three distinct ledger states.
 */
import type { PoolClient } from 'pg';
import { toDecimalString, toMinor } from './money';

export const ACCOUNTS = {
  bank:              { code: '1100', name: 'Bank accounts',                 type: 'asset',     normal: 'debit',  cash: true },
  cashUndeposited:   { code: '1110', name: 'Cash collected, not deposited', type: 'asset',     normal: 'debit',  cash: true },
  chequesInCustody:  { code: '1120', name: 'Cheques in custody',            type: 'asset',     normal: 'debit',  cash: false },
  rentReceivable:    { code: '1200', name: 'Rent receivable',               type: 'asset',     normal: 'debit',  cash: false },
  suspense:          { code: '1300', name: 'Unidentified receipts (suspense)', type: 'asset',  normal: 'debit',  cash: false },
  depositsHeld:      { code: '2100', name: 'Security deposits held',        type: 'liability', normal: 'credit', cash: false },
  rentInAdvance:     { code: '2200', name: 'Rent received in advance',      type: 'liability', normal: 'credit', cash: false },
  ownerEquity:       { code: '3000', name: 'Owner equity',                  type: 'equity',    normal: 'credit', cash: false },
  rentalIncome:      { code: '4000', name: 'Rental income',                 type: 'income',    normal: 'credit', cash: false },
  serviceIncome:     { code: '4100', name: 'Service charge income',          type: 'income',    normal: 'credit', cash: false },
  penaltyIncome:     { code: '4200', name: 'Penalty and fee income',         type: 'income',    normal: 'credit', cash: false },
  operatingExpense:  { code: '5000', name: 'Property operating expenses',   type: 'expense',   normal: 'debit',  cash: false },
  badDebt:           { code: '6000', name: 'Bad debt and write-offs',        type: 'expense',   normal: 'debit',  cash: false },
} as const;

export type AccountKey = keyof typeof ACCOUNTS;

/** Creates the chart of accounts for an organisation if it is not there yet. */
export async function ensureChartOfAccounts(client: PoolClient, organisationId: string): Promise<void> {
  for (const account of Object.values(ACCOUNTS)) {
    await client.query(
      `insert into gl_account (organisation_id, code, name_en, account_type, normal_balance, is_cash)
       values ($1,$2,$3,$4,$5,$6)
       on conflict (organisation_id, code) do nothing`,
      [organisationId, account.code, account.name, account.type, account.normal, account.cash],
    );
  }
}

const accountIdCache = new Map<string, string>();

export async function accountId(
  client: PoolClient,
  organisationId: string,
  key: AccountKey,
): Promise<string> {
  const cacheKey = `${organisationId}:${ACCOUNTS[key].code}`;
  const cached = accountIdCache.get(cacheKey);
  if (cached) return cached;
  const { rows } = await client.query<{ id: string }>(
    'select id from gl_account where organisation_id = $1 and code = $2',
    [organisationId, ACCOUNTS[key].code],
  );
  if (!rows[0]) throw new Error(`Chart of accounts is missing ${ACCOUNTS[key].code}; run ensureChartOfAccounts`);
  accountIdCache.set(cacheKey, rows[0].id);
  return rows[0].id;
}

export type PostLine = {
  account: AccountKey;
  debit?: string | number;
  credit?: string | number;
  propertyId?: string | null;
  unitId?: string | null;
  leaseId?: string | null;
  tenantPartyId?: string | null;
  bankAccountId?: string | null;
  description?: string | null;
};

export type PostEntryInput = {
  organisationId: string;
  legalEntityId: string;
  entryDate: string;            // yyyy-mm-dd
  memo?: string;
  sourceKind:
    | 'rent_charge' | 'payment_receipt' | 'cash_deposit' | 'bank_transaction'
    | 'cheque_return' | 'expense' | 'adjustment' | 'opening_balance' | 'reversal';
  sourceId?: string | null;
  postedBy?: string | null;
  reversalOfId?: string | null;
  lines: PostLine[];
};

/** Posts one balanced journal entry. Throws if the lines do not balance. */
export async function postEntry(client: PoolClient, input: PostEntryInput): Promise<string> {
  const debits = input.lines.reduce((t, l) => t + toMinor(l.debit ?? 0), 0n);
  const credits = input.lines.reduce((t, l) => t + toMinor(l.credit ?? 0), 0n);
  if (debits !== credits) {
    throw new Error(
      `Refusing to post: debits ${toDecimalString(debits)} do not equal credits ${toDecimalString(credits)}`,
    );
  }
  if (debits === 0n) throw new Error('Refusing to post an entry with no value');

  const { rows } = await client.query<{ id: string }>(
    `insert into journal_entry
       (organisation_id, legal_entity_id, entry_date, memo, source_kind, source_id, posted_by, reversal_of_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`,
    [
      input.organisationId, input.legalEntityId, input.entryDate, input.memo ?? null,
      input.sourceKind, input.sourceId ?? null, input.postedBy ?? null, input.reversalOfId ?? null,
    ],
  );
  const entryId = rows[0].id;

  let lineNo = 1;
  for (const line of input.lines) {
    await client.query(
      `insert into journal_line
         (entry_id, line_no, gl_account_id, debit, credit, property_id, unit_id, lease_id,
          tenant_party_id, bank_account_id, description)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
      [
        entryId, lineNo++, await accountId(client, input.organisationId, line.account),
        toDecimalString(toMinor(line.debit ?? 0)), toDecimalString(toMinor(line.credit ?? 0)),
        line.propertyId ?? null, line.unitId ?? null, line.leaseId ?? null,
        line.tenantPartyId ?? null, line.bankAccountId ?? null, line.description ?? null,
      ],
    );
  }
  return entryId;
}

/**
 * Reverses a posted entry by mirroring every line. The original stays untouched:
 * this is how a mistake is corrected, and both rows remain visible to an auditor.
 */
export async function reverseEntry(
  client: PoolClient,
  entryId: string,
  postedBy: string | null,
  memo: string,
): Promise<string> {
  const { rows: head } = await client.query<{
    organisation_id: string; legal_entity_id: string;
  }>('select organisation_id, legal_entity_id from journal_entry where id = $1', [entryId]);
  if (!head[0]) throw new Error('Journal entry not found');

  const { rows: lines } = await client.query<{
    code: string; debit: string; credit: string; property_id: string | null; unit_id: string | null;
    lease_id: string | null; tenant_party_id: string | null; bank_account_id: string | null;
  }>(
    `select a.code, l.debit, l.credit, l.property_id, l.unit_id, l.lease_id, l.tenant_party_id, l.bank_account_id
       from journal_line l join gl_account a on a.id = l.gl_account_id
      where l.entry_id = $1 order by l.line_no`,
    [entryId],
  );

  const byCode = Object.fromEntries(
    Object.entries(ACCOUNTS).map(([key, value]) => [value.code, key as AccountKey]),
  ) as Record<string, AccountKey>;

  return postEntry(client, {
    organisationId: head[0].organisation_id,
    legalEntityId: head[0].legal_entity_id,
    entryDate: new Date().toISOString().slice(0, 10),
    memo,
    sourceKind: 'reversal',
    sourceId: entryId,
    reversalOfId: entryId,
    postedBy,
    lines: lines.map((l) => ({
      account: byCode[l.code],
      debit: l.credit,
      credit: l.debit,
      propertyId: l.property_id,
      unitId: l.unit_id,
      leaseId: l.lease_id,
      tenantPartyId: l.tenant_party_id,
      bankAccountId: l.bank_account_id,
    })),
  });
}

/** The receivable/cash account a receipt lands in, by payment method. */
export function receiptDebitAccount(method: string): AccountKey {
  switch (method) {
    case 'cash': return 'cashUndeposited';
    case 'cheque': return 'chequesInCustody';
    case 'bank_transfer':
    case 'card':
    case 'online': return 'bank';
    default: return 'suspense';
  }
}
