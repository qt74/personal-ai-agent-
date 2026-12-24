/**
 * Bank statement ingestion and matching.
 *
 * What this module will not do: hold online-banking credentials, log into a bank on a
 * customer's behalf, or scrape a bank website. Transactions arrive by authorised API,
 * authorised open-banking provider, uploaded statement file, or verified manual entry.
 * Until a transaction exists here, no amount is treated as confirmed by a bank.
 *
 * Matching is advisory. A rule produces a match with a confidence; only a confirmed
 * match counts as bank evidence in reconciliation sign-off.
 */
import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import { toDecimalString, toMinor } from './money';
import { postEntry } from './ledger';

export const AUTO_CONFIRM_THRESHOLD = 0.95;

export type StatementRow = {
  valueDate: string;        // yyyy-mm-dd
  bookingDate?: string | null;
  amount: string;           // signed; credits positive
  description: string;
  counterparty?: string | null;
  reference?: string | null;
  balanceAfter?: string | null;
  externalId?: string | null;
};

/** Parses a CSV bank statement. Header names are matched case-insensitively. */
export function parseStatementCsv(csv: string): { rows: StatementRow[]; problems: string[] } {
  const problems: string[] = [];
  const lines = csv.split(/\r?\n/).filter((l) => l.trim() !== '');
  if (lines.length < 2) return { rows: [], problems: ['The file has no data rows.'] };

  const split = (line: string): string[] => {
    const out: string[] = [];
    let field = '';
    let quoted = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { field += '"'; i += 1; }
        else if (ch === '"') quoted = false;
        else field += ch;
      } else if (ch === '"') quoted = true;
      else if (ch === ',') { out.push(field); field = ''; }
      else field += ch;
    }
    out.push(field);
    return out.map((f) => f.trim());
  };

  const header = split(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const at = (...names: string[]) => {
    for (const name of names) {
      const index = header.indexOf(name);
      if (index !== -1) return index;
    }
    return -1;
  };

  const iDate = at('valuedate', 'date', 'transactiondate');
  const iDesc = at('description', 'narrative', 'details', 'particulars');
  const iAmount = at('amount', 'value');
  const iCredit = at('credit', 'deposit');
  const iDebit = at('debit', 'withdrawal');
  const iRef = at('reference', 'ref', 'chequeno', 'instrumentno');
  const iParty = at('counterparty', 'payer', 'remitter');
  const iBalance = at('balance', 'balanceafter', 'runningbalance');
  const iExternal = at('transactionid', 'externalid', 'id');

  if (iDate === -1) problems.push('No value-date column found.');
  if (iDesc === -1) problems.push('No description column found.');
  if (iAmount === -1 && iCredit === -1 && iDebit === -1) problems.push('No amount, credit or debit column found.');
  if (problems.length) return { rows: [], problems };

  const normaliseDate = (raw: string): string | null => {
    const value = raw.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(value)) return value.slice(0, 10);
    const m = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;  // dd/mm/yyyy
    return null;
  };

  const rows: StatementRow[] = [];
  for (let n = 1; n < lines.length; n += 1) {
    const cells = split(lines[n]);
    const date = normaliseDate(cells[iDate] ?? '');
    if (!date) { problems.push(`Row ${n + 1}: unreadable date "${cells[iDate]}" — row skipped.`); continue; }

    let amount: string;
    if (iAmount !== -1 && cells[iAmount]) {
      amount = cells[iAmount].replace(/[,\s]/g, '');
    } else {
      const credit = (cells[iCredit] ?? '').replace(/[,\s]/g, '');
      const debit = (cells[iDebit] ?? '').replace(/[,\s]/g, '');
      if (credit && toMinor(credit) !== 0n) amount = credit;
      else if (debit && toMinor(debit) !== 0n) amount = `-${debit.replace('-', '')}`;
      else { problems.push(`Row ${n + 1}: no amount — row skipped.`); continue; }
    }

    try { toMinor(amount); }
    catch { problems.push(`Row ${n + 1}: unreadable amount "${amount}" — row skipped.`); continue; }

    rows.push({
      valueDate: date,
      amount: toDecimalString(toMinor(amount)),
      description: cells[iDesc] ?? '',
      reference: iRef === -1 ? null : cells[iRef] || null,
      counterparty: iParty === -1 ? null : cells[iParty] || null,
      balanceAfter: iBalance === -1 || !cells[iBalance] ? null : toDecimalString(toMinor(cells[iBalance].replace(/[,\s]/g, ''))),
      externalId: iExternal === -1 ? null : cells[iExternal] || null,
    });
  }
  return { rows, problems };
}

export function rowFingerprint(bankAccountId: string, row: StatementRow): string {
  return createHash('sha256')
    .update([bankAccountId, row.valueDate, row.amount, row.description.trim().toLowerCase(), row.reference ?? ''].join('|'))
    .digest('hex');
}

/** Imports statement rows, skipping duplicates by fingerprint. Returns counts. */
export async function importStatement(
  client: PoolClient,
  input: {
    organisationId: string;
    bankAccountId: string;
    source: 'csv' | 'excel' | 'mt940' | 'api' | 'open_banking' | 'manual';
    rows: StatementRow[];
    importedBy: string;
    documentId?: string | null;
    notes?: string | null;
  },
): Promise<{ batchId: string; inserted: number; duplicates: number }> {
  const dates = input.rows.map((r) => r.valueDate).sort();
  const { rows: batchRows } = await client.query<{ id: string }>(
    `insert into bank_import_batch
       (organisation_id, bank_account_id, source, document_id, period_start, period_end,
        row_count, imported_by, notes)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [
      input.organisationId, input.bankAccountId, input.source, input.documentId ?? null,
      dates[0] ?? null, dates[dates.length - 1] ?? null, input.rows.length, input.importedBy,
      input.notes ?? null,
    ],
  );
  const batchId = batchRows[0].id;

  let inserted = 0;
  let duplicates = 0;
  for (const row of input.rows) {
    const result = await client.query(
      `insert into bank_transaction
         (organisation_id, bank_account_id, import_batch_id, external_id, value_date, booking_date,
          amount, balance_after, description, counterparty, reference, row_sha256)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       on conflict (bank_account_id, row_sha256) do nothing`,
      [
        input.organisationId, input.bankAccountId, batchId, row.externalId ?? null, row.valueDate,
        row.bookingDate ?? null, row.amount, row.balanceAfter ?? null, row.description,
        row.counterparty ?? null, row.reference ?? null, rowFingerprint(input.bankAccountId, row),
      ],
    );
    if (result.rowCount === 1) inserted += 1; else duplicates += 1;
  }

  await client.query('update bank_import_batch set duplicate_count = $2 where id = $1', [batchId, duplicates]);
  await client.query('update bank_account set feed_last_sync = now() where id = $1', [input.bankAccountId]);
  return { batchId, inserted, duplicates };
}

type Candidate = {
  targetKind: 'payment_receipt' | 'cash_deposit' | 'cheque';
  targetId: string;
  amount: string;
  confidence: number;
  ruleCode: string;
};

/**
 * Proposes matches for unmatched credits. Exact amount plus a reference the bank row
 * actually contains scores highest; an amount-and-date coincidence alone is only a
 * suggestion and always needs a human to confirm it.
 */
export async function suggestMatches(
  client: PoolClient,
  input: { organisationId: string; bankAccountId?: string | null; windowDays?: number; maxTransactions?: number },
): Promise<{ proposed: number; autoConfirmed: number }> {
  const windowDays = input.windowDays ?? 5;
  const { rows: transactions } = await client.query<{
    id: string; amount: string; value_date: Date; description: string; reference: string | null;
    legal_entity_id: string;
  }>(
    `select bt.id, bt.amount, bt.value_date, bt.description, bt.reference, ba.legal_entity_id
       from bank_transaction bt
       join bank_account ba on ba.id = bt.bank_account_id
      where bt.organisation_id = $1 and bt.amount > 0 and bt.match_status = 'unmatched'
        and ($2::uuid is null or bt.bank_account_id = $2::uuid)
      order by bt.value_date desc
      limit $3`,
    [input.organisationId, input.bankAccountId ?? null, input.maxTransactions ?? 20_000],
  );

  let proposed = 0;
  let autoConfirmed = 0;

  for (const txn of transactions) {
    const haystack = `${txn.description} ${txn.reference ?? ''}`.toLowerCase();
    const candidates: Candidate[] = [];

    // Rule 1 — a deposit slip of exactly this amount around this date.
    const { rows: deposits } = await client.query<{ id: string; amount: string; deposit_ref: string | null }>(
      `select id, amount, deposit_ref from cash_deposit
        where organisation_id = $1 and legal_entity_id = $2 and status = 'claimed'
          and amount = $3 and deposited_on between $4::date - $5::int and $4::date + $5::int`,
      [input.organisationId, txn.legal_entity_id, txn.amount, txn.value_date, windowDays],
    );
    for (const deposit of deposits) {
      const refHit = deposit.deposit_ref ? haystack.includes(deposit.deposit_ref.toLowerCase()) : false;
      candidates.push({
        targetKind: 'cash_deposit',
        targetId: deposit.id,
        amount: deposit.amount,
        confidence: refHit ? 0.98 : 0.8,
        ruleCode: refHit ? 'deposit_amount_and_ref' : 'deposit_amount_and_date',
      });
    }

    // Rule 2 — a cheque of exactly this amount whose number appears on the statement.
    const { rows: cheques } = await client.query<{ id: string; amount: string; cheque_number: string }>(
      `select c.id, c.amount, c.cheque_number from cheque c
         left join lease l on l.id = c.lease_id
        where c.organisation_id = $1 and c.status in ('in_custody','deposited')
          and c.amount = $2 and c.cheque_date between $3::date - 45 and $3::date + 15`,
      [input.organisationId, txn.amount, txn.value_date],
    );
    for (const cheque of cheques) {
      const refHit = haystack.includes(cheque.cheque_number.toLowerCase());
      candidates.push({
        targetKind: 'cheque',
        targetId: cheque.id,
        amount: cheque.amount,
        confidence: refHit ? 0.97 : 0.6,
        ruleCode: refHit ? 'cheque_number_on_statement' : 'cheque_amount_only',
      });
    }

    // Rule 3 — a recorded transfer receipt of exactly this amount.
    const { rows: receipts } = await client.query<{ id: string; amount: string; receipt_no: string }>(
      `select id, amount, receipt_no from payment_receipt
        where organisation_id = $1 and legal_entity_id = $2
          and method in ('bank_transfer','card','online')
          and status in ('collected','deposited') and amount = $3
          and received_on between $4::date - $5::int and $4::date + $5::int`,
      [input.organisationId, txn.legal_entity_id, txn.amount, txn.value_date, windowDays],
    );
    for (const receipt of receipts) {
      const refHit = haystack.includes(receipt.receipt_no.toLowerCase());
      candidates.push({
        targetKind: 'payment_receipt',
        targetId: receipt.id,
        amount: receipt.amount,
        confidence: refHit ? 0.99 : 0.75,
        ruleCode: refHit ? 'receipt_no_on_statement' : 'transfer_amount_and_date',
      });
    }

    if (candidates.length === 0) continue;

    // One clear winner only. Two equally plausible candidates stay for a human.
    candidates.sort((a, b) => b.confidence - a.confidence);
    const best = candidates[0];
    const tie = candidates[1] && candidates[1].confidence === best.confidence;
    const confidence = tie ? Math.min(best.confidence, 0.5) : best.confidence;

    await client.query(
      `insert into bank_match
         (organisation_id, bank_transaction_id, target_kind, target_id, amount, confidence,
          rule_code, matched_kind, confirmed_at, confirmed_by)
       values ($1,$2,$3,$4,$5,$6,$7,'auto',$8,null)`,
      [
        input.organisationId, txn.id, best.targetKind, best.targetId, best.amount,
        confidence.toFixed(3), tie ? `${best.ruleCode}+ambiguous` : best.ruleCode,
        confidence >= AUTO_CONFIRM_THRESHOLD ? new Date() : null,
      ],
    );
    proposed += 1;

    if (confidence >= AUTO_CONFIRM_THRESHOLD) {
      await applyMatch(client, txn.id, best.targetKind, best.targetId);
      autoConfirmed += 1;
    } else {
      await client.query("update bank_transaction set match_status = 'suggested' where id = $1", [txn.id]);
    }
  }

  return { proposed, autoConfirmed };
}

/** Moves the matched record forward: this is the only place a receipt becomes bank-confirmed. */
export async function applyMatch(
  client: PoolClient,
  bankTransactionId: string,
  targetKind: 'payment_receipt' | 'cash_deposit' | 'cheque' | 'expense' | 'inter_entity' | 'unidentified',
  targetId: string | null,
): Promise<void> {
  await client.query("update bank_transaction set match_status = 'matched' where id = $1", [bankTransactionId]);
  if (!targetId) return;

  if (targetKind === 'payment_receipt') {
    await client.query("update payment_receipt set status = 'bank_matched' where id = $1", [targetId]);
  } else if (targetKind === 'cash_deposit') {
    await client.query("update cash_deposit set status = 'bank_matched' where id = $1", [targetId]);
    await client.query(
      "update payment_receipt set status = 'bank_matched' where deposit_id = $1 and status = 'deposited'",
      [targetId],
    );
  } else if (targetKind === 'cheque') {
    await client.query(
      "update cheque set status = 'cleared', cleared_on = (select value_date from bank_transaction where id = $2) where id = $1",
      [targetId, bankTransactionId],
    );
    await client.query(
      "update payment_receipt set status = 'bank_matched' where cheque_id = $1 and status <> 'void'",
      [targetId],
    );
  }
}

/**
 * Posts a bank credit that nobody can identify into the suspense account, so the
 * ledger agrees with the bank while the amount stays visibly unexplained.
 */
export async function postUnidentifiedCredit(
  client: PoolClient,
  input: { bankTransactionId: string; organisationId: string; postedBy: string },
): Promise<string> {
  const { rows } = await client.query<{
    amount: string; value_date: Date; description: string; bank_account_id: string; legal_entity_id: string;
  }>(
    `select bt.amount, bt.value_date, bt.description, bt.bank_account_id, ba.legal_entity_id
       from bank_transaction bt join bank_account ba on ba.id = bt.bank_account_id
      where bt.id = $1`,
    [input.bankTransactionId],
  );
  const txn = rows[0];
  if (!txn) throw new Error('Bank transaction not found');

  const entryId = await postEntry(client, {
    organisationId: input.organisationId,
    legalEntityId: txn.legal_entity_id,
    entryDate: txn.value_date.toISOString().slice(0, 10),
    memo: `Unidentified bank credit: ${txn.description}`.slice(0, 500),
    sourceKind: 'bank_transaction',
    sourceId: input.bankTransactionId,
    postedBy: input.postedBy,
    lines: [
      { account: 'bank', debit: txn.amount, bankAccountId: txn.bank_account_id },
      { account: 'suspense', credit: txn.amount, description: 'Awaiting identification' },
    ],
  });
  await client.query('update bank_transaction set journal_entry_id = $2 where id = $1', [
    input.bankTransactionId, entryId,
  ]);
  return entryId;
}
