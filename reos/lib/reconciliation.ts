/**
 * The reconciliation engine.
 *
 * It answers one question for a period: of the rent that was contractually expected,
 * how much reached a bank account, and where is the rest? Every riyal of difference is
 * classified against evidence that exists in the database. Whatever cannot be
 * classified is reported as unexplained — it is never absorbed, rounded away, or
 * presented as collected.
 *
 * Four independent totals are compared:
 *   expected   — rent_charge rows due in the period
 *   collected  — payment_receipt rows an employee recorded
 *   deposited  — money internal records claim reached a bank account
 *   bankCredit — credits actually present on imported bank transactions
 */
import type { PoolClient } from 'pg';
import { toDecimalString, toMinor, type Minor } from './money';

export type ReconciliationBucket = {
  code: string;
  labelEn: string;
  labelAr: string;
  amount: string;
  count: number;
  /** Where the number comes from, so a figure can always be traced back. */
  evidence: 'internal_record' | 'bank_statement' | 'derived';
};

export type ReconciliationResult = {
  periodStart: string;
  periodEnd: string;
  legalEntityId: string | null;
  expectedTotal: string;
  collectedTotal: string;
  depositedTotal: string;
  bankCreditTotal: string;
  matchedTotal: string;
  /** expected − bankCredit: the headline gap the owner asks about. */
  varianceTotal: string;
  explainedTotal: string;
  unexplainedTotal: string;
  buckets: ReconciliationBucket[];
  dataQuality: string[];
  /** Same notes as stable codes, so the UI can translate them. */
  dataQualityCodes: Array<{ code: 'feeds_not_connected' | 'no_bank_transactions' | 'nothing_matched'; count?: number }>;
};

type Row = { amount: string | null; count: string };

async function scalar(client: PoolClient, sql: string, params: unknown[]): Promise<{ amount: Minor; count: number }> {
  const { rows } = await client.query<Row>(sql, params);
  return { amount: toMinor(rows[0]?.amount ?? '0'), count: Number(rows[0]?.count ?? 0) };
}

export async function runReconciliation(
  client: PoolClient,
  input: {
    organisationId: string;
    legalEntityId: string | null;
    periodStart: string;
    periodEnd: string;
  },
): Promise<ReconciliationResult> {
  const { organisationId, legalEntityId, periodStart, periodEnd } = input;
  const scope = [organisationId, periodStart, periodEnd, legalEntityId];
  const entityFilter = (column: string) => `($4::uuid is null or ${column} = $4::uuid)`;

  // ---------------------------------------------------------------- the four totals
  const expected = await scalar(
    client,
    `select sum(rc.amount) as amount, count(*) as count
       from rent_charge rc join lease l on l.id = rc.lease_id
      where rc.organisation_id = $1 and rc.is_void = false
        and rc.due_date between $2 and $3 and ${entityFilter('l.legal_entity_id')}`,
    scope,
  );

  const collected = await scalar(
    client,
    `select sum(amount) as amount, count(*) as count
       from payment_receipt
      where organisation_id = $1 and status not in ('void','returned')
        and received_on between $2 and $3 and ${entityFilter('legal_entity_id')}`,
    scope,
  );

  const deposited = await scalar(
    client,
    `select sum(amount) as amount, count(*) as count
       from payment_receipt
      where organisation_id = $1 and status in ('deposited','bank_matched')
        and received_on between $2 and $3 and ${entityFilter('legal_entity_id')}`,
    scope,
  );

  const bankCredit = await scalar(
    client,
    `select sum(bt.amount) as amount, count(*) as count
       from bank_transaction bt join bank_account ba on ba.id = bt.bank_account_id
      where bt.organisation_id = $1 and bt.amount > 0
        and bt.value_date between $2 and $3 and ${entityFilter('ba.legal_entity_id')}`,
    scope,
  );

  const matched = await scalar(
    client,
    `select sum(bm.amount) as amount, count(*) as count
       from bank_match bm
       join bank_transaction bt on bt.id = bm.bank_transaction_id
       join bank_account ba on ba.id = bt.bank_account_id
      where bm.organisation_id = $1 and bt.value_date between $2 and $3
        and bm.confirmed_at is not null
        and ${entityFilter('ba.legal_entity_id')}`,
    scope,
  );

  // ---------------------------------------------------------------- classification
  // An exact waterfall. Every amount lands in exactly one bucket:
  //
  //   expected (charges due in P)
  //     = never collected + unpaid after a returned cheque
  //     + allocated money by where it stands: cash in hand | deposited, no bank match |
  //       recorded, no bank match | disputed | bank-confirmed in P | bank-confirmed outside P
  //
  //   bank credits in P
  //     = bank-confirmed money for P's charges
  //     + bank-confirmed money for other periods or unallocated (timing)
  //     + credits awaiting confirmation | unidentified | marked not rent
  //
  // so expected − bank = the expected-side buckets other than "confirmed in P"
  //                    − the bank-side buckets other than "for P's charges".
  const buckets: ReconciliationBucket[] = [];
  const push = (
    code: string, labelEn: string, labelAr: string,
    amount: Minor, count: number, evidence: ReconciliationBucket['evidence'], sign: 1n | -1n,
  ) => {
    if (amount === 0n && count === 0) return 0n;
    buckets.push({ code, labelEn, labelAr, amount: toDecimalString(amount * sign), count, evidence });
    return amount * sign;
  };

  // Charges due in P that remain unpaid, split by whether a cheque bounced.
  const { rows: unpaid } = await client.query<{ returned: boolean; amount: string; count: string }>(
    `select (v.settlement_status = 'returned_cheque'
             or exists (select 1 from payment_allocation pa join payment_receipt pr on pr.id = pa.receipt_id
                         where pa.rent_charge_id = v.rent_charge_id and pr.status = 'returned')) as returned,
            sum(v.outstanding_amount) as amount, count(*) as count
       from v_rent_charge_status v
      where v.organisation_id = $1 and v.due_date between $2 and $3
        and v.settlement_status <> 'void' and v.outstanding_amount > 0
        and ${entityFilter('v.legal_entity_id')}
      group by 1`,
    scope,
  );
  const unpaidOf = (returned: boolean) => unpaid.find((r) => r.returned === returned);

  // Money allocated to P's charges, by where it actually stands.
  const { rows: allocated } = await client.query<{ stage: string; amount: string; count: string }>(
    `with receipt_bank as (
       select pr.id, min(bt.value_date) as bank_date
         from payment_receipt pr
         join bank_match bm
           on bm.confirmed_at is not null and (
                (bm.target_kind = 'payment_receipt' and bm.target_id = pr.id)
             or (bm.target_kind = 'cash_deposit'    and bm.target_id = pr.deposit_id)
             or (bm.target_kind = 'cheque'          and bm.target_id = pr.cheque_id))
         join bank_transaction bt on bt.id = bm.bank_transaction_id
        where pr.organisation_id = $1
        group by pr.id)
     select case
              when pr.status = 'disputed' then 'disputed'
              when pr.status = 'bank_matched' and rb.bank_date between $2 and $3 then 'bank_in_period'
              when pr.status = 'bank_matched' then 'bank_other_period'
              when pr.status = 'cash_in_hand' then 'cash_in_hand'
              when pr.status = 'deposited' or pr.deposit_id is not null then 'deposited_unmatched'
              else 'recorded_unmatched'
            end as stage,
            sum(pa.amount) as amount, count(distinct pr.id) as count
       from rent_charge rc
       join lease l on l.id = rc.lease_id
       join payment_allocation pa on pa.rent_charge_id = rc.id
       join payment_receipt pr on pr.id = pa.receipt_id
       left join receipt_bank rb on rb.id = pr.id
      where rc.organisation_id = $1 and rc.is_void = false
        and rc.due_date between $2 and $3 and ${entityFilter('l.legal_entity_id')}
        and pr.status not in ('void','returned')
      group by 1`,
    scope,
  );
  const stage = (code: string) => {
    const row = allocated.find((r) => r.stage === code);
    return { amount: toMinor(row?.amount ?? '0'), count: Number(row?.count ?? 0) };
  };

  // Bank credits in P that are not confirmed against any record, by status.
  const { rows: unconfirmed } = await client.query<{ match_status: string; amount: string; count: string }>(
    `select bt.match_status, sum(bt.amount - coalesce(m.confirmed, 0)) as amount, count(*) as count
       from bank_transaction bt
       join bank_account ba on ba.id = bt.bank_account_id
       left join lateral (
         select sum(bm.amount) as confirmed from bank_match bm
          where bm.bank_transaction_id = bt.id and bm.confirmed_at is not null
       ) m on true
      where bt.organisation_id = $1 and bt.amount > 0
        and bt.value_date between $2 and $3 and ${entityFilter('ba.legal_entity_id')}
        and bt.amount - coalesce(m.confirmed, 0) > 0
      group by bt.match_status`,
    scope,
  );
  const unconfirmedOf = (status: string) => {
    const row = unconfirmed.find((r) => r.match_status === status);
    return { amount: toMinor(row?.amount ?? '0'), count: Number(row?.count ?? 0) };
  };

  const confirmedInP = stage('bank_in_period');
  const otherConfirmed = matched.amount - confirmedInP.amount;

  let explained = 0n;
  const never = unpaidOf(false);
  const returned = unpaidOf(true);
  explained += push('outstanding_rent', 'Rent not collected', 'إيجار لم يُحصّل',
    toMinor(never?.amount ?? '0'), Number(never?.count ?? 0), 'internal_record', 1n);
  explained += push('returned_cheques', 'Unpaid after a returned cheque', 'غير مدفوع بعد شيك مرتجع',
    toMinor(returned?.amount ?? '0'), Number(returned?.count ?? 0), 'internal_record', 1n);
  let s = stage('cash_in_hand');
  explained += push('cash_in_hand', 'Cash received but not deposited', 'نقد مُستلم ولم يُودع', s.amount, s.count, 'internal_record', 1n);
  s = stage('deposited_unmatched');
  explained += push('deposited_unmatched', 'Deposited per records (cash or cheque), not yet confirmed by bank',
    'مودع حسب السجلات ولم يؤكده البنك', s.amount, s.count, 'internal_record', 1n);
  s = stage('recorded_unmatched');
  explained += push('recorded_unmatched', 'Transfer recorded, no confirmed bank transaction',
    'تحويل مسجل دون حركة بنكية مؤكدة', s.amount, s.count, 'internal_record', 1n);
  s = stage('disputed');
  explained += push('disputed', 'Disputed collections', 'تحصيلات متنازع عليها', s.amount, s.count, 'internal_record', 1n);
  s = stage('bank_other_period');
  explained += push('timing_confirmed_later', "Confirmed by bank outside this period", 'أكده البنك خارج الفترة',
    s.amount, s.count, 'bank_statement', 1n);
  explained += push('timing_other_periods', 'Bank credits for other periods or unallocated money',
    'إيداعات تخص فترات أخرى أو مبالغ غير مخصصة', otherConfirmed, 0, 'bank_statement', -1n);
  s = unconfirmedOf('suggested');
  explained += push('bank_awaiting_confirmation', 'Bank credits with a suggested match awaiting confirmation',
    'إيداعات بمطابقة مقترحة بانتظار التأكيد', s.amount, s.count, 'bank_statement', -1n);
  s = unconfirmedOf('unmatched');
  explained += push('bank_unidentified', 'Bank credits not identified', 'إيداعات بنكية غير معرّفة', s.amount, s.count, 'bank_statement', -1n);
  s = unconfirmedOf('ignored');
  explained += push('bank_not_rent', 'Bank credits marked as not rent', 'إيداعات مصنفة كغير إيجار', s.amount, s.count, 'bank_statement', -1n);

  const variance = expected.amount - bankCredit.amount;
  const unexplained = variance - explained;
  if (unexplained !== 0n) {
    buckets.push({
      code: 'unexplained',
      labelEn: 'Unexplained difference — requires investigation',
      labelAr: 'فرق غير مُفسَّر — يتطلب التحقيق',
      amount: toDecimalString(unexplained),
      count: 0,
      evidence: 'derived',
    });
  }

  // ---------------------------------------------------------------- data quality
  const dataQuality: string[] = [];
  const dataQualityCodes: ReconciliationResult['dataQualityCodes'] = [];
  const { rows: feeds } = await client.query<{ count: string }>(
    `select count(*) as count from bank_account
      where organisation_id = $1 and is_active and feed_status <> 'connected'
        and ($2::uuid is null or legal_entity_id = $2::uuid)`,
    [organisationId, legalEntityId],
  );
  if (Number(feeds[0]?.count ?? 0) > 0) {
    dataQualityCodes.push({ code: 'feeds_not_connected', count: Number(feeds[0].count) });
    dataQuality.push(
      `${feeds[0].count} active bank account(s) have no connected feed: bank totals cover only imported statements.`,
    );
  }
  if (bankCredit.count === 0) {
    dataQualityCodes.push({ code: 'no_bank_transactions' });
    dataQuality.push('No bank transactions were imported for this period, so nothing could be confirmed against a bank.');
  }
  if (collected.amount > 0n && matched.amount === 0n) {
    dataQualityCodes.push({ code: 'nothing_matched' });
    dataQuality.push('No collections in this period have been matched to a bank transaction.');
  }

  return {
    periodStart,
    periodEnd,
    legalEntityId,
    expectedTotal: toDecimalString(expected.amount),
    collectedTotal: toDecimalString(collected.amount),
    depositedTotal: toDecimalString(deposited.amount),
    bankCreditTotal: toDecimalString(bankCredit.amount),
    matchedTotal: toDecimalString(matched.amount),
    varianceTotal: toDecimalString(variance),
    explainedTotal: toDecimalString(explained),
    unexplainedTotal: toDecimalString(unexplained),
    buckets,
    dataQuality,
    dataQualityCodes,
  };
}

/** Persists a run so the figures shown to the owner can be reproduced later. */
export async function saveReconciliationRun(
  client: PoolClient,
  result: ReconciliationResult,
  organisationId: string,
  runBy: string | null,
): Promise<string> {
  const { rows } = await client.query<{ id: string }>(
    `insert into reconciliation_run
       (organisation_id, legal_entity_id, period_start, period_end, expected_total, collected_total,
        deposited_total, bank_credit_total, matched_total, variance_total, breakdown, run_by)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
    [
      organisationId, result.legalEntityId, result.periodStart, result.periodEnd,
      result.expectedTotal, result.collectedTotal, result.depositedTotal, result.bankCreditTotal,
      result.matchedTotal, result.varianceTotal,
      JSON.stringify({ buckets: result.buckets, dataQuality: result.dataQuality,
                       unexplained: result.unexplainedTotal }),
      runBy,
    ],
  );
  return rows[0].id;
}
