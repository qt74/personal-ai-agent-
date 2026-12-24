/**
 * Financial integrity checks. Exits non-zero if any invariant fails.
 * Safe to run against any environment: read-only.
 */
import { pool, withOrg } from '../lib/db';
import { runReconciliation } from '../lib/reconciliation';

async function main() {
  // Listing every organisation is a provisioning-level read (RLS, migration 0013).
  const lister = await pool.connect();
  let orgs: Array<{ id: string; name: string }>;
  try {
    await lister.query('begin');
    await lister.query("select set_config('app.provisioning', 'on', true)");
    orgs = (await lister.query<{ id: string; name: string }>('select id, name from organisation')).rows;
    await lister.query('commit');
  } finally { lister.release(); }
  let failures = 0;
  for (const org of orgs) {
    await withOrg(org.id, async (c) => {
      const tb = await c.query<{ d: string; cr: string }>(
        `select coalesce(sum(debit),0) d, coalesce(sum(credit),0) cr from journal_line l
           join journal_entry e on e.id = l.entry_id where e.organisation_id = $1`, [org.id]);
      const unbalanced = await c.query(
        `select e.id from journal_entry e join journal_line l on l.entry_id = e.id
          where e.organisation_id = $1 group by e.id having sum(l.debit) <> sum(l.credit)`, [org.id]);
      const overAllocated = await c.query(
        `select rc.id from rent_charge rc join payment_allocation pa on pa.rent_charge_id = rc.id
          where rc.organisation_id = $1 group by rc.id, rc.amount having sum(pa.amount) > rc.amount`, [org.id]);
      const bankMatchedNoEvidence = await c.query(
        `select pr.id from payment_receipt pr where pr.organisation_id = $1 and pr.status = 'bank_matched'
            and not exists (select 1 from bank_match bm where
              (bm.target_kind = 'payment_receipt' and bm.target_id = pr.id)
           or (bm.target_kind = 'cash_deposit' and bm.target_id = pr.deposit_id)
           or (bm.target_kind = 'cheque' and bm.target_id = pr.cheque_id))`, [org.id]);

      const checks: Array<[string, boolean, string]> = [
        ['Trial balance: total debits = total credits', tb.rows[0].d === tb.rows[0].cr, `${tb.rows[0].d} / ${tb.rows[0].cr}`],
        ['Every journal entry balances', unbalanced.rowCount === 0, `${unbalanced.rowCount} unbalanced`],
        ['No charge is over-allocated', overAllocated.rowCount === 0, `${overAllocated.rowCount} over-allocated`],
        ['Every bank-matched receipt has bank evidence', bankMatchedNoEvidence.rowCount === 0, `${bankMatchedNoEvidence.rowCount} without evidence`],
      ];
      console.log(`\n${org.name}`);
      for (const [label, ok, detail] of checks) {
        console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label} (${detail})`);
        if (!ok) failures += 1;
      }

      const today = new Date();
      const start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
      const end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 0)).toISOString().slice(0, 10);
      const r = await runReconciliation(c, { organisationId: org.id, legalEntityId: null, periodStart: start, periodEnd: end });
      console.log(`  Reconciliation ${start}..${end}: expected ${r.expectedTotal}, collected ${r.collectedTotal}, bank credits ${r.bankCreditTotal}, variance ${r.varianceTotal}, unexplained ${r.unexplainedTotal}`);
      for (const b of r.buckets) console.log(`     - ${b.labelEn}: ${b.amount} (${b.count})`);
      for (const q of r.dataQuality) console.log(`     ! ${q}`);
    });
  }
  await pool.end();
  process.exit(failures ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
