/**
 * Integration tests against PostgreSQL. Each test runs inside a transaction that is
 * rolled back, so the database is left exactly as it was.
 */
import { afterAll, describe, expect, it } from 'vitest';
import type { PoolClient } from 'pg';
import { pool } from '@/lib/db';
import { ensureChartOfAccounts, postEntry, reverseEntry } from '@/lib/ledger';
import { activateLease } from '@/lib/leases';
import { recordDeposit, recordReceipt, recordChequeReturn } from '@/lib/collections';
import { importStatement, suggestMatches } from '@/lib/banking';
import { runReconciliation } from '@/lib/reconciliation';

afterAll(() => pool.end());

async function scoped<T>(fn: (c: PoolClient, org: string) => Promise<T>): Promise<T> {
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query("select set_config('app.provisioning', 'on', true)");
    const { rows } = await c.query<{ id: string }>("insert into organisation (name, is_synthetic) values ('test org', true) returning id");
    await c.query("select set_config('app.provisioning', '', true)");
    await c.query("select set_config('app.organisation_id', $1, true)", [rows[0].id]);
    return await fn(c, rows[0].id);
  } finally {
    await c.query('rollback');
    c.release();
  }
}

async function fixture(c: PoolClient, org: string) {
  await ensureChartOfAccounts(c, org);
  const q = async (sql: string, p: unknown[]) => (await c.query<{ id: string }>(sql, p)).rows[0].id;
  const entity = await q("insert into legal_entity (organisation_id, code, name_en, entity_type) values ($1,'T','Test Co','company') returning id", [org]);
  const user = await q("insert into app_user (organisation_id, email, full_name, password_hash) values ($1, $2, 'Tester', 'x') returning id", [org, `t${Date.now()}${Math.random()}@example.test`]);
  const property = await q("insert into property (organisation_id, legal_entity_id, reference, name_en, category) values ($1,$2,'P1','Tower','residential_building') returning id", [org, entity]);
  const unit = await q("insert into unit (organisation_id, property_id, code, unit_type) values ($1,$2,'101','apartment') returning id", [org, property]);
  const tenant = await q("insert into tenant_party (organisation_id, party_type, name_en) values ($1,'individual','Tenant') returning id", [org]);
  const bank = await q("insert into bank_account (organisation_id, legal_entity_id, bank_code, bank_name, account_name, account_last4) values ($1,$2,'QNB','QNB','Ops','0001') returning id", [org, entity]);
  const lease = await q(`insert into lease (organisation_id, legal_entity_id, property_id, unit_id, tenant_party_id, lease_no, start_date, end_date,
                           rent_amount, payment_frequency) values ($1,$2,$3,$4,$5,'L1','2026-01-01','2026-12-31','1000000.00','monthly') returning id`,
    [org, entity, property, unit, tenant]);
  return { entity, user, property, unit, tenant, bank, lease };
}

describe('ledger integrity', () => {
  it('rejects an unbalanced entry at the database level', async () => {
    await scoped(async (c, org) => {
      const f = await fixture(c, org);
      const { rows } = await c.query<{ id: string }>(
        "insert into journal_entry (organisation_id, legal_entity_id, entry_date, source_kind) values ($1,$2,'2026-01-01','adjustment') returning id", [org, f.entity]);
      const acct = (await c.query<{ id: string }>("select id from gl_account where organisation_id = $1 and code = '1100'", [org])).rows[0].id;
      await c.query('savepoint s');
      await c.query('insert into journal_line (entry_id, line_no, gl_account_id, debit) values ($1, 1, $2, 100)', [rows[0].id, acct]);
      await c.query('insert into journal_line (entry_id, line_no, gl_account_id, credit) values ($1, 2, $2, 90)', [rows[0].id, acct]);
      await expect(c.query('set constraints all immediate')).rejects.toThrow(/does not balance/);
      await c.query('rollback to savepoint s');
    });
  });

  it('refuses to edit or delete a posted line; correction is a reversal', async () => {
    await scoped(async (c, org) => {
      const f = await fixture(c, org);
      const entry = await postEntry(c, { organisationId: org, legalEntityId: f.entity, entryDate: '2026-01-01', sourceKind: 'adjustment',
        lines: [{ account: 'bank', debit: '50.00' }, { account: 'ownerEquity', credit: '50.00' }] });
      await c.query('savepoint s');
      await expect(c.query('update journal_line set debit = 1 where entry_id = $1', [entry])).rejects.toThrow(/immutable/);
      await c.query('rollback to savepoint s');
      const reversal = await reverseEntry(c, entry, f.user, 'test correction');
      await c.query('set constraints all immediate');
      const { rows } = await c.query<{ net: string }>(
        `select sum(l.debit - l.credit) net from journal_line l join gl_account a on a.id = l.gl_account_id
          where l.entry_id = any($1::uuid[]) and a.code = '1100'`, [[entry, reversal]]);
      expect(rows[0].net).toBe('0.00');
    });
  });

  it('keeps the audit log append-only', async () => {
    await scoped(async (c, org) => {
      await c.query("insert into audit_log (organisation_id, action) values ($1, 'test')", [org]);
      await c.query('savepoint s');
      await expect(c.query("update audit_log set action = 'changed' where organisation_id = $1", [org])).rejects.toThrow(/append-only/);
      await c.query('rollback to savepoint s');
      await expect(c.query('delete from audit_log where organisation_id = $1', [org])).rejects.toThrow(/append-only/);
    });
  });
});

describe('tenant isolation (row-level security)', () => {
  it('shows nothing when no organisation is set, and nothing from another organisation', async () => {
    await scoped(async (c, org) => {
      await fixture(c, org);
      expect((await c.query('select count(*)::int n from property')).rows[0].n).toBe(1);
      await c.query("select set_config('app.provisioning', 'on', true)");
      const other = (await c.query<{ id: string }>("insert into organisation (name) values ('other') returning id")).rows[0].id;
      await c.query("select set_config('app.provisioning', '', true)");
      // An organisation sees only itself, and never any session rows.
      expect((await c.query('select count(*)::int n from organisation')).rows[0].n).toBe(1);
      expect((await c.query('select count(*)::int n from user_session')).rows[0].n).toBe(0);
      // Public pages can still tell that synthetic data exists (and nothing more).
      expect((await c.query('select public_any_synthetic() s')).rows[0].s).toBe(true);
      await c.query("select set_config('app.organisation_id', $1, true)", [other]);
      expect((await c.query('select count(*)::int n from property')).rows[0].n).toBe(0);
      expect((await c.query('select count(*)::int n from lease')).rows[0].n).toBe(0);
      await c.query("select set_config('app.organisation_id', '', true)");
      expect((await c.query('select count(*)::int n from property')).rows[0].n).toBe(0);
      expect((await c.query('select count(*)::int n from journal_line')).rows[0].n).toBe(0);
      // Writing into another organisation is refused.
      await c.query("select set_config('app.organisation_id', $1, true)", [other]);
      await expect(c.query("insert into legal_entity (organisation_id, code, name_en, entity_type) values ($1,'X','X','company')", [org]))
        .rejects.toThrow(/row-level security/);
    });
  });
});

describe('collections and reconciliation', () => {
  it('never treats collected or deposited money as bank-confirmed without a bank transaction', async () => {
    await scoped(async (c, org) => {
      const f = await fixture(c, org);
      await activateLease(c, f.lease, f.user);
      const charge = (await c.query<{ id: string; amount: string }>(
        "select id, amount from rent_charge where lease_id = $1 and due_date = '2026-03-01'", [f.lease])).rows[0];
      const receipt = await recordReceipt(c, { organisationId: org, legalEntityId: f.entity, leaseId: f.lease, receiptNo: 'R1', method: 'cash',
        amount: charge.amount, receivedOn: '2026-03-02', collectedBy: f.user, createdBy: f.user,
        allocations: [{ rentChargeId: charge.id, amount: charge.amount }] });
      expect((await c.query('select status from payment_receipt where id = $1', [receipt])).rows[0].status).toBe('cash_in_hand');

      await recordDeposit(c, { organisationId: org, legalEntityId: f.entity, bankAccountId: f.bank, depositedOn: '2026-03-03',
        receiptIds: [receipt], depositRef: 'DS-1', depositedBy: f.user });
      expect((await c.query('select status from payment_receipt where id = $1', [receipt])).rows[0].status).toBe('deposited');

      await importStatement(c, { organisationId: org, bankAccountId: f.bank, source: 'csv', importedBy: f.user,
        rows: [{ valueDate: '2026-03-03', amount: charge.amount, description: 'CASH DEPOSIT DS-1' }] });
      const m = await suggestMatches(c, { organisationId: org });
      expect(m.autoConfirmed).toBe(1);
      expect((await c.query('select status from payment_receipt where id = $1', [receipt])).rows[0].status).toBe('bank_matched');
    });
  });

  it('explains the QAR 1,000,000 vs 950,000 example with zero unexplained difference', async () => {
    await scoped(async (c, org) => {
      const f = await fixture(c, org);
      await activateLease(c, f.lease, f.user);
      const charge = (await c.query<{ id: string }>("select id from rent_charge where lease_id = $1 and due_date = '2026-03-01'", [f.lease])).rows[0];
      // Tenant pays 950,000 by transfer; 50,000 remains unpaid.
      await recordReceipt(c, { organisationId: org, legalEntityId: f.entity, leaseId: f.lease, receiptNo: 'R-950', method: 'bank_transfer',
        amount: '950000.00', receivedOn: '2026-03-01', bankAccountId: f.bank, collectedBy: f.user, createdBy: f.user,
        allocations: [{ rentChargeId: charge.id, amount: '950000.00' }] });
      await importStatement(c, { organisationId: org, bankAccountId: f.bank, source: 'csv', importedBy: f.user,
        rows: [{ valueDate: '2026-03-01', amount: '950000.00', description: 'IBFT TENANT R-950', reference: 'R-950' }] });
      await suggestMatches(c, { organisationId: org });

      const r = await runReconciliation(c, { organisationId: org, legalEntityId: f.entity, periodStart: '2026-03-01', periodEnd: '2026-03-31' });
      expect(r.expectedTotal).toBe('1000000.00');
      expect(r.bankCreditTotal).toBe('950000.00');
      expect(r.varianceTotal).toBe('50000.00');
      expect(r.unexplainedTotal).toBe('0.00');
      expect(r.buckets.find((b) => b.code === 'outstanding_rent')?.amount).toBe('50000.00');
    });
  });

  it('surfaces a short bank deposit as an unexplained-free but visible gap', async () => {
    await scoped(async (c, org) => {
      const f = await fixture(c, org);
      await activateLease(c, f.lease, f.user);
      const charge = (await c.query<{ id: string }>("select id from rent_charge where lease_id = $1 and due_date = '2026-04-01'", [f.lease])).rows[0];
      const receipt = await recordReceipt(c, { organisationId: org, legalEntityId: f.entity, leaseId: f.lease, receiptNo: 'R-C', method: 'cash',
        amount: '1000000.00', receivedOn: '2026-04-01', collectedBy: f.user, createdBy: f.user,
        allocations: [{ rentChargeId: charge.id, amount: '1000000.00' }] });
      await recordDeposit(c, { organisationId: org, legalEntityId: f.entity, bankAccountId: f.bank, depositedOn: '2026-04-02',
        receiptIds: [receipt], depositRef: 'DS-9', depositedBy: f.user });
      // The bank received 50,000 less than the employee recorded depositing.
      await importStatement(c, { organisationId: org, bankAccountId: f.bank, source: 'csv', importedBy: f.user,
        rows: [{ valueDate: '2026-04-02', amount: '950000.00', description: 'CASH DEPOSIT DS-9' }] });
      await suggestMatches(c, { organisationId: org });

      const r = await runReconciliation(c, { organisationId: org, legalEntityId: f.entity, periodStart: '2026-04-01', periodEnd: '2026-04-30' });
      expect(r.unexplainedTotal).toBe('0.00');
      // The receipt is not bank-confirmed, and the bank credit is not identified: both are shown.
      expect(r.buckets.find((b) => b.code === 'deposited_unmatched')?.amount).toBe('1000000.00');
      expect(r.buckets.find((b) => b.code === 'bank_unidentified')?.amount).toBe('-950000.00');
      expect(r.varianceTotal).toBe('50000.00');
    });
  });

  it('puts the receivable back when a cheque is returned, without editing history', async () => {
    await scoped(async (c, org) => {
      const f = await fixture(c, org);
      await activateLease(c, f.lease, f.user);
      const charge = (await c.query<{ id: string; amount: string }>("select id, amount from rent_charge where lease_id = $1 and due_date = '2026-05-01'", [f.lease])).rows[0];
      const cheque = (await c.query<{ id: string }>(
        "insert into cheque (organisation_id, lease_id, cheque_number, cheque_date, amount) values ($1,$2,'777','2026-05-01',$3) returning id", [org, f.lease, charge.amount])).rows[0].id;
      await recordReceipt(c, { organisationId: org, legalEntityId: f.entity, leaseId: f.lease, receiptNo: 'R-CHQ', method: 'cheque', chequeId: cheque,
        amount: charge.amount, receivedOn: '2026-05-01', collectedBy: f.user, createdBy: f.user,
        allocations: [{ rentChargeId: charge.id, amount: charge.amount }] });
      expect((await c.query('select settlement_status from v_rent_charge_status where rent_charge_id = $1', [charge.id])).rows[0].settlement_status).toBe('settled');

      await recordChequeReturn(c, { chequeId: cheque, returnedOn: '2026-05-04', reason: 'Insufficient funds', actorUserId: f.user });
      expect((await c.query('select settlement_status from v_rent_charge_status where rent_charge_id = $1', [charge.id])).rows[0].settlement_status).toBe('returned_cheque');
      const entries = (await c.query("select count(*)::int n from journal_entry where organisation_id = $1 and source_kind = 'reversal'", [org])).rows[0].n;
      expect(entries).toBe(1);
      await c.query('set constraints all immediate');
    });
  });

  it('refuses allocations larger than the charge', async () => {
    await scoped(async (c, org) => {
      const f = await fixture(c, org);
      await activateLease(c, f.lease, f.user);
      const charge = (await c.query<{ id: string }>("select id from rent_charge where lease_id = $1 and due_date = '2026-06-01'", [f.lease])).rows[0];
      await expect(recordReceipt(c, { organisationId: org, legalEntityId: f.entity, leaseId: f.lease, receiptNo: 'R-X', method: 'bank_transfer',
        amount: '2000000.00', receivedOn: '2026-06-01', createdBy: f.user, allocations: [{ rentChargeId: charge.id, amount: '2000000.00' }] }))
        .rejects.toThrow(/exceed charge amount/);
    });
  });

  it('prevents two active leases on one unit and double-booked short stays', async () => {
    await scoped(async (c, org) => {
      const f = await fixture(c, org);
      await activateLease(c, f.lease, f.user);
      await c.query('savepoint s');
      await expect(c.query(`insert into lease (organisation_id, legal_entity_id, property_id, unit_id, tenant_party_id, lease_no, start_date, end_date,
        rent_amount, payment_frequency, status) values ($1,$2,$3,$4,$5,'L2','2026-02-01','2026-12-31',1,'monthly','active')`,
        [org, f.entity, f.property, f.unit, f.tenant])).rejects.toThrow(/lease_active_unit_unique/);
      await c.query('rollback to savepoint s');
      await c.query("insert into booking (organisation_id, unit_id, check_in, check_out) values ($1,$2,'2026-07-01','2026-07-05')", [org, f.unit]);
      await expect(c.query("insert into booking (organisation_id, unit_id, check_in, check_out) values ($1,$2,'2026-07-04','2026-07-08')", [org, f.unit]))
        .rejects.toThrow(/booking_no_overlap/);
    });
  });
});
